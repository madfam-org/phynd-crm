import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeadTiersService } from '../lead-scoring/lead-tiers.service'
import {
  LEAD_TIERS_SWITCH,
  type LeadTierFacts,
  areLeadTiersEnabled,
  isCompanyAddress,
  matchLeadTierRule,
} from '../lead-scoring/tier-rules'
import { createTestContext } from './helpers'

const COMPANY = 'ana@empresa-ficticia.mx'

function match(facts: Partial<LeadTierFacts>) {
  return matchLeadTierRule({ source: 'x', intent: null, interests: [], email: COMPANY, ...facts })
}

describe('tier rules', () => {
  it('A: a sales request from a company domain', () => {
    expect(match({ intent: 'sales-request' })?.tier).toBe('A')
    expect(match({ intent: 'sales-request', email: 'ana@gmail.com' })).toBeNull()
    expect(match({ intent: 'sales-request', email: null })).toBeNull()
  })

  it('B: an access request that names an employer need, from any address', () => {
    expect(match({ intent: 'request-access', interests: ['dc3'] })?.tier).toBe('B')
    expect(
      match({ intent: 'request-access', interests: [' Compliance '], email: 'ana@gmail.com' })
        ?.tier,
    ).toBe('B')
    expect(match({ intent: 'request-access', interests: ['certification'] })).toBeNull()
    expect(match({ interests: ['dc3'] })).toBeNull()
  })

  it('a waitlist entry never gets a tier, whatever else it carries', () => {
    for (const facts of [
      { source: 'ec_waitlist', intent: 'sales-request' },
      { intent: 'waitlist', interests: ['dc3'] },
      { intent: 'sales-request', interests: ['waitlist'] },
    ]) {
      expect(match(facts)).toMatchObject({ id: 'waitlist', tier: null })
    }
  })

  it('tells a company address from a personal one', () => {
    expect(isCompanyAddress('Ana@Empresa-Ficticia.MX')).toBe(true)
    expect(isCompanyAddress('ana@Hotmail.com')).toBe(false)
    expect(isCompanyAddress('sin-arroba')).toBe(false)
    expect(isCompanyAddress(null)).toBe(false)
  })
})

describe('LeadTiersService', () => {
  afterEach(() => vi.unstubAllEnvs())

  const rows = [
    {
      id: 'lead-1',
      source: 'marketing_contact',
      email: COMPANY,
      metadata: { intent: 'sales-request', interests: ['demo', 7] },
    },
    { id: 'lead-2', source: 'kalya', email: COMPANY, metadata: null },
  ]

  it('is off unless the switch is exactly true, and then reads nothing', async () => {
    for (const value of [undefined, '', '1', 'TRUE', 'false']) {
      expect(areLeadTiersEnabled({ [LEAD_TIERS_SWITCH]: value })).toBe(false)
    }
    vi.stubEnv(LEAD_TIERS_SWITCH, '')
    const ctx = createTestContext(rows)
    expect(await new LeadTiersService(ctx).forLeads(['lead-1'])).toEqual([])
    expect(ctx.mockDb.select).not.toHaveBeenCalled()
  })

  it('returns the tier and its reason, and nothing for a lead no rule mentions', async () => {
    vi.stubEnv(LEAD_TIERS_SWITCH, 'true')
    const result = await new LeadTiersService(createTestContext(rows)).forLeads([
      'lead-1',
      'lead-2',
    ])
    expect(result).toEqual([
      { leadId: 'lead-1', tier: 'A', reason: 'Sales request from a company domain' },
    ])
  })
})
