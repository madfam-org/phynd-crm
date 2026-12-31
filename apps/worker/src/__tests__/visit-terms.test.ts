import { afterEach, describe, expect, it, vi } from 'vitest'

const report = vi.fn().mockResolvedValue({ namelessVisits: 3 })
const apply = vi.fn().mockResolvedValue({ namelessVisits: 3 })
const forgetBrowsers = vi.fn().mockResolvedValue(2)

vi.mock('@phynd/db', () => ({ getDb: () => ({}) }))
vi.mock('@phynd/logging', () => ({ createLogger: () => ({ info: vi.fn() }) }))
vi.mock('@phynd/services', () => ({
  createServiceContext: () => ({}),
  VisitTermsService: vi.fn().mockImplementation(() => ({ report, apply, forgetBrowsers })),
}))

import { processVisitTerms } from '../processors/visit-terms'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('processVisitTerms', () => {
  // The mode is read on every run. Browsers are forgotten whatever it says.
  it.each([
    ['', 0, 0],
    ['report', 1, 0],
    ['delete', 0, 1],
  ])('with the setting «%s»', async (mode, reports, deletions) => {
    vi.stubEnv('PHYND_CRM_VISIT_TERMS', mode)
    await processVisitTerms()
    expect(forgetBrowsers).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledTimes(reports)
    expect(apply).toHaveBeenCalledTimes(deletions)
  })
})
