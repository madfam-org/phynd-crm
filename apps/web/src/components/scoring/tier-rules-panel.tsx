import type { LeadTierRule } from '@phynd/services'

interface TierRulesPanelProps {
  enabled: boolean
  rules: readonly Pick<LeadTierRule, 'id' | 'description' | 'tier'>[]
}

/** The tier rules and whether this deployment applies them. Read only: they live in code. */
export function TierRulesPanel({ enabled, rules }: TierRulesPanelProps) {
  return (
    <section aria-labelledby="tier-rules" className="space-y-3">
      <div>
        <h2 id="tier-rules" className="text-lg font-semibold">
          Tier rules
        </h2>
        <p className="text-sm text-muted-foreground">
          {enabled
            ? 'On: leads show the tier of the first rule they match.'
            : 'Off: no lead shows a tier. The deployment setting PHYND_CRM_LEAD_TIERS_ENABLED turns them on.'}
        </p>
      </div>
      <ul className="divide-y rounded-md border text-sm">
        {rules.map((rule) => (
          <li key={rule.id} className="flex items-center justify-between gap-4 px-4 py-3">
            <span>{rule.description}</span>
            <span className="whitespace-nowrap font-medium">
              {rule.tier ? `Tier ${rule.tier}` : 'No tier'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
