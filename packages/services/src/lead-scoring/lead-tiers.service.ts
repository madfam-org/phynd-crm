import { contacts, conversions, leads } from '@phynd/db/schema'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../context'
import { type LeadTier, areLeadTiersEnabled, matchLeadTierRule } from './tier-rules'

export interface LeadTierResult {
  leadId: string
  tier: LeadTier | null
  /** Why: the description of the rule that matched. */
  reason: string
}

function readMetadata(value: unknown): { intent: string | null; interests: string[] } {
  const metadata = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    intent: typeof metadata.intent === 'string' ? metadata.intent : null,
    interests: Array.isArray(metadata.interests)
      ? metadata.interests.filter((item): item is string => typeof item === 'string')
      : [],
  }
}

/** Tiers by rule (`tier-rules.ts`), computed on read. Empty while the switch is off. */
export class LeadTiersService {
  constructor(private readonly ctx: ServiceContext) {}

  /** One result per lead a rule says something about; the others are left out. */
  async forLeads(leadIds: string[]): Promise<LeadTierResult[]> {
    if (!areLeadTiersEnabled() || leadIds.length === 0) return []
    const rows = await this.ctx.db
      .select({
        id: leads.id,
        source: leads.source,
        email: contacts.email,
        // Intent and interests are kept on the lead's own capture conversion.
        metadata: conversions.metadata,
      })
      .from(leads)
      .leftJoin(contacts, eq(contacts.id, leads.contactId))
      .leftJoin(
        conversions,
        and(eq(conversions.leadId, leads.id), eq(conversions.type, 'visitor_to_lead')),
      )
      .where(and(inArray(leads.id, leadIds), isNull(leads.deletedAt)))

    return rows.flatMap((row) => {
      const rule = matchLeadTierRule({
        source: row.source,
        email: row.email,
        ...readMetadata(row.metadata),
      })
      return rule ? [{ leadId: row.id, tier: rule.tier, reason: rule.description }] : []
    })
  }
}
