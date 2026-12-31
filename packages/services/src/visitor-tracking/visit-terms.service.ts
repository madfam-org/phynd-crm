import { sql } from 'drizzle-orm'
import { type ServiceContext, withTransaction } from '../context'

/** The owner set these terms: changing one is the owner's decision. */
export const VISIT_TERMS = {
  /** A visit without a name, from the day it was made. */
  namelessDays: 90,
  /** A visit joined to a person, from the day it was joined. */
  joinedMonths: 24,
  /** The words of a search joined to a person, from that same day. */
  searchedWordsMonths: 12,
} as const

const BATCH = 5_000

/** A visit made after the form was joined on the day it was made. */
const JOINED_ON = sql`greatest(coalesce(s.attached_at, s.created_at), v.viewed_at)`
const HAS_WORDS = sql`v.url ~ '[?&]q=[^&#]'`

/**
 * What is past its term: visits, and rows left with none. The raw copies of
 * events (`webhook_events`) are not covered here.
 */
function pastTerm(now: Date) {
  const { namelessDays, joinedMonths, searchedWordsMonths } = VISIT_TERMS
  const at = sql`${now.toISOString()}::timestamptz`
  const nameless = sql`${at} - make_interval(days => ${namelessDays}::int)`
  const joined = sql`${at} - make_interval(months => ${joinedMonths}::int)`
  const words = sql`${at} - make_interval(months => ${searchedWordsMonths}::int)`
  return {
    namelessVisits: sql`s.contact_id is null and v.viewed_at < ${nameless}`,
    joinedVisits: sql`s.contact_id is not null and ${JOINED_ON} < ${joined}`,
    searchedWords: sql`s.contact_id is not null and ${JOINED_ON} < ${words} and ${HAS_WORDS}`,
    emptyRows: sql`not exists (select 1 from visitor_page_views v where v.session_id = s.id)
      and coalesce(s.follow_until, '-infinity') < ${at}
      and case when s.contact_id is null then s.started_at < ${nameless}
        else coalesce(s.attached_at, s.created_at) < ${joined} end`,
    // One more day, for the visits made before the end that arrive after it.
    endedFollows: sql`s.follows_browser is not null
      and s.follow_until < ${at}::timestamptz - interval '1 day'`,
  }
}

export type VisitTermsCount = Record<keyof ReturnType<typeof pastTerm>, number>

export class VisitTermsService {
  constructor(private readonly ctx: ServiceContext) {}

  /** How much is past its term. Changes nothing. */
  async report(now = new Date()): Promise<VisitTermsCount> {
    const past = pastTerm(now)
    const visits = sql`from visitor_page_views v join visitor_sessions s on s.id = v.session_id`
    const [row] = await this.ctx.db.execute<VisitTermsCount>(sql`select
      (select count(*)::int ${visits} where ${past.namelessVisits}) as "namelessVisits",
      (select count(*)::int ${visits} where ${past.joinedVisits}) as "joinedVisits",
      (select count(*)::int ${visits} where ${past.searchedWords}) as "searchedWords",
      (select count(*)::int from visitor_sessions s where ${past.emptyRows}) as "emptyRows",
      (select count(*)::int from visitor_sessions s where ${past.endedFollows}) as "endedFollows"`)
    if (!row) throw new Error('The count of visits past their term returned nothing')
    return row
  }

  /** Deletes what is past its term, some rows at a time. Returns how much. */
  async apply(now = new Date()): Promise<VisitTermsCount> {
    const past = pastTerm(now)
    return {
      namelessVisits: await this.inBatches(() => this.deleteVisits(past.namelessVisits)),
      joinedVisits: await this.inBatches(() => this.deleteVisits(past.joinedVisits)),
      searchedWords: await this.inBatches(() => this.emptyWords(past.searchedWords)),
      endedFollows: await this.forgetBrowsers(now),
      emptyRows: await this.inBatches(() => this.deleteEmptyRows(past.emptyRows)),
    }
  }

  private async inBatches(step: () => Promise<number>): Promise<number> {
    let total = 0
    for (;;) {
      const done = await step()
      total += done
      if (done < BATCH) return total
    }
  }

  private async deleteVisits(past: ReturnType<typeof sql>): Promise<number> {
    const [row] = await this.ctx.db.execute<{ deleted: number }>(sql`
      with gone as (
        delete from visitor_page_views where id in (
          select v.id from visitor_page_views v join visitor_sessions s on s.id = v.session_id
          where ${past} limit ${BATCH}
        ) returning session_id
      ), per_row as (
        select session_id, count(*)::int as visits from gone group by session_id
      ), counted as (
        update visitor_sessions s set page_view_count = greatest(s.page_view_count - p.visits, 0)
        from per_row p where s.id = p.session_id
      )
      select count(*)::int as deleted from gone`)
    return row?.deleted ?? 0
  }

  private async emptyWords(past: ReturnType<typeof sql>): Promise<number> {
    const rows = await this.ctx.db.execute(sql`
      update visitor_page_views set url = regexp_replace(url, '([?&]q=)[^&#]+', '\\1', 'g')
      where id in (
        select v.id from visitor_page_views v join visitor_sessions s on s.id = v.session_id
        where ${past} limit ${BATCH}
      ) returning id`)
    return rows.length
  }

  /** Forgets which browser a row followed, a day after its last visit could be made. */
  async forgetBrowsers(now = new Date()): Promise<number> {
    const { endedFollows: past } = pastTerm(now)
    const rows = await this.ctx.db.execute(sql`
      update visitor_sessions s set follows_browser = null, follow_from = null, follow_until = null
      where ${past} returning s.id`)
    return rows.length
  }

  /** The conversions that pointed to a row stay, pointing to none. */
  private async deleteEmptyRows(past: ReturnType<typeof sql>): Promise<number> {
    return this.ctx.db.transaction(async (tx) => {
      const { db } = withTransaction(this.ctx, tx)
      const listed = (rows: Array<{ id: string }>) =>
        sql`(${sql.join(
          rows.map((row) => sql`${row.id}`),
          sql`, `,
        )})`
      const held = await db.execute<{ id: string }>(sql`
        select s.id from visitor_sessions s where ${past}
        limit ${BATCH} for update of s skip locked`)
      if (held.length === 0) return 0
      // A visit stored just before the rows were held is seen by this second look.
      const empty = await db.execute<{ id: string }>(sql`
        select s.id from visitor_sessions s where s.id in ${listed(held)} and ${past}`)
      if (empty.length === 0) return 0
      await db.execute(sql`
        update conversions set visitor_session_id = null
        where visitor_session_id in ${listed(empty)}`)
      await db.execute(sql`delete from visitor_sessions where id in ${listed(empty)}`)
      return empty.length
    })
  }
}
