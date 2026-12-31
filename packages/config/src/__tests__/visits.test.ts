import { afterEach, describe, expect, it, vi } from 'vitest'
import { laterVisitsJoin, visitTermsMode } from '../visits'

afterEach(() => vi.unstubAllEnvs())

describe('laterVisitsJoin', () => {
  it('is off for every product until one is listed', () => {
    for (const value of [undefined, '', ' , ', 'true', 'all', '*']) {
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', value)
      expect(laterVisitsJoin('avala')).toBe(false)
    }
  })

  it('is on for the products listed and no other', () => {
    vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'tezca, Avala')
    expect(['avala', 'tezca', 'dhanam', 'unknown'].map(laterVisitsJoin)).toEqual([
      true,
      true,
      false,
      false,
    ])
  })
})

describe('visitTermsMode', () => {
  it('deletes only when told exactly that', () => {
    for (const value of [undefined, '', 'true', '1', 'on', 'DELETED', 'reports']) {
      vi.stubEnv('PHYND_CRM_VISIT_TERMS', value)
      expect(visitTermsMode()).toBe('off')
    }
    vi.stubEnv('PHYND_CRM_VISIT_TERMS', ' Report ')
    expect(visitTermsMode()).toBe('report')
    vi.stubEnv('PHYND_CRM_VISIT_TERMS', 'delete')
    expect(visitTermsMode()).toBe('delete')
  })
})
