import { contacts, visitorPageViews, visitorSessions } from '@phynd/db/schema'
import { desc, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '../context'

/** Pages shown of one person, the newest. A person's 90 days can hold hundreds. */
const PAGES_SHOWN = 100

export interface PersonVisitPage {
  id: string
  url: string
  title: string | null
  /** Null when its time was not measured. */
  seconds: number | null
  viewedAt: Date
}

/** The visits one form or sign-in joined to a person: one browser, on one product. */
export interface PersonVisit
  extends Pick<
    typeof visitorSessions.$inferSelect,
    | 'id'
    | 'product'
    | 'deviceType'
    | 'browser'
    | 'os'
    | 'language'
    | 'ipCity'
    | 'ipCountry'
    | 'referrer'
    | 'utmSource'
    | 'utmMedium'
    | 'utmCampaign'
  > {
  /** All of them; `pages` holds the newest. */
  pageCount: number
  /** Null when no page's time was measured. */
  seconds: number | null
  pages: PersonVisitPage[]
}

export interface PersonVisits {
  /** The person asked us not to join visits to them: there are none to show. */
  refused: boolean
  visits: PersonVisit[]
}

/** Reads the visits `VisitorTrackingService.attachVisits` joined to a person. */
export class PersonVisitsService {
  constructor(private readonly ctx: ServiceContext) {}

  /**
   * What one person opened and for how long, for the staff who answer them. The
   * browser's id and what finds it again stay out.
   */
  async of(contactId: string): Promise<PersonVisits> {
    const [person] = await this.ctx.db
      .select({ refusedAt: contacts.visitJoinRefusedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1)
    if (person?.refusedAt) return { refused: true, visits: [] }

    const visits = await this.ctx.db
      .select({
        id: visitorSessions.id,
        product: visitorSessions.product,
        deviceType: visitorSessions.deviceType,
        browser: visitorSessions.browser,
        os: visitorSessions.os,
        language: visitorSessions.language,
        ipCity: visitorSessions.ipCity,
        ipCountry: visitorSessions.ipCountry,
        referrer: visitorSessions.referrer,
        utmSource: visitorSessions.utmSource,
        utmMedium: visitorSessions.utmMedium,
        utmCampaign: visitorSessions.utmCampaign,
        pageCount: visitorSessions.pageViewCount,
        seconds: visitorSessions.duration,
      })
      .from(visitorSessions)
      .where(eq(visitorSessions.contactId, contactId))
      .orderBy(desc(visitorSessions.startedAt))
    if (visits.length === 0) return { refused: false, visits: [] }

    const pages = await this.ctx.db
      .select({
        id: visitorPageViews.id,
        sessionId: visitorPageViews.sessionId,
        url: visitorPageViews.url,
        title: visitorPageViews.title,
        seconds: visitorPageViews.duration,
        viewedAt: visitorPageViews.viewedAt,
      })
      .from(visitorPageViews)
      .where(
        inArray(
          visitorPageViews.sessionId,
          visits.map(({ id }) => id),
        ),
      )
      .orderBy(desc(visitorPageViews.viewedAt))
      .limit(PAGES_SHOWN)

    return {
      refused: false,
      visits: visits.map((visit) => ({
        ...visit,
        pages: pages
          .filter(({ sessionId }) => sessionId === visit.id)
          .map(({ sessionId: _, ...page }) => page),
      })),
    }
  }
}
