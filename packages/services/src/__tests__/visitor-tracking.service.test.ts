import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  VISIT_JOIN_DAYS,
  VisitorTrackingService,
} from '../visitor-tracking/visitor-tracking.service'
import { type MockDatabase, createTestContext, makePageView, makeVisitorSession } from './helpers'

vi.mock('@phynd/config/features', () => ({
  isFeatureEnabled: vi.fn().mockReturnValue(false),
}))

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => ({ _tag: 'and', args })),
  desc: vi.fn((col: unknown) => ({ _tag: 'desc', col })),
  eq: vi.fn((col: unknown, val: unknown) => ({ _tag: 'eq', col, val })),
  gte: vi.fn((col: unknown, val: unknown) => ({ _tag: 'gte', col, val })),
  isNotNull: vi.fn((col: unknown) => ({ _tag: 'isNotNull', col })),
  isNull: vi.fn((col: unknown) => ({ _tag: 'isNull', col })),
  lte: vi.fn((col: unknown, val: unknown) => ({ _tag: 'lte', col, val })),
  sql: vi.fn(() => ({ _tag: 'sql' })),
}))

vi.mock('@phynd/db/schema', () => ({
  UNKNOWN_VISIT_PRODUCT: 'unknown',
  contacts: {
    email: 'contacts.email',
    id: 'contacts.id',
    visitJoinRefusedAt: 'contacts.visitJoinRefusedAt',
  },
  leads: {
    contactId: 'leads.contactId',
    id: 'leads.id',
  },
  visitorPageViews: {
    id: 'visitorPageViews.id',
    sessionId: 'visitorPageViews.sessionId',
    viewedAt: 'visitorPageViews.viewedAt',
  },
  visitorSessions: {
    attachedAt: 'visitorSessions.attachedAt',
    contactId: 'visitorSessions.contactId',
    duration: 'visitorSessions.duration',
    endedAt: 'visitorSessions.endedAt',
    externalSessionId: 'visitorSessions.externalSessionId',
    followsBrowser: 'visitorSessions.followsBrowser',
    followFrom: 'visitorSessions.followFrom',
    id: 'visitorSessions.id',
    identified: 'visitorSessions.identified',
    pageViewCount: 'visitorSessions.pageViewCount',
    product: 'visitorSessions.product',
    startedAt: 'visitorSessions.startedAt',
  },
}))

describe('VisitorTrackingService', () => {
  let service: VisitorTrackingService
  let mockDb: MockDatabase

  beforeEach(() => {
    const ctx = createTestContext()
    mockDb = ctx.mockDb
    service = new VisitorTrackingService(ctx)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  // -------------------------------------------------------------------------
  // list()
  // -------------------------------------------------------------------------
  describe('list()', () => {
    it('returns visitor sessions', async () => {
      mockDb._qb._result = [makeVisitorSession()]
      const result = await service.list()
      expect(result).toHaveLength(1)
      expect(mockDb.select).toHaveBeenCalled()
    })

    it('returns empty when no sessions', async () => {
      mockDb._qb._result = []
      const result = await service.list()
      expect(result).toHaveLength(0)
    })

    it('filters by identified status', async () => {
      mockDb._qb._result = [makeVisitorSession({ identified: true })]
      const result = await service.list({ identified: true })
      expect(result).toHaveLength(1)
      expect(mockDb._qb.where).toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // getByContactId()
  // -------------------------------------------------------------------------
  describe('getByContactId()', () => {
    it('returns sessions for a contact', async () => {
      mockDb._qb._result = [makeVisitorSession({ contactId: 'contact-001', identified: true })]
      const result = await service.getByContactId('contact-001')
      expect(result).toHaveLength(1)
      expect(mockDb._qb.where).toHaveBeenCalled()
    })

    it('returns empty when contact has no sessions', async () => {
      mockDb._qb._result = []
      const result = await service.getByContactId('contact-none')
      expect(result).toHaveLength(0)
    })
  })

  // -------------------------------------------------------------------------
  // getAnonymous()
  // -------------------------------------------------------------------------
  describe('getAnonymous()', () => {
    it('returns anonymous sessions', async () => {
      mockDb._qb._result = [makeVisitorSession({ identified: false })]
      const result = await service.getAnonymous()
      expect(result).toHaveLength(1)
      expect(mockDb._qb.where).toHaveBeenCalled()
    })

    it('returns empty when no anonymous sessions', async () => {
      mockDb._qb._result = []
      const result = await service.getAnonymous()
      expect(result).toHaveLength(0)
    })
  })

  /** One result per query, in the order the service makes them. */
  function answerInOrder(...results: unknown[][]) {
    let call = 0
    mockDb._qb.then.mockImplementation((resolve: (v: unknown) => void) =>
      Promise.resolve(results[call++] ?? []).then(resolve),
    )
  }

  // -------------------------------------------------------------------------
  // upsertFromWebhook()
  // -------------------------------------------------------------------------
  describe('upsertFromWebhook()', () => {
    it('looks only for the nameless row of that browser on that product', async () => {
      const row = makeVisitorSession({ product: 'avala' })
      answerInOrder([row], [row])
      await service.upsertFromWebhook({
        externalSessionId: 'browser-1',
        product: 'avala',
        startedAt: new Date(),
      })
      expect(mockDb._qb.where).toHaveBeenNthCalledWith(1, {
        _tag: 'and',
        args: [
          { _tag: 'eq', col: 'visitorSessions.product', val: 'avala' },
          { _tag: 'eq', col: 'visitorSessions.externalSessionId', val: 'browser-1' },
          { _tag: 'isNull', col: 'visitorSessions.contactId' },
        ],
      })
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(mockDb._qb.set.mock.calls[0]?.[0]).not.toHaveProperty('contactId')
    })

    it('says the product is unknown when the sender does not name one', async () => {
      answerInOrder([], [makeVisitorSession()])
      await service.upsertFromWebhook({ externalSessionId: 'browser-1', startedAt: new Date() })
      expect(mockDb._qb.values).toHaveBeenCalledWith(
        expect.objectContaining({ externalSessionId: 'browser-1', product: 'unknown' }),
      )
    })
  })

  // -------------------------------------------------------------------------
  // attachVisits()
  // -------------------------------------------------------------------------
  describe('attachVisits()', () => {
    const FORM_AT = new Date('2026-12-30T18:00:00.000Z')
    const form = {
      contactId: 'contact-001',
      convertedAt: FORM_AT,
      externalSessionId: 'browser-1',
      product: 'avala',
      reference: 'lead-1',
    }

    // The contact is read first: whether the person refused.
    const willing = [{ email: null, refusedAt: null }]

    it('moves the visits of the 90 days before the form to a row of their own', async () => {
      const attached = makeVisitorSession({ id: 'attached-1' })
      answerInOrder(
        willing,
        [], // not joined yet
        [makeVisitorSession({ id: 'browser-row' })],
        [attached], // the person's row
        [{ id: 'view-1' }, { id: 'view-2' }], // the visits moved
        [],
        [{ ...attached, pageViewCount: 2 }],
      )

      const result = await service.attachVisits(form)

      expect(result).toMatchObject({ id: 'attached-1', pageViewCount: 2 })
      expect(VISIT_JOIN_DAYS).toBe(90)
      expect(mockDb._qb.where).toHaveBeenCalledWith({
        _tag: 'and',
        args: [
          { _tag: 'eq', col: 'visitorPageViews.sessionId', val: 'browser-row' },
          {
            _tag: 'gte',
            col: 'visitorPageViews.viewedAt',
            val: new Date('2026-10-01T18:00:00.000Z'),
          },
          { _tag: 'lte', col: 'visitorPageViews.viewedAt', val: FORM_AT },
        ],
      })
      expect(mockDb._qb.set).toHaveBeenNthCalledWith(1, { sessionId: 'attached-1' })
      expect(mockDb.transaction).toHaveBeenCalledTimes(1)
    })

    it("does not write the browser's id beside the person", async () => {
      answerInOrder(willing, [], [], [makeVisitorSession()])
      await service.attachVisits(form)
      const row = mockDb._qb.values.mock.calls[0]?.[0] as Record<string, unknown>
      expect(row).toMatchObject({ contactId: 'contact-001', identified: true, product: 'avala' })
      expect(row.attachedAt).toBeInstanceOf(Date)
      expect(JSON.stringify(row)).not.toContain('browser-1')
    })

    it('joins nothing more when the same form is repeated', async () => {
      const earlier = makeVisitorSession({ id: 'attached-1' })
      answerInOrder(willing, [earlier])
      expect(await service.attachVisits(form)).toEqual(earlier)
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(mockDb.update).not.toHaveBeenCalled()
    })

    it('joins nothing for a person who refused', async () => {
      answerInOrder([{ email: null, refusedAt: FORM_AT }])
      expect(await service.attachVisits(form)).toBeNull()
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(mockDb.update).not.toHaveBeenCalled()
    })

    it('joins no earlier visit when the product is not known', async () => {
      const attached = makeVisitorSession({ id: 'attached-1' })
      answerInOrder(willing, [], [attached])
      expect(await service.attachVisits({ ...form, product: undefined })).toEqual(attached)
      expect(mockDb.update).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // identifySession()
  // -------------------------------------------------------------------------
  describe('identifySession()', () => {
    it("joins the browser's recent visits to the contact, not the browser", async () => {
      const attached = makeVisitorSession({ contactId: 'contact-001', id: 'attached-1' })
      answerInOrder([makeVisitorSession({ product: 'avala' })], [], [], [], [attached])
      expect(await service.identifySession('session-001', 'contact-001')).toEqual(attached)
      expect(mockDb.insert).toHaveBeenCalledTimes(1)
      expect(mockDb.update).not.toHaveBeenCalled()
    })

    it("leaves a row that is already somebody's as it is", async () => {
      answerInOrder([makeVisitorSession({ contactId: 'contact-009' })])
      expect(await service.identifySession('session-001', 'contact-001')).toBeNull()
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(mockDb.update).not.toHaveBeenCalled()
    })

    it('returns null when session not found', async () => {
      mockDb._qb._result = []
      const result = await service.identifySession('nonexistent', 'contact-001')
      expect(result).toBeNull()
    })
  })

  // -------------------------------------------------------------------------
  // recordPageView()
  // -------------------------------------------------------------------------
  describe('recordPageView()', () => {
    it('records a page view', async () => {
      const pv = makePageView()
      mockDb._qb._result = [pv]
      const result = await service.recordPageView({
        sessionId: 'session-001',
        url: 'https://example.com/page',
      })
      expect(result).toBeDefined()
      expect(mockDb.insert).toHaveBeenCalled()
    })

    it('stores the visits and their number together, with the row locked', async () => {
      answerInOrder([{ contactId: null }], [makePageView(), makePageView({ id: 'pv-002' })])
      const added = await service.recordPageViews('session-001', [
        { url: 'https://example.com/a' },
        { url: 'https://example.com/b' },
      ])
      expect(added).toHaveLength(2)
      expect(mockDb.transaction).toHaveBeenCalledTimes(1)
      expect(mockDb._qb.for).toHaveBeenCalledWith('update')
      expect(mockDb._qb.values).toHaveBeenCalledWith([
        { url: 'https://example.com/a', sessionId: 'session-001' },
        { url: 'https://example.com/b', sessionId: 'session-001' },
      ])
      expect(mockDb._qb.set).toHaveBeenCalledWith(
        expect.objectContaining({ pageViewCount: { _tag: 'sql' } }),
      )
    })

    it('refuses to add a visit to a row joined to a contact', async () => {
      mockDb._qb._result = [{ contactId: 'contact-001' }]
      await expect(
        service.recordPageView({ sessionId: 'session-001', url: 'https://example.com/later' }),
      ).rejects.toThrow('already joined to a contact')
      expect(mockDb.insert).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // getPageViews()
  // -------------------------------------------------------------------------
  describe('getPageViews()', () => {
    it('returns page views for a session', async () => {
      mockDb._qb._result = [makePageView(), makePageView({ id: 'pv-002', url: '/about' })]
      const result = await service.getPageViews('session-001')
      expect(result).toHaveLength(2)
      expect(mockDb._qb.where).toHaveBeenCalled()
    })

    it('returns empty when session has no page views', async () => {
      mockDb._qb._result = []
      const result = await service.getPageViews('session-empty')
      expect(result).toHaveLength(0)
    })
  })

  // -------------------------------------------------------------------------
  // getMetrics()
  // -------------------------------------------------------------------------
  describe('getMetrics()', () => {
    it('returns aggregate visitor metrics', async () => {
      const metrics = {
        anonymousSessions: 30,
        avgDuration: 120,
        identifiedSessions: 70,
        totalSessions: 100,
      }
      mockDb._qb._result = [metrics]
      const result = await service.getMetrics()
      expect(result).toEqual(metrics)
    })

    it('returns defaults when no sessions exist', async () => {
      mockDb._qb._result = [undefined]
      const result = await service.getMetrics()
      expect(result).toEqual({
        anonymousSessions: 0,
        avgDuration: 0,
        identifiedSessions: 0,
        totalSessions: 0,
      })
    })
  })
})
