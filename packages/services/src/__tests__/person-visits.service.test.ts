import { beforeEach, describe, expect, it } from 'vitest'
import { PersonVisitsService } from '../visitor-tracking/person-visits.service'
import { type MockDatabase, createTestContext } from './helpers'

describe('PersonVisitsService', () => {
  let service: PersonVisitsService
  let mockDb: MockDatabase

  beforeEach(() => {
    const ctx = createTestContext()
    mockDb = ctx.mockDb
    service = new PersonVisitsService(ctx)
  })

  /** One answer per query, in the order in which they are awaited. */
  const answer = (...results: unknown[][]) => {
    Object.defineProperty(mockDb._qb, 'then', {
      configurable: true,
      value: (resolve: (rows: unknown) => void) =>
        Promise.resolve(results.shift() ?? []).then(resolve),
    })
  }

  it('puts each page under its visit', async () => {
    const page = (id: string, sessionId: string) => ({
      id,
      sessionId,
      url: `https://avala.studio/${id}`,
      title: 'page_view',
      seconds: 12,
      viewedAt: new Date('2026-12-31T20:41:00Z'),
    })
    answer(
      [{ refusedAt: null }],
      [
        { id: 'second', product: 'avala' },
        { id: 'first', product: 'avala' },
      ],
      [page('precios', 'second'), page('contacto', 'first'), page('explorar', 'second')],
    )

    const { refused, visits } = await service.of('contact-1')

    expect(refused).toBe(false)
    expect(visits.map(({ id, pages }) => [id, pages.map((p) => p.id)])).toEqual([
      ['second', ['precios', 'explorar']],
      ['first', ['contacto']],
    ])
    expect(visits[0]?.pages[0]).not.toHaveProperty('sessionId')
    expect(mockDb._qb.limit).toHaveBeenLastCalledWith(100)
  })

  it("never reads the browser's id or what finds it again", async () => {
    answer([{ refusedAt: null }], [])
    await service.of('contact-1')
    const read = mockDb.select.mock.calls.flatMap(([columns]) => Object.keys(columns ?? {}))
    expect(read).toContain('product')
    for (const hidden of ['externalSessionId', 'followsBrowser', 'fingerprint']) {
      expect(read).not.toContain(hidden)
    }
  })

  it('says that the person refused, and looks for nothing', async () => {
    answer([{ refusedAt: new Date() }])
    await expect(service.of('contact-1')).resolves.toEqual({ refused: true, visits: [] })
    expect(mockDb.select).toHaveBeenCalledTimes(1)
  })
})
