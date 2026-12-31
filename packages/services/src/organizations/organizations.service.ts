import {
  contacts,
  conversions,
  leads,
  users,
  visitorPageViews,
  visitorSessions,
} from '@phynd/db/schema'
import {
  type SQL,
  type SQLWrapper,
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
  sql,
} from 'drizzle-orm'
import { type CustomerHealth, withCustomerHealth } from '../contacts/customer-health'
import type { ServiceContext } from '../context'
import { testContactCondition, testLeadCondition } from '../leads/test-lead'
import { maskEmail, maskPersonName, maskWholeValue, shouldMaskPiiForAgent } from '../pii/mask'
import { containsPattern } from '../search/like-pattern'

export const ORGANIZATIONS_PAGE_SIZE = 50
/** The newest requests and days a page shows; its totals always count them all. */
export const ORGANIZATION_ROWS_SHOWN = 50

/** A day is a day in Mexico City, where the staff works. */
const STAFF_TIME_ZONE = 'America/Mexico_City'

export const PLAN_CHANGES = [
  'started',
  'changed',
  'paused',
  'resumed',
  'cancelled',
  'expired',
] as const
export type PlanChange = (typeof PLAN_CHANGES)[number]

/** What each stored subscription event says of a plan. Payments are not here. */
export const PLAN_CHANGE_BY_CONVERSION_TYPE: Readonly<Record<string, PlanChange>> = {
  dhanam_subscription_created: 'started',
  dhanam_subscription_updated: 'changed',
  dhanam_subscription_paused: 'paused',
  dhanam_subscription_resumed: 'resumed',
  dhanam_subscription_deleted: 'cancelled',
  dhanam_subscription_cancelled: 'cancelled',
  dhanam_subscription_canceled: 'cancelled',
  dhanam_subscription_expired: 'expired',
}
const PLAN_CONVERSION_TYPES = Object.keys(PLAN_CHANGE_BY_CONVERSION_TYPE)

export interface OrganizationSummary {
  id: string
  name: string
  people: number
  customers: number
  requests: number
  /** The last request, visit or plan change of any of its people. */
  lastActivityAt: Date | null
}

export interface OrganizationsPage {
  items: OrganizationSummary[]
  total: number
  page: number
  pageCount: number
}

export interface OrganizationPerson {
  id: string
  name: string
  email: string | null
  ownerName: string | null
  lifecycleStage: string
  health: CustomerHealth | null
  requests: number
  days: number
  /** Seconds on the pages whose time is known; null when none is. */
  seconds: number | null
  lastVisitAt: Date | null
  /** Asked not to have visits joined to them, so none is here. */
  visitsRefused: boolean
}

export interface OrganizationRequest {
  id: string
  contactId: string
  contactName: string
  source: string | null
  status: string
  createdAt: Date
}

export interface OrganizationPlanChange {
  id: string
  contactId: string
  contactName: string
  change: PlanChange
  planId: string | null
  at: Date
}

export interface OrganizationDay {
  /** `YYYY-MM-DD`, in Mexico City. */
  day: string
  contactId: string
  contactName: string
  product: string
  pages: number
  seconds: number | null
}

export interface OrganizationDetail {
  id: string
  name: string
  /** Every other way its people wrote the name. */
  otherNames: string[]
  people: OrganizationPerson[]
  requests: OrganizationRequest[]
  plans: OrganizationPlanChange[]
  visits: {
    /** Different days on which any of its people visited. */
    days: number
    pages: number
    /** Pages whose time is known: `seconds` adds only those. */
    timedPages: number
    seconds: number | null
    recent: OrganizationDay[]
  }
}

const toDate = (value: unknown): Date | null => (value ? new Date(value as string) : null)
const viewedDay = () =>
  sql`(${visitorPageViews.viewedAt} at time zone ${sql.raw(`'${STAFF_TIME_ZONE}'`)})::date`

/**
 * A company or institution, seen through the people who said they belong to it.
 * Nobody creates one: it is every live contact with the same `company_key`,
 * which Postgres works out from the company each person gave. Correcting a
 * contact's company moves that person to the right one. Test traffic is out.
 */
export class OrganizationsService {
  constructor(private readonly ctx: ServiceContext) {}

  async list(input: { query?: string; page?: number } = {}): Promise<OrganizationsPage> {
    const query = input.query?.trim()
    const organizations = and(sql`${contacts.companyKey} is not null`, this.livePeople())
    const matches = query
      ? sql`bool_or(${contacts.company} ilike ${containsPattern(query)})`
      : undefined

    const matching = this.ctx.db
      .select({ id: contacts.companyKey })
      .from(contacts)
      .where(organizations)
      .groupBy(contacts.companyKey)
      .having(matches)
      .as('matching')
    const [counted] = await this.ctx.db.select({ total: sql<number>`count(*)::int` }).from(matching)
    const total = counted?.total ?? 0
    const pageCount = Math.max(1, Math.ceil(total / ORGANIZATIONS_PAGE_SIZE))
    const page = Math.min(Math.max(1, input.page ?? 1), pageCount)

    const { asked, visited, planned } = this.activity()
    const lastActivityAt = sql<
      string | null
    >`max(greatest(${asked.lastAt}, ${visited.lastAt}, ${planned.lastAt}))`
    const rows = await this.ctx.db
      .select({
        id: sql<string>`${contacts.companyKey}`,
        name: this.commonName(),
        people: sql<number>`count(*)::int`,
        customers: sql<number>`(count(*) filter (where ${contacts.lifecycleStage} = 'customer'))::int`,
        requests: sql<number>`coalesce(sum(${asked.requests}), 0)::int`,
        lastActivityAt,
      })
      .from(contacts)
      .leftJoin(asked, eq(asked.contactId, contacts.id))
      .leftJoin(visited, eq(visited.contactId, contacts.id))
      .leftJoin(planned, eq(planned.contactId, contacts.id))
      .where(organizations)
      .groupBy(contacts.companyKey)
      .having(matches)
      .orderBy(sql`${lastActivityAt} desc nulls last`, this.commonName(), contacts.companyKey)
      .limit(ORGANIZATIONS_PAGE_SIZE)
      .offset((page - 1) * ORGANIZATIONS_PAGE_SIZE)

    const mask = shouldMaskPiiForAgent(this.ctx.auth)
    return {
      items: rows.map((row) => ({
        ...row,
        name: (mask ? maskWholeValue(row.name) : row.name) ?? '',
        lastActivityAt: toDate(row.lastActivityAt),
      })),
      total,
      page,
      pageCount,
    }
  }

  async getById(id: string): Promise<OrganizationDetail | null> {
    const theirs = and(eq(contacts.companyKey, id), this.livePeople())
    const [named] = await this.ctx.db
      .select({
        name: this.commonName(),
        names: sql<string[]>`array_agg(distinct trim(${contacts.company}))`,
      })
      .from(contacts)
      .where(theirs)
      .having(sql`count(*) > 0`)
    if (!named) return null

    const [people, requests, plans, visits] = await Promise.all([
      this.people(theirs),
      this.requests(theirs),
      this.plans(theirs),
      this.visits(theirs),
    ])
    const detail: OrganizationDetail = {
      id,
      name: named.name,
      otherNames: named.names.filter((name) => name !== named.name),
      people,
      requests,
      plans,
      visits,
    }
    return shouldMaskPiiForAgent(this.ctx.auth) ? masked(detail) : detail
  }

  private livePeople() {
    return and(isNull(contacts.deletedAt), not(testContactCondition()))
  }

  /** The spelling most of its people gave. */
  private commonName() {
    return sql<string>`mode() within group (order by trim(${contacts.company}))`
  }

  /**
   * What each contact asked for, visited and changed of plan, one row each.
   * With `theirs`, only of those people.
   */
  private activity(theirs?: SQL) {
    const { db } = this.ctx
    const among = (contactId: SQLWrapper) =>
      theirs
        ? inArray(contactId, db.select({ id: contacts.id }).from(contacts).where(theirs))
        : undefined
    return {
      asked: db
        .select({
          contactId: leads.contactId,
          requests: sql<number>`count(*)::int`.as('requests'),
          lastAt: sql<string | null>`max(${leads.createdAt})`.as('asked_at'),
        })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(and(isNull(leads.deletedAt), not(testLeadCondition(db)), among(leads.contactId)))
        .groupBy(leads.contactId)
        .as('asked'),
      visited: db
        .select({
          contactId: visitorSessions.contactId,
          days: sql<number>`count(distinct ${viewedDay()})::int`.as('days'),
          seconds: sql<number | null>`sum(${visitorPageViews.duration})::int`.as('seconds'),
          lastAt: sql<string | null>`max(${visitorPageViews.viewedAt})`.as('visited_at'),
        })
        .from(visitorSessions)
        .innerJoin(visitorPageViews, eq(visitorPageViews.sessionId, visitorSessions.id))
        .where(and(isNotNull(visitorSessions.contactId), among(visitorSessions.contactId)))
        .groupBy(visitorSessions.contactId)
        .as('visited'),
      planned: db
        .select({
          contactId: conversions.contactId,
          lastAt: sql<string | null>`max(${conversions.convertedAt})`.as('planned_at'),
        })
        .from(conversions)
        .where(and(inArray(conversions.type, PLAN_CONVERSION_TYPES), among(conversions.contactId)))
        .groupBy(conversions.contactId)
        .as('planned'),
    }
  }

  private async people(theirs: SQL | undefined): Promise<OrganizationPerson[]> {
    const { asked, visited, planned } = this.activity(theirs)
    const rows = await this.ctx.db
      .select({
        id: contacts.id,
        name: contacts.name,
        email: contacts.email,
        ownerName: sql<string | null>`coalesce(${users.name}, ${users.email})`,
        lifecycleStage: contacts.lifecycleStage,
        requests: sql<number>`coalesce(${asked.requests}, 0)`,
        days: sql<number>`coalesce(${visited.days}, 0)`,
        seconds: visited.seconds,
        lastVisitAt: visited.lastAt,
        visitsRefused: sql<boolean>`${contacts.visitJoinRefusedAt} is not null`,
      })
      .from(contacts)
      .leftJoin(users, eq(users.id, contacts.ownerId))
      .leftJoin(asked, eq(asked.contactId, contacts.id))
      .leftJoin(visited, eq(visited.contactId, contacts.id))
      .leftJoin(planned, eq(planned.contactId, contacts.id))
      .where(theirs)
      .orderBy(
        sql`greatest(${asked.lastAt}, ${visited.lastAt}, ${planned.lastAt}) desc nulls last`,
        asc(contacts.name),
        asc(contacts.id),
      )
    return withCustomerHealth(
      this.ctx,
      rows.map((row) => ({ ...row, lastVisitAt: toDate(row.lastVisitAt) })),
    )
  }

  private async requests(theirs: SQL | undefined): Promise<OrganizationRequest[]> {
    return this.ctx.db
      .select({
        id: leads.id,
        contactId: contacts.id,
        contactName: contacts.name,
        source: leads.source,
        status: leads.status,
        createdAt: leads.createdAt,
      })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(and(theirs, isNull(leads.deletedAt), not(testLeadCondition(this.ctx.db))))
      .orderBy(desc(leads.createdAt), desc(leads.id))
      .limit(ORGANIZATION_ROWS_SHOWN)
  }

  private async plans(theirs: SQL | undefined): Promise<OrganizationPlanChange[]> {
    const rows = await this.ctx.db
      .select({
        id: conversions.id,
        contactId: contacts.id,
        contactName: contacts.name,
        type: conversions.type,
        planId: sql<string | null>`${conversions.metadata} ->> 'plan_id'`,
        subscriptionId: sql<string | null>`${conversions.metadata} ->> 'subscription_id'`,
        at: conversions.convertedAt,
      })
      .from(conversions)
      .innerJoin(contacts, eq(contacts.id, conversions.contactId))
      .where(and(theirs, inArray(conversions.type, PLAN_CONVERSION_TYPES)))
      .orderBy(asc(conversions.convertedAt), asc(conversions.id))
    return planChanges(rows)
  }

  private async visits(theirs: SQL | undefined): Promise<OrganizationDetail['visits']> {
    const { db } = this.ctx
    const measured = {
      pages: sql<number>`count(*)::int`,
      seconds: sql<number | null>`sum(${visitorPageViews.duration})::int`,
    }
    const [[totals], recent] = await Promise.all([
      db
        .select({
          ...measured,
          days: sql<number>`count(distinct ${viewedDay()})::int`,
          timedPages: sql<number>`count(${visitorPageViews.duration})::int`,
        })
        .from(visitorPageViews)
        .innerJoin(visitorSessions, eq(visitorSessions.id, visitorPageViews.sessionId))
        .innerJoin(contacts, eq(contacts.id, visitorSessions.contactId))
        .where(theirs),
      db
        .select({
          ...measured,
          day: sql<string>`${viewedDay()}::text`,
          contactId: contacts.id,
          contactName: contacts.name,
          product: visitorSessions.product,
        })
        .from(visitorPageViews)
        .innerJoin(visitorSessions, eq(visitorSessions.id, visitorPageViews.sessionId))
        .innerJoin(contacts, eq(contacts.id, visitorSessions.contactId))
        .where(theirs)
        .groupBy(viewedDay(), contacts.id, contacts.name, visitorSessions.product)
        .orderBy(sql`${viewedDay()} desc`, asc(contacts.name), asc(visitorSessions.product))
        .limit(ORGANIZATION_ROWS_SHOWN),
    ])
    return {
      days: totals?.days ?? 0,
      pages: totals?.pages ?? 0,
      timedPages: totals?.timedPages ?? 0,
      seconds: totals?.seconds ?? null,
      recent,
    }
  }
}

interface PlanEventRow {
  id: string
  contactId: string
  contactName: string
  type: string
  planId: string | null
  subscriptionId: string | null
  at: Date
}

/**
 * The changes of plan in a list of stored subscription events, oldest first in
 * and newest first out. Billing repeats itself: the same event arrives by two
 * routes, and «updated» comes with every renewal. Only what changed is kept.
 */
export function planChanges(events: readonly PlanEventRow[]): OrganizationPlanChange[] {
  const last = new Map<string, { change: PlanChange; planId: string | null }>()
  const changes: OrganizationPlanChange[] = []
  for (const { type, subscriptionId, ...event } of events) {
    const change = PLAN_CHANGE_BY_CONVERSION_TYPE[type]
    if (!change) continue
    const subscription = `${event.contactId}:${subscriptionId ?? ''}`
    const before = last.get(subscription)
    const samePlan = !event.planId || event.planId === before?.planId
    if (change === 'changed' ? samePlan : change === before?.change && samePlan) continue
    const planId = event.planId ?? before?.planId ?? null
    last.set(subscription, { change, planId })
    changes.push({ ...event, change, planId })
  }
  return changes.reverse()
}

function masked(detail: OrganizationDetail): OrganizationDetail {
  const hideName = <T extends { contactName: string }>(row: T): T => ({
    ...row,
    contactName: maskPersonName(row.contactName),
  })
  return {
    ...detail,
    name: maskWholeValue(detail.name) ?? '',
    otherNames: [],
    people: detail.people.map((person) => ({
      ...person,
      name: maskPersonName(person.name),
      email: maskEmail(person.email),
    })),
    requests: detail.requests.map(hideName),
    plans: detail.plans.map(hideName),
    visits: { ...detail.visits, recent: detail.visits.recent.map(hideName) },
  }
}
