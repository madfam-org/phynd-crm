// The three rules of P12 (proposed, not ruled), as data. No points: a lead
// matches a rule or it does not. Evaluated when a lead is read, from what it
// already carries; nothing is stored, so turning the switch on or off, or
// changing a rule, needs no migration and no recomputation.
//
// OFF unless `PHYND_CRM_LEAD_TIERS_ENABLED` is exactly `true`.

export const LEAD_TIERS_SWITCH = 'PHYND_CRM_LEAD_TIERS_ENABLED'

export function areLeadTiersEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[LEAD_TIERS_SWITCH] === 'true'
}

export type LeadTier = 'A' | 'B'

/** What the rules look at. */
export interface LeadTierFacts {
  source: string | null
  /** What the form asked for (Avala): `sales-request`, `request-access`, `waitlist`. */
  intent: string | null
  interests: string[]
  email: string | null
}

export interface LeadTierRule {
  id: string
  /** Read by staff, in Settings › Scoring and as the reason next to a tier. */
  description: string
  /** `null`: the rule says the lead gets no tier. */
  tier: LeadTier | null
  when: {
    intents?: readonly string[]
    sources?: readonly string[]
    interests?: readonly string[]
    companyDomain?: true
  }
}

/** First match wins: the waitlist rule comes first, so nothing can rank a waitlist entry. */
export const LEAD_TIER_RULES: readonly LeadTierRule[] = [
  {
    id: 'waitlist',
    description: 'Waitlist entry: no tier, never a sales target',
    tier: null,
    when: { sources: ['ec_waitlist'], intents: ['waitlist'], interests: ['waitlist'] },
  },
  {
    id: 'sales-request-company-domain',
    description: 'Sales request from a company domain',
    tier: 'A',
    when: { intents: ['sales-request'], companyDomain: true },
  },
  {
    id: 'access-request-employer-need',
    description: 'Access request that names an employer need (DC-3 or compliance)',
    tier: 'B',
    when: { intents: ['request-access'], interests: ['dc3', 'compliance'] },
  },
]

/** Providers of personal addresses: writing from one says nothing about a company. */
const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'aol.com',
  'gmail.com',
  'gmx.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.com.mx',
  'hotmail.es',
  'icloud.com',
  'live.com',
  'live.com.mx',
  'mac.com',
  'mail.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'outlook.com.mx',
  'outlook.es',
  'pm.me',
  'prodigy.net.mx',
  'proton.me',
  'protonmail.com',
  'yahoo.com',
  'yahoo.com.mx',
  'yahoo.es',
  'yandex.com',
  'ymail.com',
  'zoho.com',
])

/** True for an address at a domain that is not a personal-mail provider. */
export function isCompanyAddress(email: string | null): boolean {
  const domain = email?.trim().toLowerCase().split('@')[1]
  return !!domain && domain.includes('.') && !FREE_MAIL_DOMAINS.has(domain)
}

/**
 * The waitlist rule matches on ANY of its signs; a ranking rule needs ALL of
 * its conditions.
 */
function matches(rule: LeadTierRule, facts: LeadTierFacts): boolean {
  const { when } = rule
  const checks: boolean[] = []
  if (when.intents) checks.push(when.intents.includes(facts.intent ?? ''))
  if (when.sources) checks.push(when.sources.includes(facts.source ?? ''))
  if (when.interests) {
    const asked = facts.interests.map((interest) => interest.trim().toLowerCase())
    checks.push(when.interests.some((interest) => asked.includes(interest)))
  }
  if (when.companyDomain) checks.push(isCompanyAddress(facts.email))
  return rule.tier === null ? checks.some(Boolean) : checks.every(Boolean)
}

/** The rule a lead falls under, or null when none says anything about it. */
export function matchLeadTierRule(facts: LeadTierFacts): LeadTierRule | null {
  return LEAD_TIER_RULES.find((rule) => matches(rule, facts)) ?? null
}
