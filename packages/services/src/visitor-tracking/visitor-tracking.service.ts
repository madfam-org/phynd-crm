import { createHash } from 'node:crypto'
import { isFeatureEnabled } from '@phynd/config/features'
import { UNKNOWN_VISIT_PRODUCT, leads, visitorPageViews, visitorSessions } from '@phynd/db/schema'
import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import { type ServiceContext, withTransaction } from '../context'
import { ConflictError } from '../errors'
import { LeadScoringService } from '../lead-scoring/lead-scoring.service'

/**
 * A form may join to the person who sent it their visits of this many days
 * before it, on the product it belongs to, and none made after it. The owner
 * set this limit: changing it is the owner's decision.
 */
export const VISIT_JOIN_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000

/** What a visit's sender knows about the browser, besides its random id. */
interface VisitDetails {
  fingerprint?: string
  ipCity?: string
  ipCountry?: string
  deviceType?: string
  browser?: string
  os?: string
  referrer?: string
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  utmTerm?: string
  utmContent?: string
  duration?: number
}

interface VisitedPage {
  url: string
  title?: string
  duration?: number
  viewedAt?: Date
}

export class VisitorTrackingService {
  constructor(private readonly ctx: ServiceContext) {}

  async list(opts?: { identified?: boolean; limit?: number }) {
    const conditions = []
    if (opts?.identified === true) {
      conditions.push(eq(visitorSessions.identified, true))
    } else if (opts?.identified === false) {
      conditions.push(eq(visitorSessions.identified, false))
    }

    return this.ctx.db
      .select()
      .from(visitorSessions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(visitorSessions.startedAt))
      .limit(opts?.limit ?? 100)
  }

  async getByContactId(contactId: string) {
    return this.ctx.db
      .select()
      .from(visitorSessions)
      .where(eq(visitorSessions.contactId, contactId))
      .orderBy(desc(visitorSessions.startedAt))
  }

  async getAnonymous(limit = 50) {
    return this.ctx.db
      .select()
      .from(visitorSessions)
      .where(isNull(visitorSessions.contactId))
      .orderBy(desc(visitorSessions.startedAt))
      .limit(limit)
  }

  /**
   * A staff member says who a browser's visits belong to. The limit is the same
   * as for a form, counted from now. A row that is already somebody's stays so.
   */
  async identifySession(sessionId: string, contactId: string) {
    const [session] = await this.ctx.db
      .select()
      .from(visitorSessions)
      .where(eq(visitorSessions.id, sessionId))
      .limit(1)
    if (!session || session.contactId) return null

    const attached = await this.attachVisits({
      externalSessionId: session.externalSessionId,
      product: session.product,
      contactId,
      convertedAt: new Date(),
      reference: `session:${sessionId}:${contactId}`,
    })

    // Recompute lead scores for leads linked to this contact
    if (isFeatureEnabled('leadScoring')) {
      await this.triggerScoringForContact(contactId)
    }

    return attached
  }

  /** The row that collects one browser's visits on one product, with no name on it. */
  async getBrowserSession(externalSessionId: string, product: string = UNKNOWN_VISIT_PRODUCT) {
    const [session] = await this.ctx.db
      .select()
      .from(visitorSessions)
      .where(
        and(
          eq(visitorSessions.product, product),
          eq(visitorSessions.externalSessionId, externalSessionId),
          isNull(visitorSessions.contactId),
        ),
      )
      .limit(1)
    return session ?? null
  }

  /**
   * Stores what a product reports about one browser. The row never names a
   * person: only `attachVisits` joins visits to one. Its number of visits is
   * not the sender's to say: `recordPageViews` counts the ones stored.
   */
  async upsertFromWebhook(
    data: VisitDetails & {
      externalSessionId: string
      product?: string
      startedAt: Date
      endedAt?: Date
    },
  ) {
    const product = data.product ?? UNKNOWN_VISIT_PRODUCT
    const existing = await this.getBrowserSession(data.externalSessionId, product)

    if (existing) {
      const [updated] = await this.ctx.db
        .update(visitorSessions)
        .set({
          duration: data.duration ?? existing.duration,
          endedAt: data.endedAt ?? existing.endedAt,
        })
        .where(eq(visitorSessions.id, existing.id))
        .returning()
      return updated ?? null
    }

    const [created] = await this.ctx.db
      .insert(visitorSessions)
      .values({ ...data, product })
      .returning()
    // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
    return created!
  }

  /**
   * Joins to a person the visits that led to one conversion (a form, for
   * example): those the same browser made on the same product in the
   * `VISIT_JOIN_DAYS` days before it. They move to a row of their own, which
   * does not keep the browser's id. The browser's row stays without a name, so
   * nothing it does later reaches the person, and older visits stay behind.
   *
   * `reference` names the conversion. Repeating it returns the same row and
   * joins nothing more. If the sender does not say the product, no earlier
   * visit is joined: they cannot be shown to belong to it.
   */
  async attachVisits(
    data: VisitDetails & {
      externalSessionId: string
      product?: string
      contactId: string
      convertedAt: Date
      reference: string
    },
  ) {
    const { externalSessionId, convertedAt, reference, ...details } = data
    const product = data.product ?? UNKNOWN_VISIT_PRODUCT
    const attachedId = `attached:${createHash('sha256').update(`${product}:${reference}`).digest('hex')}`

    return this.ctx.db.transaction(async (tx) => {
      const [already] = await tx
        .select()
        .from(visitorSessions)
        .where(
          and(
            eq(visitorSessions.externalSessionId, attachedId),
            isNotNull(visitorSessions.attachedAt),
          ),
        )
        .limit(1)
      if (already) return already

      const [created] = await tx
        .insert(visitorSessions)
        .values({
          ...details,
          externalSessionId: attachedId,
          product,
          identified: true,
          attachedAt: new Date(),
          startedAt: convertedAt,
          endedAt: convertedAt,
        })
        .returning()
      // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
      const attached = created!
      if (product === UNKNOWN_VISIT_PRODUCT) return attached

      const browser = await new VisitorTrackingService(
        withTransaction(this.ctx, tx),
      ).getBrowserSession(externalSessionId, product)
      if (!browser) return attached

      const moved = await tx
        .update(visitorPageViews)
        .set({ sessionId: attached.id })
        .where(
          and(
            eq(visitorPageViews.sessionId, browser.id),
            gte(
              visitorPageViews.viewedAt,
              new Date(convertedAt.getTime() - VISIT_JOIN_DAYS * DAY_MS),
            ),
            lte(visitorPageViews.viewedAt, convertedAt),
          ),
        )
        .returning({ viewedAt: visitorPageViews.viewedAt })
      if (moved.length === 0) return attached

      await tx
        .update(visitorSessions)
        .set({
          pageViewCount: sql`greatest(${visitorSessions.pageViewCount} - ${moved.length}, 0)`,
        })
        .where(eq(visitorSessions.id, browser.id))
      const [updated] = await tx
        .update(visitorSessions)
        .set({
          pageViewCount: moved.length,
          startedAt: new Date(Math.min(...moved.map((view) => view.viewedAt.getTime()))),
        })
        .where(eq(visitorSessions.id, attached.id))
        .returning()
      return updated ?? attached
    })
  }

  /** Adds a visit to a browser's row, never to a person's. */
  async recordPageView(data: VisitedPage & { sessionId: string }) {
    const { sessionId, ...page } = data
    const [pageView] = await this.recordPageViews(sessionId, [page])
    // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
    return pageView!
  }

  /**
   * Adds visits to a browser's row and sets its number of visits from the ones
   * it holds. The row is locked first, so visits that arrive together are all
   * counted.
   */
  async recordPageViews(sessionId: string, pages: VisitedPage[]) {
    return this.ctx.db.transaction(async (tx) => {
      const [session] = await tx
        .select({ contactId: visitorSessions.contactId })
        .from(visitorSessions)
        .where(eq(visitorSessions.id, sessionId))
        .limit(1)
        .for('update')
      if (session?.contactId) {
        throw new ConflictError('A visit cannot be added to a session already joined to a contact')
      }

      const added = await tx
        .insert(visitorPageViews)
        .values(pages.map((page) => ({ ...page, sessionId })))
        .returning()
      await tx
        .update(visitorSessions)
        .set({
          pageViewCount: sql`(select count(*)::int from ${visitorPageViews} where ${visitorPageViews.sessionId} = ${sessionId})`,
        })
        .where(eq(visitorSessions.id, sessionId))
      return added
    })
  }

  async getPageViews(sessionId: string) {
    return this.ctx.db
      .select()
      .from(visitorPageViews)
      .where(eq(visitorPageViews.sessionId, sessionId))
      .orderBy(desc(visitorPageViews.viewedAt))
  }

  async getMetrics() {
    const [result] = await this.ctx.db
      .select({
        totalSessions: sql<number>`count(*)::int`,
        identifiedSessions: sql<number>`count(*) filter (where ${visitorSessions.identified} = true)::int`,
        anonymousSessions: sql<number>`count(*) filter (where ${visitorSessions.identified} = false)::int`,
        avgDuration: sql<number>`coalesce(avg(${visitorSessions.duration}), 0)::int`,
      })
      .from(visitorSessions)

    return (
      result ?? { totalSessions: 0, identifiedSessions: 0, anonymousSessions: 0, avgDuration: 0 }
    )
  }

  private async triggerScoringForContact(contactId: string) {
    try {
      const contactLeads = await this.ctx.db
        .select({ id: leads.id })
        .from(leads)
        .where(eq(leads.contactId, contactId))
      const scoringService = new LeadScoringService(this.ctx)
      for (const lead of contactLeads) {
        await scoringService.computeScore(lead.id)
      }
    } catch {
      // Non-blocking: scoring failure should not break visitor tracking
    }
  }
}
