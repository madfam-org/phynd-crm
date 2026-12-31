import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetBrowserSession = vi.fn()
const mockUpsert = vi.fn()
const mockAttach = vi.fn()
const mockInsertValues = vi.fn()
const mockQueueAdd = vi.fn()

vi.mock('@/lib/federation/clients', () => ({ getCacheManager: () => ({}) }))
vi.mock('@phynd/config/connections', () => ({ resolveRedisUrl: () => 'redis://localhost:6379' }))
vi.mock('@phynd/db', () => ({ getDb: () => ({ insert: () => ({ values: mockInsertValues }) }) }))
vi.mock('@phynd/db/schema', () => ({ visitorPageViews: {} }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('@phynd/services', () => ({
  createServiceContext: () => ({}),
  VisitorTrackingService: vi.fn().mockImplementation(() => ({
    getBrowserSession: mockGetBrowserSession,
    upsertFromWebhook: mockUpsert,
    attachVisits: mockAttach,
  })),
}))
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({ add: mockQueueAdd, close: vi.fn() })),
}))

import { handleJanuaTelemetryEvent } from '../janua-telemetry-handler'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetBrowserSession.mockResolvedValue({ id: 'browser-row' })
  mockUpsert.mockResolvedValue({ id: 'new-browser-row' })
  mockAttach.mockResolvedValue({ id: 'attached-row' })
})

describe('handleJanuaTelemetryEvent', () => {
  it("puts later page views on the browser's own row of that product", async () => {
    await handleJanuaTelemetryEvent(
      { externalSessionId: 'browser-1', product: 'Tezca', pageViews: [{ url: 'https://a.test/' }] },
      'visitor.page_viewed',
      'madfam',
    )
    expect(mockGetBrowserSession).toHaveBeenCalledWith('browser-1', 'tezca')
    expect(mockUpsert).not.toHaveBeenCalled()
    expect(mockInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({ sessionId: 'browser-row', url: 'https://a.test/' }),
    ])
  })

  it('opens a nameless row for a browser seen for the first time', async () => {
    mockGetBrowserSession.mockResolvedValue(null)
    await handleJanuaTelemetryEvent(
      { externalSessionId: 'browser-1', pageViews: [{ url: 'https://a.test/' }] },
      'visitor.page_viewed',
      'madfam',
    )
    expect(mockUpsert.mock.calls[0]?.[0]).toMatchObject({ pageViewCount: 1, product: undefined })
    expect(mockUpsert.mock.calls[0]?.[0]).not.toHaveProperty('contactId')
    expect(mockInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({ sessionId: 'new-browser-row' }),
    ])
  })

  it('joins visits only through the limit, and hands the worker the same moment', async () => {
    await handleJanuaTelemetryEvent(
      { externalSessionId: 'browser-1', contactId: 'contact-1', product: 'tezca' },
      'visitor.identified',
      'madfam',
    )
    expect(mockUpsert).not.toHaveBeenCalled()
    const joined = mockAttach.mock.calls[0]?.[0] as { convertedAt: Date }
    expect(joined).toMatchObject({
      externalSessionId: 'browser-1',
      product: 'tezca',
      contactId: 'contact-1',
      reference: 'identify:browser-1:contact-1',
    })
    expect(mockQueueAdd.mock.calls[0]?.[1]).toMatchObject({
      product: 'tezca',
      identifiedAt: joined.convertedAt.toISOString(),
    })
  })
})
