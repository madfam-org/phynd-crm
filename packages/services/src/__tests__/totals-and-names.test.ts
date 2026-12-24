/**
 * Reads that must not depend on a page size: the dashboard totals and the names
 * on the engagements list. Real drizzle-orm and the real schema, so the SQL the
 * service hands to the database is what is checked.
 */
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { AnalyticsService } from '../analytics/analytics.service'
import { EngagementsService } from '../engagements/engagements.service'
import { createTestContext } from './helpers'

const dialect = new PgDialect()

/** A context whose queries answer with `results`, in the order they are awaited. */
function contextAnswering(...results: unknown[][]) {
  const ctx = createTestContext([])
  for (const result of results) {
    ctx.mockDb._qb.then.mockImplementationOnce((resolve: (value: unknown) => void) =>
      Promise.resolve(result).then(resolve),
    )
  }
  return ctx
}

function whereClauses(ctx: ReturnType<typeof createTestContext>) {
  return ctx.mockDb._qb.where.mock.calls.map(([where]) => {
    const { sql, params } = dialect.sqlToQuery(where as SQL)
    return { sql, params }
  })
}

describe('AnalyticsService.getRecordTotals', () => {
  it('counts contacts and leads in the database, without the deleted ones', async () => {
    const ctx = contextAnswering([{ count: 312 }], [{ count: 77 }])

    expect(await new AnalyticsService(ctx).getRecordTotals()).toEqual({ contacts: 312, leads: 77 })
    expect(whereClauses(ctx).map(({ sql }) => sql)).toEqual([
      '"contacts"."deleted_at" is null',
      '"leads"."deleted_at" is null',
    ])
    expect(ctx.mockDb._qb.limit).not.toHaveBeenCalled()
  })

  it('answers zero when a count is missing', async () => {
    const totals = await new AnalyticsService(contextAnswering([], [])).getRecordTotals()
    expect(totals).toEqual({ contacts: 0, leads: 0 })
  })
})

describe('EngagementsService.listWithNames', () => {
  it('looks the names up by the ids on the page, once each', async () => {
    const ctx = contextAnswering(
      [
        { id: 'e-1', contactId: 'c-1', opportunityId: 'o-1' },
        { id: 'e-2', contactId: 'c-1', opportunityId: null },
        { id: 'e-3', contactId: 'c-gone', opportunityId: 'o-gone' },
      ],
      [{ id: 'c-1', name: 'Persona Ficticia' }],
      [{ id: 'o-1', name: 'Proyecto de prueba' }],
    )

    const page = await new EngagementsService(ctx).listWithNames({ limit: 200 })

    expect(page).toMatchObject({ hasMore: false, nextCursor: null })
    expect(page.items.map((row) => [row.id, row.contactName, row.opportunityName])).toEqual([
      ['e-1', 'Persona Ficticia', 'Proyecto de prueba'],
      ['e-2', 'Persona Ficticia', null],
      ['e-3', null, null],
    ])
    expect(whereClauses(ctx).slice(1)).toEqual([
      {
        sql: '("contacts"."id" in ($1, $2) and "contacts"."deleted_at" is null)',
        params: ['c-1', 'c-gone'],
      },
      {
        sql: '("opportunities"."id" in ($1, $2) and "opportunities"."deleted_at" is null)',
        params: ['o-1', 'o-gone'],
      },
    ])
  })

  it('asks for no names when the page is empty', async () => {
    const ctx = contextAnswering([])
    expect((await new EngagementsService(ctx).listWithNames()).items).toEqual([])
    expect(ctx.mockDb.select).toHaveBeenCalledTimes(1)
  })
})
