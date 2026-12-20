import { Badge } from '@/components/ui/badge'

/** A lead's tier with the rule behind it; a waitlist entry says it is not a sale. */
export function LeadTierLabel({ tier, reason }: { tier: 'A' | 'B' | null; reason: string }) {
  if (tier === null) {
    return (
      <span className="text-muted-foreground" title={reason}>
        Waitlist, not a sale
      </span>
    )
  }
  return (
    <Badge variant={tier === 'A' ? 'default' : 'secondary'} title={reason}>
      Tier {tier}
    </Badge>
  )
}
