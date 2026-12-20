import { beforeEach, describe, expect, it, vi } from 'vitest'

const features = vi.hoisted(() => ({ piiMasking: false }))
vi.mock('@phynd/config/features', () => ({
  isFeatureEnabled: (flag: string) => flag === 'piiMasking' && features.piiMasking,
}))

import { PgDialect } from 'drizzle-orm/pg-core'
import { WaitingLeadsService } from '../leads/waiting-leads.service'
import { createTestContext } from './helpers'

const NOW = new Date('2026-12-10T18:00:00.000Z')

const ROW = {
  id: 'lead-1',
  contactName: 'Persona Ficticia',
  company: 'Empresa Ficticia',
  source: 'marketing_contact',
  status: 'new',
  createdAt: new Date('2026-11-01T18:00:00.000Z'),
  ownerId: null,
  ownerName: null,
  lastActivityAt: null,
  waitingSince: '2026-11-01T18:00:00.000Z',
  taskId: 'task-1',
  taskTitle: 'Primer contacto: Persona Ficticia',
  taskDueAt: new Date('2026-11-03T15:00:00.000Z'),
  taskOverdue: true,
}

/** Runs `list` against canned rows: first the counts, then the page. */
function setup(counts: Record<string, number>, rows: unknown[] = [ROW], roles = ['admin']) {
  const userId = roles.includes('service') ? 'service:test' : 'user-1'
  const ctx = createTestContext([], { auth: { roles, userId } })
  const results: unknown[][] = [[counts], rows]
  const qb: Record<string, unknown> = {}
  const calls: Record<string, unknown[]> = {}
  for (const method of [
    'from',
    'innerJoin',
    'leftJoin',
    'leftJoinLateral',
    'where',
    'orderBy',
    'limit',
    'offset',
  ]) {
    qb[method] = vi.fn((...args: unknown[]) => {
      calls[method] = args
      return qb
    })
  }
  qb.as = () => ({ id: 'open_task.id', title: 'open_task.title', dueAt: 'open_task.due_at' })
  qb.getSQL = () => ({ queryChunks: [] })
  // biome-ignore lint/suspicious/noThenProperty: an awaitable query builder
  qb.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(results.shift() ?? []).then(resolve)
  ctx.mockDb.select.mockReturnValue(qb)
  return { service: new WaitingLeadsService(ctx), calls }
}

const COUNTS = { total: 120, unassigned: 60, untouched: 3, overdue: 0 }

describe('WaitingLeadsService.list', () => {
  beforeEach(() => {
    features.piiMasking = false
  })

  it('maps a lead nobody has answered: the wait starts when it arrived', async () => {
    const { service } = setup(COUNTS)
    const { items, counts } = await service.list({}, NOW)
    expect(counts).toEqual(COUNTS)
    expect(items[0]).toMatchObject({
      id: 'lead-1',
      ownerId: null,
      lastActivityAt: null,
      waitingSince: new Date('2026-11-01T18:00:00.000Z'),
      waitlist: false,
      openTask: { id: 'task-1', overdue: true },
    })
  })

  it('marks a waitlist entry and a lead without an open task', async () => {
    const { service } = setup(COUNTS, [{ ...ROW, source: 'ec_waitlist', taskId: null }])
    const { items } = await service.list({}, NOW)
    expect(items[0]).toMatchObject({ waitlist: true, openTask: null })
  })

  it('pages by the filtered count and stays inside the last page', async () => {
    const unassigned = setup(COUNTS)
    expect(await unassigned.service.list({ filter: 'unassigned', page: 9 }, NOW)).toMatchObject({
      page: 2,
      pageCount: 2,
    })
    expect(unassigned.calls.offset).toEqual([50])
    const overdue = setup(COUNTS, [])
    expect(await overdue.service.list({ filter: 'overdue' }, NOW)).toMatchObject({
      page: 1,
      pageCount: 1,
      items: [],
    })
  })

  it('masks names for a machine caller, the task title included', async () => {
    features.piiMasking = true
    const { service } = setup(COUNTS, [ROW], ['service'])
    const { items } = await service.list({}, NOW)
    expect(JSON.stringify(items)).not.toContain('Ficticia')
  })

  it('never counts what the system writes as an answer', () => {
    const { service } = setup(COUNTS)
    const condition = (
      service as unknown as { lastActivityAt(): Parameters<PgDialect['sqlToQuery']>[0] }
    ).lastActivityAt()
    const { sql } = new PgDialect().sqlToQuery(condition)
    expect(sql).toContain("a.status = 'completed'")
    expect(sql).toContain("n.author_id not like 'service:%'")
    expect(sql).toContain("n.author_id not like 'system%'")
    expect(sql).toContain('where done.at >= "leads"."created_at"')
  })
})
