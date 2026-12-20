import { activities, contacts, leads, notes, users } from '@phynd/db/schema'
import { type SQL, and, eq, isNull, not, notInArray, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '../context'
import { maskPersonName, maskWholeValue, shouldMaskPiiForAgent } from '../pii/mask'
import { testLeadCondition } from './test-lead'

/** A lead in one of these has an outcome: nobody is waiting for an answer. */
const CLOSED_STATUSES = ['converted', 'unqualified']

/** Avala's source for «tell me when this standard is available». */
const WAITLIST_SOURCE = 'ec_waitlist'

export const WAITING_LEAD_FILTERS = ['all', 'unassigned', 'untouched', 'overdue'] as const
export type WaitingLeadFilter = (typeof WAITING_LEAD_FILTERS)[number]

export const WAITING_LEADS_PAGE_SIZE = 50

export interface WaitingLead {
  id: string
  contactName: string | null
  company: string | null
  source: string | null
  status: string
  /** Asked only to hear when a standard is available: never a sales target. */
  waitlist: boolean
  createdAt: Date
  ownerId: string | null
  ownerName: string | null
  /** The last thing a person did about this lead since it arrived, or null. */
  lastActivityAt: Date | null
  /** `lastActivityAt`, else `createdAt`. */
  waitingSince: Date
  /** The pending activity due first, on the lead or its contact. */
  openTask: { id: string; title: string; dueAt: Date | null; overdue: boolean } | null
}

export interface WaitingLeadsCounts {
  total: number
  /** No owner. */
  unassigned: number
  /** Nobody has done anything since the lead arrived. */
  untouched: number
  /** At least one pending activity past its due date. */
  overdue: number
}

export interface WaitingLeadsPage {
  items: WaitingLead[]
  counts: WaitingLeadsCounts
  page: number
  pageCount: number
}

const toDate = (value: unknown): Date | null => (value ? new Date(value as string) : null)

/**
 * Open leads by how long they have waited: the time since a person last did
 * something about them, longest first. "Something" is an activity completed
 * on the lead or its contact, or a note written there by a person, after the
 * lead arrived. What the system writes by itself (the first-contact task it
 * opens, the note with the prospect's message) is not an answer and does not
 * count. Test traffic is left out unless asked for.
 */
export class WaitingLeadsService {
  constructor(private readonly ctx: ServiceContext) {}

  async list(
    input: { filter?: WaitingLeadFilter; page?: number; includeTest?: boolean } = {},
    now: Date = new Date(),
  ): Promise<WaitingLeadsPage> {
    const filter = input.filter ?? 'all'
    const openTask = this.openTask()
    const overdue = sql`coalesce(${openTask.dueAt} < ${now.toISOString()}::timestamptz, false)`
    const lastActivityAt = this.lastActivityAt()
    const waitingSince = sql`coalesce(${lastActivityAt}, ${leads.createdAt})`

    // A deleted contact's name is not shown, even while its lead is still open.
    const liveContact = and(eq(contacts.id, leads.contactId), isNull(contacts.deletedAt))
    const base = and(
      isNull(leads.deletedAt),
      notInArray(leads.status, CLOSED_STATUSES),
      input.includeTest ? undefined : not(testLeadCondition(this.ctx.db)),
    )
    const byFilter: Record<WaitingLeadFilter, SQL | undefined> = {
      all: undefined,
      unassigned: isNull(leads.ownerId),
      untouched: sql`${lastActivityAt} is null`,
      overdue,
    }

    const [row] = await this.ctx.db
      .select({
        total: sql<number>`count(*)::int`,
        unassigned: sql<number>`(count(*) filter (where ${byFilter.unassigned}))::int`,
        untouched: sql<number>`(count(*) filter (where ${byFilter.untouched}))::int`,
        overdue: sql<number>`(count(*) filter (where ${overdue}))::int`,
      })
      .from(leads)
      .leftJoin(contacts, liveContact)
      .leftJoinLateral(openTask, sql`true`)
      .where(base)
    const counts = row ?? { total: 0, unassigned: 0, untouched: 0, overdue: 0 }

    const matching = filter === 'all' ? counts.total : counts[filter]
    const pageCount = Math.max(1, Math.ceil(matching / WAITING_LEADS_PAGE_SIZE))
    const page = Math.min(Math.max(1, input.page ?? 1), pageCount)

    const rows = await this.ctx.db
      .select({
        id: leads.id,
        contactName: contacts.name,
        company: contacts.company,
        source: leads.source,
        status: leads.status,
        createdAt: leads.createdAt,
        ownerId: leads.ownerId,
        ownerName: sql<string | null>`coalesce(${users.name}, ${users.email})`,
        lastActivityAt: sql<string | null>`${lastActivityAt}`,
        waitingSince: sql<string>`${waitingSince}`,
        taskId: openTask.id,
        taskTitle: openTask.title,
        taskDueAt: openTask.dueAt,
        taskOverdue: sql<boolean>`${overdue}`,
      })
      .from(leads)
      .leftJoin(contacts, liveContact)
      .leftJoin(users, eq(users.id, leads.ownerId))
      .leftJoinLateral(openTask, sql`true`)
      .where(and(base, byFilter[filter]))
      .orderBy(sql`${waitingSince} asc`, leads.id)
      .limit(WAITING_LEADS_PAGE_SIZE)
      .offset((page - 1) * WAITING_LEADS_PAGE_SIZE)

    const mask = shouldMaskPiiForAgent(this.ctx.auth)
    return {
      counts,
      page,
      pageCount,
      items: rows.map((r) => ({
        id: r.id,
        contactName: mask && r.contactName ? maskPersonName(r.contactName) : r.contactName,
        company: mask ? maskWholeValue(r.company) : r.company,
        source: r.source,
        status: r.status,
        waitlist: r.source === WAITLIST_SOURCE,
        createdAt: r.createdAt,
        ownerId: r.ownerId,
        ownerName: r.ownerName,
        lastActivityAt: toDate(r.lastActivityAt),
        waitingSince: toDate(r.waitingSince) ?? r.createdAt,
        // The task's title carries the prospect's name, so it is masked too.
        openTask: r.taskId
          ? {
              id: r.taskId,
              title: (mask ? maskWholeValue(r.taskTitle) : r.taskTitle) ?? '',
              dueAt: r.taskDueAt,
              overdue: r.taskOverdue,
            }
          : null,
      })),
    }
  }

  private openTask() {
    return this.ctx.db
      .select({ id: activities.id, title: activities.title, dueAt: activities.dueAt })
      .from(activities)
      .where(
        and(
          eq(activities.status, 'pending'),
          or(
            and(eq(activities.entityType, 'lead'), eq(activities.entityId, leads.id)),
            and(eq(activities.entityType, 'contact'), eq(activities.entityId, leads.contactId)),
          ),
        ),
      )
      .orderBy(sql`${activities.dueAt} asc nulls last`, activities.createdAt)
      .limit(1)
      .as('open_task')
  }

  private lastActivityAt(): SQL {
    // A correlated subquery for a query on `leads`; aliases keep its columns
    // apart from the outer query's.
    return sql`(
      select max(done.at) from (
        select coalesce(a.completed_at, a.updated_at) as at
        from ${activities} a
        where a.status = 'completed'
          and ((a.entity_type = 'lead' and a.entity_id = ${leads.id})
            or (a.entity_type = 'contact' and a.entity_id = ${leads.contactId}))
        union all
        select n.created_at as at
        from ${notes} n
        where n.author_id not like 'service:%' and n.author_id not like 'system%'
          and ((n.entity_type = 'lead' and n.entity_id = ${leads.id})
            or (n.entity_type = 'contact' and n.entity_id = ${leads.contactId}))
      ) done
      where done.at >= ${leads.createdAt}
    )`
  }
}
