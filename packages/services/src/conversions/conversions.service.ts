import { campaigns, conversions, offers, visitorSessions } from '@phynd/db/schema'
import { eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '../context'
import { ValidationError } from '../errors'

export class ConversionsService {
  constructor(private readonly ctx: ServiceContext) {}

  async recordConversion(data: {
    type: string
    contactId?: string
    leadId?: string
    opportunityId?: string
    campaignId?: string
    visitorSessionId?: string
    value?: string
    metadata?: Record<string, unknown>
  }) {
    if (data.visitorSessionId && (data.contactId || data.leadId || data.opportunityId)) {
      await this.assertVisitsWereJoined(data.visitorSessionId)
    }

    const [conversion] = await this.ctx.db.insert(conversions).values(data).returning()
    // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
    const created = conversion!

    // Auto-redeem offer if conversion is linked to a campaign with an offer
    if (data.campaignId) {
      await this.autoRedeemOffer(data.campaignId)
    }

    return created
  }

  async getByEntity(entityType: 'contact' | 'lead' | 'opportunity', entityId: string) {
    const column =
      entityType === 'contact'
        ? conversions.contactId
        : entityType === 'lead'
          ? conversions.leadId
          : conversions.opportunityId
    return this.ctx.db
      .select()
      .from(conversions)
      .where(eq(column, entityId))
      .orderBy(conversions.convertedAt)
  }

  async getFunnelMetrics() {
    const [result] = await this.ctx.db
      .select({
        visitorToLead: sql<number>`count(*) filter (where ${conversions.type} = 'visitor_to_lead')::int`,
        leadToOpportunity: sql<number>`count(*) filter (where ${conversions.type} = 'lead_to_opportunity')::int`,
        opportunityToWon: sql<number>`count(*) filter (where ${conversions.type} = 'opportunity_to_won')::int`,
        offerRedemptions: sql<number>`count(*) filter (where ${conversions.type} = 'offer_redemption')::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)

    return (
      result ?? {
        visitorToLead: 0,
        leadToOpportunity: 0,
        opportunityToWon: 0,
        offerRedemptions: 0,
        totalValue: 0,
      }
    )
  }

  /**
   * A conversion that names a person may point only to visits joined to one
   * (`VisitorTrackingService.attachVisits`). Pointing to a browser's row would
   * tie to that person everything the browser did and will do.
   */
  private async assertVisitsWereJoined(visitorSessionId: string) {
    const [session] = await this.ctx.db
      .select({ attachedAt: visitorSessions.attachedAt })
      .from(visitorSessions)
      .where(eq(visitorSessions.id, visitorSessionId))
      .limit(1)
    if (!session?.attachedAt) {
      throw new ValidationError('The visitor session is not joined to a contact')
    }
  }

  private async autoRedeemOffer(campaignId: string) {
    try {
      const [campaign] = await this.ctx.db
        .select({ offerId: campaigns.offerId })
        .from(campaigns)
        .where(eq(campaigns.id, campaignId))

      if (!campaign?.offerId) return
      const offerId = campaign.offerId

      // Wrap capacity check + redemption in a transaction for consistency
      await this.ctx.db.transaction(async (tx) => {
        // Check offer is active and has remaining redemptions
        const [offer] = await tx.select().from(offers).where(eq(offers.id, offerId))

        if (!offer || offer.status !== 'active') return
        if (offer.maxRedemptions && offer.currentRedemptions >= offer.maxRedemptions) return

        // Increment redemption count
        await tx
          .update(offers)
          .set({ currentRedemptions: sql`${offers.currentRedemptions} + 1` })
          .where(eq(offers.id, offerId))

        // Record the redemption as a conversion event
        await tx.insert(conversions).values({
          type: 'offer_redemption',
          campaignId,
          metadata: { offerId, autoRedeemed: true },
        })
      })
    } catch {
      // Non-blocking: redemption failure should not break conversion recording
    }
  }
}
