import { createHash } from 'node:crypto'
import { isFeatureEnabled } from '@phynd/config/features'
import { laterVisitsJoin } from '@phynd/config/visits'
import {
  UNKNOWN_VISIT_PRODUCT,
  contacts,
  leads,
  visitorPageViews,
  visitorSessions,
} from '@phynd/db/schema'
import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import { type ServiceContext, withTransaction } from '../context'
import { ConflictError } from '../errors'
import { LeadScoringService } from '../lead-scoring/lead-scoring.service'

/**
 * A form or sign-in may join to the person their visits of this many days
 * before it, on the product it belongs to. Where `laterVisitsJoin` says so, it
 * also joins those of as many days after it. The owner set this limit:
 * changing it is the owner's decision.
 */
export const VISIT_JOIN_DAYS = 90
/** `device_type` of a crawler or another program: its visits are never a person's. */
export const PROGRAM_DEVICE = 'program'
const DAY_MS = 24 * 60 * 60 * 1000
const BROWSER_ROW_ATTEMPTS = 5

/** What a visit's sender knows about the browser, besides its random id. */
interface VisitDetails {
  fingerprint?: string
  ipCity?: string
  ipCountry?: string
  deviceType?: string
  browser?: string
  os?: string
  language?: string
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

type SessionRow = typeof visitorSessions.$inferSelect
/** The first and last moment at which a visit was made to join a person. */
interface Span {
  from: Date
  until: Date
}
type BrowserReport = VisitDetails & {
  externalSessionId: string
  product: string
  startedAt: Date
  endedAt?: Date
}

const daysFrom = (moment: Date, days: number) => new Date(moment.getTime() + days * DAY_MS)
const latest = (moment: Date, other?: Date | null) => (other && other > moment ? other : moment)
const earliest = (moment: Date | null | undefined, other: Date) =>
  moment && moment > other ? other : moment

/** What `follows_browser` holds: it finds the browser again without keeping its id. */
export function browserKey(product: string, externalSessionId: string): string {
  return createHash('sha256').update(`${product}:${externalSessionId}`).digest('hex')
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
    const values = { ...data, product: data.product ?? UNKNOWN_VISIT_PRODUCT }
    // Two first visits can arrive at once: the one that does not create the row
    // waits for the other, and then finds it, unless a refusal deletes it first.
    for (let attempt = 0; attempt < BROWSER_ROW_ATTEMPTS; attempt++) {
      const row = (await this.updateBrowserRow(values)) ?? (await this.createBrowserRow(values))
      if (row) return row
    }
    throw new Error("The browser's row kept being deleted while its visit was being stored")
  }

  private async updateBrowserRow(data: BrowserReport): Promise<SessionRow | null> {
    const existing = await this.getBrowserSession(data.externalSessionId, data.product)
    if (!existing) return null
    const [updated] = await this.ctx.db
      .update(visitorSessions)
      .set({
        duration: data.duration ?? existing.duration,
        endedAt: data.endedAt ?? existing.endedAt,
        deviceType: data.deviceType ?? existing.deviceType,
        browser: data.browser ?? existing.browser,
        os: data.os ?? existing.os,
        language: data.language ?? existing.language,
        ipCountry: data.ipCountry ?? existing.ipCountry,
        // The site it came from the first time; older rows may hold a label.
        referrer: isSite(existing.referrer)
          ? existing.referrer
          : (data.referrer ?? existing.referrer),
      })
      .where(eq(visitorSessions.id, existing.id))
      .returning()
    // None if it was deleted a moment ago: a refusal, or its term.
    return updated ?? null
  }

  /** Null if another visit has just created it. */
  private async createBrowserRow(data: BrowserReport): Promise<SessionRow | null> {
    const [created] = await this.ctx.db
      .insert(visitorSessions)
      .values(data)
      .onConflictDoNothing({
        target: [visitorSessions.product, visitorSessions.externalSessionId],
        where: sql`contact_id IS NULL`,
      })
      .returning()
    return created ?? null
  }

  /**
   * Joins to a person the visits that led to one conversion (a form or a
   * sign-in): those the same browser made on the same product in the
   * `VISIT_JOIN_DAYS` days before it. They move to a row of their own, which
   * does not keep the browser's id; the browser's row stays without a name.
   *
   * With `joinLater`, that row also takes the visits of those days that arrive
   * after it (`recordVisit`) and, on a product where `laterVisitsJoin`, those of
   * the `VISIT_JOIN_DAYS` days after it. The last person to send a form or sign
   * in on a browser is the one it follows.
   *
   * `reference` names the conversion. Repeating it returns the same row and
   * joins nothing more, unless it is a later sign-in, which starts the days
   * again. Returns null for a person who refused. If the sender does not say
   * the product, no visit is joined: they cannot be shown to belong to it.
   */
  async attachVisits(
    data: VisitDetails & {
      externalSessionId: string
      product?: string
      contactId: string
      convertedAt: Date
      reference: string
      joinLater?: boolean
    },
  ) {
    const { externalSessionId, convertedAt, reference, joinLater, ...details } = data
    const product = data.product ?? UNKNOWN_VISIT_PRODUCT
    const attachedId = `attached:${createHash('sha256').update(`${product}:${reference}`).digest('hex')}`

    return this.ctx.db.transaction(async (tx) => {
      const service = new VisitorTrackingService(withTransaction(this.ctx, tx))
      if (await service.refusedToJoin(data.contactId)) return null

      const already = await service.getAttached(attachedId)
      const again = joinLater === true && laterVisitsJoin(product)
      if (already && !(again && isLaterThan(convertedAt, already.endedAt))) return already

      const follows = joinLater === true
      const browser = await service.holdBrowserRow(externalSessionId, product, follows, convertedAt)
      const attached =
        already ??
        (await service.insertAttached({
          ...browserDetails(browser),
          ...withoutUndefined(details),
          externalSessionId: attachedId,
          product,
          identified: true,
          attachedAt: new Date(),
          startedAt: convertedAt,
          endedAt: convertedAt,
        }))
      if (product === UNKNOWN_VISIT_PRODUCT || browser?.deviceType === PROGRAM_DEVICE) {
        return attached
      }
      const key = follows ? browserKey(product, externalSessionId) : null
      return service.gatherVisits(attached, browser?.id ?? null, convertedAt, key)
    })
  }

  /** Brings a person's row the browser's visits; with a `key`, those yet to arrive too. */
  private async gatherVisits(
    attached: SessionRow,
    browserId: string | null,
    convertedAt: Date,
    key: string | null,
  ): Promise<SessionRow> {
    const span = (key ? await this.follow(key, attached, convertedAt) : null) ?? {
      from: daysFrom(convertedAt, -VISIT_JOIN_DAYS),
      until: convertedAt,
    }
    if (!browserId) return attached
    return (await this.moveVisits(browserId, attached.id, span)) ?? attached
  }

  private async getAttached(attachedId: string) {
    const [attached] = await this.ctx.db
      .select()
      .from(visitorSessions)
      .where(
        and(
          eq(visitorSessions.externalSessionId, attachedId),
          isNotNull(visitorSessions.attachedAt),
        ),
      )
      .limit(1)
    return attached ?? null
  }

  /** Moves the visits a browser made in that time to a person. */
  private async moveVisits(browserId: string, attachedId: string, { from, until }: Span) {
    const moved = await this.ctx.db
      .update(visitorPageViews)
      .set({ sessionId: attachedId })
      .where(
        and(
          eq(visitorPageViews.sessionId, browserId),
          gte(visitorPageViews.viewedAt, from),
          lte(visitorPageViews.viewedAt, until),
        ),
      )
      .returning({ id: visitorPageViews.id })
    if (moved.length === 0) return null
    await this.recount(browserId)
    return this.recount(attachedId)
  }

  /**
   * Whether the person refused to have visits joined to them, on this contact or
   * on another one with their email. A refusal and a form wait for each other.
   */
  private async refusedToJoin(contactId: string): Promise<boolean> {
    const [person] = await this.ctx.db
      .select({ email: contacts.email, refusedAt: contacts.visitJoinRefusedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1)
      .for('share')
    if (person?.refusedAt) return true
    if (!person?.email) return false
    const [other] = await this.ctx.db
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          sql`lower(${contacts.email}) = lower(${person.email})`,
          isNotNull(contacts.visitJoinRefusedAt),
        ),
      )
      .limit(1)
    return other !== undefined
  }

  /**
   * The browser's row, held until the transaction ends, so no visit slips in
   * between. If visits yet to arrive will join, it is created when there is none:
   * its first visit may be arriving at this moment.
   */
  private async holdBrowserRow(
    externalSessionId: string,
    product: string,
    follows: boolean,
    startedAt: Date,
  ): Promise<SessionRow | null> {
    if (product === UNKNOWN_VISIT_PRODUCT) return null
    if (follows) return this.upsertFromWebhook({ externalSessionId, product, startedAt })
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
      .for('update')
    return session ?? null
  }

  private async insertAttached(values: typeof visitorSessions.$inferInsert): Promise<SessionRow> {
    const [created] = await this.ctx.db.insert(visitorSessions).values(values).returning()
    // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
    return created!
  }

  /**
   * From this conversion on, the visits the browser reports join `row`, instead
   * of whoever they joined before. Returns between which moments a visit was
   * made to join it, or null if the browser already follows a newer conversion.
   *
   * A visit can arrive late: a page is reported when it is left, after the form
   * it holds was sent. The days before the conversion count too, except the
   * time in which the browser's visits were another person's.
   */
  private async follow(key: string, row: SessionRow, convertedAt: Date): Promise<Span | null> {
    const [current] = await this.ctx.db
      .select()
      .from(visitorSessions)
      .where(eq(visitorSessions.followsBrowser, key))
      .limit(1)
      .for('update')
    if (current && current.id !== row.id) {
      if (current.endedAt && current.endedAt > convertedAt) return null
      await this.ctx.db
        .update(visitorSessions)
        .set({ followsBrowser: null, followFrom: null, followUntil: null })
        .where(eq(visitorSessions.id, current.id))
    }
    const theirsFrom =
      current?.contactId === row.contactId
        ? current?.followFrom
        : earliest(current?.followUntil, convertedAt)
    const span = {
      from: latest(daysFrom(convertedAt, -VISIT_JOIN_DAYS), theirsFrom),
      until: laterVisitsJoin(row.product) ? daysFrom(convertedAt, VISIT_JOIN_DAYS) : convertedAt,
    }
    await this.ctx.db
      .update(visitorSessions)
      .set({
        followsBrowser: key,
        followFrom: span.from,
        followUntil: span.until,
        endedAt: convertedAt,
      })
      .where(eq(visitorSessions.id, row.id))
    return span
  }

  /** Sets a row's number of visits, their time and its start from the visits it holds. */
  private async recount(sessionId: string) {
    const held = sql`from ${visitorPageViews} where ${visitorPageViews.sessionId} = ${sessionId}`
    const [updated] = await this.ctx.db
      .update(visitorSessions)
      .set({
        pageViewCount: sql`(select count(*)::int ${held})`,
        duration: sql`coalesce((select sum(${visitorPageViews.duration})::int ${held}), ${visitorSessions.duration})`,
        startedAt: sql`least(${visitorSessions.startedAt}, (select min(${visitorPageViews.viewedAt}) ${held}))`,
      })
      .where(eq(visitorSessions.id, sessionId))
      .returning()
    return updated ?? null
  }

  /**
   * Stores one visit a product reports. It lands on the browser's row, which
   * has no name, unless the browser follows a person and it was made between
   * `follow_from` and `follow_until`, whenever it arrives. Where later visits
   * do not join, none made after their form or sign-in does.
   */
  async recordVisit(
    visit: VisitDetails & { externalSessionId: string; product?: string; startedAt: Date },
    pages: VisitedPage[],
  ) {
    const product = visit.product ?? UNKNOWN_VISIT_PRODUCT
    await this.ctx.db.transaction(async (tx) => {
      const service = new VisitorTrackingService(withTransaction(this.ctx, tx))
      // Writing the browser's row holds it: a form of that moment waits.
      const browser = await service.upsertFromWebhook(visit)
      const person =
        browser.deviceType === PROGRAM_DEVICE
          ? null
          : await service.followedBy(product, visit.externalSessionId)
      const theirs = pages.filter((page) => person !== null && isWithin(page, person))
      if (person) await service.storePages(person.id, theirs)
      await service.storePages(
        browser.id,
        pages.filter((page) => !theirs.includes(page)),
      )
    })
  }

  /** The person's row a browser's visits join now, held until the transaction ends. */
  private async followedBy(product: string, externalSessionId: string) {
    const [person] = await this.ctx.db
      .select({
        id: visitorSessions.id,
        from: visitorSessions.followFrom,
        until: laterVisitsJoin(product)
          ? visitorSessions.followUntil
          : sql<Date>`least(${visitorSessions.followUntil}, ${visitorSessions.endedAt})`.mapWith(
              visitorSessions.followUntil,
            ),
      })
      .from(visitorSessions)
      .where(eq(visitorSessions.followsBrowser, browserKey(product, externalSessionId)))
      .limit(1)
      .for('update')
    return person ?? null
  }

  /**
   * The person signed out: the browser's visits after `at` carry no name. Those
   * made before still join them if they arrive later. A sign-out older than the
   * last form or sign-in ends nothing.
   */
  async signOut(product: string, externalSessionId: string, at: Date) {
    await this.ctx.db
      .update(visitorSessions)
      .set({ followUntil: at })
      .where(
        and(
          eq(visitorSessions.followsBrowser, browserKey(product, externalSessionId)),
          lte(visitorSessions.endedAt, at),
          gte(visitorSessions.followUntil, at),
        ),
      )
  }

  /** Forgets whom the browser's visits join: none that arrives from now on does. */
  async stopFollowing(product: string, externalSessionId: string) {
    await this.ctx.db
      .update(visitorSessions)
      .set({ followsBrowser: null, followFrom: null, followUntil: null })
      .where(eq(visitorSessions.followsBrowser, browserKey(product, externalSessionId)))
  }

  private async storePages(sessionId: string, pages: VisitedPage[]) {
    if (pages.length === 0) return []
    const added = await this.ctx.db
      .insert(visitorPageViews)
      .values(pages.map((page) => ({ ...page, sessionId })))
      .returning()
    await this.recount(sessionId)
    return added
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

      return new VisitorTrackingService(withTransaction(this.ctx, tx)).storePages(sessionId, pages)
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

/** What the browser's row knows that its joined visits should keep. */
function browserDetails(browser: SessionRow | null): VisitDetails {
  return {
    deviceType: browser?.deviceType ?? undefined,
    browser: browser?.browser ?? undefined,
    os: browser?.os ?? undefined,
    language: browser?.language ?? undefined,
    ipCountry: browser?.ipCountry ?? undefined,
    referrer: browser && isSite(browser.referrer) ? browser.referrer : undefined,
  }
}

const isSite = (referrer: string | null): referrer is string =>
  referrer !== null && /^https?:\/\//.test(referrer)

const isLaterThan = (moment: Date, other: Date | null) => other !== null && moment > other

function isWithin(page: VisitedPage, span: { from: Date | null; until: Date | null }): boolean {
  const viewedAt = page.viewedAt ?? new Date()
  return (
    span.from !== null && span.until !== null && viewedAt >= span.from && viewedAt <= span.until
  )
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}
