import type { Job } from 'bullmq'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAttach = vi.fn()

vi.mock('@phynd/config/constants', () => ({ DEFAULT_TENANT_ID: 'madfam' }))
vi.mock('@phynd/db', () => ({ getDb: () => ({}) }))
vi.mock('@phynd/logging', () => ({ createLogger: () => ({ info: vi.fn() }) }))
vi.mock('@phynd/services', () => ({
  VisitorTrackingService: vi.fn().mockImplementation(() => ({ attachVisits: mockAttach })),
}))
vi.mock('../lib/federation', () => ({ getCacheManager: () => ({}) }))

import { processSessionIdentify } from '../processors/session-identify'

const QUEUED_AT = Date.parse('2026-12-30T18:00:00.000Z')

const run = (data: Record<string, unknown>) =>
  processSessionIdentify({ id: 'job-1', timestamp: QUEUED_AT, data } as unknown as Job<
    Parameters<typeof processSessionIdentify>[0]['data']
  >)

describe('processSessionIdentify', () => {
  beforeEach(() => mockAttach.mockReset())

  it("joins through the limit, with the receiver's moment and reference", async () => {
    await run({
      externalSessionId: 'browser-1',
      product: 'tezca',
      contactId: 'contact-1',
      identifiedAt: '2026-12-30T17:59:00.000Z',
    })
    expect(mockAttach).toHaveBeenCalledWith(
      expect.objectContaining({
        product: 'tezca',
        convertedAt: new Date('2026-12-30T17:59:00.000Z'),
        reference: 'identify:browser-1:contact-1',
      }),
    )
  })

  it('measures a job queued before the limit existed from when it was queued', async () => {
    await run({ externalSessionId: 'browser-1', contactId: 'contact-1', startedAt: '2025-01-01' })
    expect(mockAttach).toHaveBeenCalledWith(
      expect.objectContaining({ product: undefined, convertedAt: new Date(QUEUED_AT) }),
    )
  })
})
