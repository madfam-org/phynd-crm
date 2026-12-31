import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockUpsert = vi.fn()
const mockAttach = vi.fn()
const mockRecordVisit = vi.fn()
const mockQueueAdd = vi.fn()

vi.mock('@/lib/federation/clients', () => ({ getCacheManager: () => ({}) }))
vi.mock('@phynd/config/connections', () => ({ resolveRedisUrl: () => 'redis://localhost:6379' }))
vi.mock('@phynd/db', () => ({ getDb: () => ({}) }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('@phynd/services', () => ({
  createServiceContext: () => ({}),
  VisitorTrackingService: vi.fn().mockImplementation(() => ({
    upsertFromWebhook: mockUpsert,
    recordVisit: mockRecordVisit,
    attachVisits: mockAttach,
  })),
}))
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({ add: mockQueueAdd, close: vi.fn() })),
}))

import { handleJanuaTelemetryEvent } from '../janua-telemetry-handler'

beforeEach(() => {
  vi.clearAllMocks()
  mockUpsert.mockResolvedValue({ id: 'new-browser-row' })
  mockAttach.mockResolvedValue({ id: 'attached-row' })
})

describe('handleJanuaTelemetryEvent', () => {
  it('stores page views under the product the sender says, with no name', async () => {
    const pageViews = [{ url: 'https://a.test/' }]
    for (const product of ['Tezca', undefined]) {
      await handleJanuaTelemetryEvent(
        { externalSessionId: 'browser-1', product, pageViews },
        'visitor.page_viewed',
        'madfam',
      )
    }
    expect(mockRecordVisit.mock.calls.map(([visit]) => visit.product)).toEqual(['tezca', undefined])
    for (const [visit, pages] of mockRecordVisit.mock.calls) {
      expect(visit).toMatchObject({ externalSessionId: 'browser-1' })
      expect(visit).not.toHaveProperty('contactId')
      expect(pages).toEqual([expect.objectContaining({ url: 'https://a.test/' })])
    }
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
