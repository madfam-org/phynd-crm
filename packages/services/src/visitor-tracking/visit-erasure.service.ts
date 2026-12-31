import { contacts, conversions, visitorSessions, webhookEvents } from '@phynd/db/schema'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { type ServiceContext, withTransaction } from '../context'
import { NotFoundError } from '../errors'
import { VisitorTrackingService } from './visitor-tracking.service'

/** Stored events that say what a browser visited, searched or pressed. */
const VISIT_EVENTS = [
  'avala.visitor.page_viewed',
  'avala.search.performed',
  'avala.conversion.tracked',
]

/** The event with which a browser says that it turned measurement off. */
const REFUSAL_EVENT = 'avala.visitor.measurement_refused'

/** The browser's id in a stored copy: beside a form's details, or in the payload. */
const formBrowser = () => sql`${webhookEvents.payload} #>> '{payload,attribution,sessionId}'`
const eventBrowser = () => sql`${webhookEvents.payload} #>> '{payload,sessionId}'`
const anyBrowser = () => sql<string>`coalesce(${formBrowser()}, ${eventBrowser()})`

/**
 * What a refusal removes. There are two:
 * - a person says not to join visits to them (`refuseForContact`): what was
 *   joined is deleted, and nothing is joined from then on;
 * - a visitor turns measurement off in one browser (`forgetBrowser`): its visits
 *   without a name are deleted. Those already joined to a person stay.
 */
export class VisitErasureService {
  constructor(private readonly ctx: ServiceContext) {}

  /**
   * Deletes every visit joined to a person, whenever it was joined, and what the
   * stored copies of events say of the browsers they used. The copies of their
   * forms lose the browser's id, so nothing can be joined again. It covers every
   * contact with their email. Their forms, leads and everything else stay.
   * Repeating it finds nothing more.
   */
  async refuseForContact(contactId: string) {
    return this.ctx.db.transaction(async (tx) => {
      const [person] = await tx
        .select({ email: contacts.email })
        .from(contacts)
        .where(eq(contacts.id, contactId))
        .limit(1)
      if (!person) throw new NotFoundError('Contact', contactId)
      const theirs = await tx
        .update(contacts)
        .set({ visitJoinRefusedAt: sql`coalesce(${contacts.visitJoinRefusedAt}, now())` })
        .where(
          or(
            eq(contacts.id, contactId),
            person.email ? sql`lower(${contacts.email}) = lower(${person.email})` : undefined,
          ),
        )
        .returning({ id: contacts.id })
      const contactIds = theirs.map((contact) => contact.id)

      const joined = await tx
        .select({
          id: visitorSessions.id,
          browser: visitorSessions.externalSessionId,
          attachedAt: visitorSessions.attachedAt,
        })
        .from(visitorSessions)
        .where(inArray(visitorSessions.contactId, contactIds))
        .for('update')
      const service = new VisitErasureService(withTransaction(this.ctx, tx))
      const visitsDeleted = await service.deleteRows(joined.map((row) => row.id))

      const browsers = new Set(await service.takeBrowsersFromForms(contactIds, person.email))
      // A row joined before the limit existed carries the browser's id itself.
      for (const row of joined) if (!row.attachedAt) browsers.add(row.browser)
      return { visitsDeleted, copiesEmptied: await service.emptyCopies([...browsers]) }
    })
  }

  /** Deletes the visits without a name of one browser and ends whom its later ones join. */
  async forgetBrowser(product: string, externalSessionId: string) {
    return this.ctx.db.transaction(async (tx) => {
      const ctx = withTransaction(this.ctx, tx)
      const nameless = await tx
        .select({ id: visitorSessions.id })
        .from(visitorSessions)
        .where(
          and(
            eq(visitorSessions.product, product),
            eq(visitorSessions.externalSessionId, externalSessionId),
            isNull(visitorSessions.contactId),
          ),
        )
        .for('update')
      await new VisitorTrackingService(ctx).stopFollowing(product, externalSessionId)
      const service = new VisitErasureService(ctx)
      return {
        visitsDeleted: await service.deleteRows(nameless.map((row) => row.id)),
        copiesEmptied: await service.emptyCopies([externalSessionId]),
      }
    })
  }

  /**
   * Runs once an event of a browser is stored, the refusal itself included. A
   * visit can be on its way when the browser refuses, and be stored beside or
   * after the refusal: whichever of the two ends last finds the other here and
   * deletes again. Returns null if the browser did not refuse.
   */
  async honourRefusal(product: string, externalSessionId: string) {
    const [refusal] = await this.ctx.db
      .select({ id: webhookEvents.id })
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.provider, 'avala'),
          eq(webhookEvents.eventType, REFUSAL_EVENT),
          eq(eventBrowser(), externalSessionId),
        ),
      )
      .limit(1)
    return refusal ? this.forgetBrowser(product, externalSessionId) : null
  }

  /** Deletes rows with their visits; the conversions that pointed to them stay. */
  private async deleteRows(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0
    await this.ctx.db
      .update(conversions)
      .set({ visitorSessionId: null })
      .where(inArray(conversions.visitorSessionId, ids))
    const deleted = await this.ctx.db
      .delete(visitorSessions)
      .where(inArray(visitorSessions.id, ids))
      .returning({ visits: visitorSessions.pageViewCount })
    return deleted.reduce((total, row) => total + row.visits, 0)
  }

  /** Removes the browser's id from the stored copies of a person's forms and sign-ins. */
  private async takeBrowsersFromForms(
    contactIds: string[],
    email: string | null,
  ): Promise<string[]> {
    const theirs = or(
      sql`${webhookEvents.payload} ->> 'event_id' in (
        select ${conversions.metadata} ->> 'event_id' from ${conversions}
        where ${inArray(conversions.contactId, contactIds)}
      )`,
      email
        ? sql`lower(coalesce(
            ${webhookEvents.payload} #>> '{payload,lead,email}',
            ${webhookEvents.payload} #>> '{payload,user,email}'
          )) = lower(${email})`
        : undefined,
    )
    const copies = await this.ctx.db
      .select({
        id: webhookEvents.id,
        browser: anyBrowser(),
      })
      .from(webhookEvents)
      .where(and(eq(webhookEvents.provider, 'avala'), sql`${anyBrowser()} is not null`, theirs))
    if (copies.length === 0) return []
    await this.ctx.db
      .update(webhookEvents)
      .set({
        payload: sql`${webhookEvents.payload} #- '{payload,attribution,sessionId}' #- '{payload,sessionId}'`,
      })
      .where(
        inArray(
          webhookEvents.id,
          copies.map((copy) => copy.id),
        ),
      )
    return copies.map((copy) => copy.browser)
  }

  /** Empties the stored copies of what these browsers did; their envelope stays. */
  private async emptyCopies(browsers: string[]): Promise<number> {
    if (browsers.length === 0) return 0
    await this.ctx.db
      .update(conversions)
      .set({ metadata: sql`${conversions.metadata} - 'session_id'` })
      .where(inArray(sql`${conversions.metadata} ->> 'session_id'`, browsers))
    const emptied = await this.ctx.db
      .update(webhookEvents)
      .set({
        payload: sql`${webhookEvents.payload} || '{"payload": {}, "redacted": true}'::jsonb`,
      })
      .where(
        and(
          eq(webhookEvents.provider, 'avala'),
          inArray(webhookEvents.eventType, VISIT_EVENTS),
          inArray(eventBrowser(), browsers),
        ),
      )
      .returning({ id: webhookEvents.id })
    return emptied.length
  }
}
