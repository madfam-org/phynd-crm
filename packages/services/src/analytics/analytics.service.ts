import {
  campaignBuyerSignals,
  campaigns,
  contacts,
  conversions,
  healthSnapshots,
  leads,
  opportunities,
  orders,
  pipelineStages,
  quotes,
  stageTransitions,
  visitorSessions,
} from '@phynd/db/schema'
import type { SQL } from 'drizzle-orm'
import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { ServiceContext } from '../context'

interface DateRange {
  from?: Date
  to?: Date
}

interface RequiredDateRange {
  from: Date
  to: Date
}

type Bucket = 'day' | 'month' | 'week'

export class AnalyticsService {
  constructor(private readonly ctx: ServiceContext) {}

  async getPipelineVelocity(pipelineId: string, dateRange?: DateRange) {
    const conditions: SQL[] = [eq(opportunities.pipelineId, pipelineId)]
    if (dateRange?.from) {
      conditions.push(gte(opportunities.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(opportunities.createdAt, dateRange.to))
    }

    const [result] = await this.ctx.db
      .select({
        avgDaysInPipeline: sql<number>`coalesce(avg(extract(epoch from (${opportunities.updatedAt} - ${opportunities.createdAt})) / 86400), 0)::numeric(10,1)`,
        totalOpportunities: sql<number>`count(*)::int`,
        wonCount: sql<number>`count(*) filter (where ${opportunities.status} = 'won')::int`,
        lostCount: sql<number>`count(*) filter (where ${opportunities.status} = 'lost')::int`,
      })
      .from(opportunities)
      .where(and(...conditions))

    return result ?? { avgDaysInPipeline: 0, totalOpportunities: 0, wonCount: 0, lostCount: 0 }
  }

  async getStageVelocity(pipelineId: string, dateRange?: DateRange) {
    const conditions: SQL[] = [eq(pipelineStages.pipelineId, pipelineId)]
    if (dateRange?.from) {
      conditions.push(gte(stageTransitions.transitionedAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(stageTransitions.transitionedAt, dateRange.to))
    }

    // Compute average time-in-stage by joining consecutive transitions
    // For each transition, duration = this transition time - previous transition time (or entity creation)
    const rows = await this.ctx.db
      .select({
        stageId: stageTransitions.toStageId,
        stageName: pipelineStages.name,
        avgDays: sql<number>`coalesce(avg(extract(epoch from (
          lead(${stageTransitions.transitionedAt}) over (
            partition by ${stageTransitions.entityType}, ${stageTransitions.entityId}
            order by ${stageTransitions.transitionedAt}
          ) - ${stageTransitions.transitionedAt}
        )) / 86400), 0)::numeric(10,1)`,
        transitionCount: sql<number>`count(*)::int`,
      })
      .from(stageTransitions)
      .innerJoin(pipelineStages, eq(stageTransitions.toStageId, pipelineStages.id))
      .where(and(...conditions))
      .groupBy(stageTransitions.toStageId, pipelineStages.name, pipelineStages.position)
      .orderBy(pipelineStages.position)

    return rows
  }

  async getWinRate(dateRange?: DateRange) {
    const conditions: SQL[] = []
    if (dateRange?.from) {
      conditions.push(gte(opportunities.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(opportunities.createdAt, dateRange.to))
    }

    const [result] = await this.ctx.db
      .select({
        total: sql<number>`count(*) filter (where ${opportunities.status} in ('won', 'lost'))::int`,
        won: sql<number>`count(*) filter (where ${opportunities.status} = 'won')::int`,
      })
      .from(opportunities)
      .where(conditions.length > 0 ? and(...conditions) : undefined)

    if (!result || result.total === 0) return { winRate: 0, total: 0, won: 0 }
    return {
      winRate: Number(((result.won / result.total) * 100).toFixed(1)),
      total: result.total,
      won: result.won,
    }
  }

  async getConversionMetrics(dateRange?: DateRange) {
    const conditions: SQL[] = []
    if (dateRange?.from) {
      conditions.push(gte(conversions.convertedAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(conversions.convertedAt, dateRange.to))
    }

    const [result] = await this.ctx.db
      .select({
        visitorToLead: sql<number>`count(*) filter (where ${conversions.type} = 'visitor_to_lead')::int`,
        leadToOpportunity: sql<number>`count(*) filter (where ${conversions.type} = 'lead_to_opportunity')::int`,
        opportunityToWon: sql<number>`count(*) filter (where ${conversions.type} = 'opportunity_to_won')::int`,
      })
      .from(conversions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)

    return result ?? { visitorToLead: 0, leadToOpportunity: 0, opportunityToWon: 0 }
  }

  async getVisitorAnalytics(dateRange?: DateRange) {
    const conditions: SQL[] = []
    if (dateRange?.from) {
      conditions.push(gte(visitorSessions.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(visitorSessions.createdAt, dateRange.to))
    }

    const [result] = await this.ctx.db
      .select({
        total: sql<number>`count(*)::int`,
        identified: sql<number>`count(*) filter (where ${visitorSessions.identified} = true)::int`,
        anonymous: sql<number>`count(*) filter (where ${visitorSessions.identified} = false)::int`,
        avgPageViews: sql<number>`coalesce(avg(${visitorSessions.pageViewCount}), 0)::numeric(10,1)`,
      })
      .from(visitorSessions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)

    return result ?? { total: 0, identified: 0, anonymous: 0, avgPageViews: 0 }
  }

  async getRevenueByStatus() {
    return this.ctx.db
      .select({
        status: opportunities.status,
        totalValue: sql<number>`coalesce(sum(${opportunities.value}::numeric), 0)::numeric`,
        count: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .groupBy(opportunities.status)
  }

  async getStageTransitions(entityType: string, limit = 50) {
    return this.ctx.db
      .select()
      .from(stageTransitions)
      .where(eq(stageTransitions.entityType, entityType))
      .orderBy(desc(stageTransitions.transitionedAt))
      .limit(limit)
  }

  async getHealthTrend(provider: string, limit = 50) {
    return this.ctx.db
      .select()
      .from(healthSnapshots)
      .where(eq(healthSnapshots.provider, provider))
      .orderBy(desc(healthSnapshots.checkedAt))
      .limit(limit)
  }

  async getCampaignPerformance(campaignId: string) {
    const [campaign] = await this.ctx.db
      .select()
      .from(campaigns)
      .where(eq(campaigns.id, campaignId))

    if (!campaign) return null

    const [metrics] = await this.ctx.db
      .select({
        conversionCount: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
        redemptionCount: sql<number>`count(*) filter (where ${conversions.type} = 'offer_redemption')::int`,
      })
      .from(conversions)
      .where(eq(conversions.campaignId, campaignId))

    const spend = Number(campaign.spend ?? 0)
    const revenue = Number(metrics?.totalValue ?? 0)
    const roi = spend > 0 ? Number((((revenue - spend) / spend) * 100).toFixed(1)) : 0

    return {
      campaignId,
      campaignName: campaign.name,
      status: campaign.status,
      budget: Number(campaign.budget ?? 0),
      spend,
      revenue,
      roi,
      conversions: metrics?.conversionCount ?? 0,
      redemptions: metrics?.redemptionCount ?? 0,
    }
  }

  async getAllCampaignPerformance() {
    const rows = await this.ctx.db
      .select({
        campaignId: campaigns.id,
        campaignName: campaigns.name,
        status: campaigns.status,
        budget: campaigns.budget,
        spend: campaigns.spend,
        conversionCount: sql<number>`count(${conversions.id})::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
        redemptionCount: sql<number>`count(*) filter (where ${conversions.type} = 'offer_redemption')::int`,
      })
      .from(campaigns)
      .leftJoin(conversions, eq(conversions.campaignId, campaigns.id))
      .groupBy(campaigns.id)

    return rows.map((row) => {
      const spend = Number(row.spend ?? 0)
      const revenue = Number(row.totalValue)
      const roi = spend > 0 ? Number((((revenue - spend) / spend) * 100).toFixed(1)) : 0
      return {
        campaignId: row.campaignId,
        campaignName: row.campaignName,
        status: row.status,
        budget: Number(row.budget ?? 0),
        spend,
        revenue,
        roi,
        conversions: row.conversionCount,
        redemptions: row.redemptionCount,
      }
    })
  }

  async getWeightedPipelineValue() {
    const [result] = await this.ctx.db
      .select({
        weightedValue: sql<number>`coalesce(sum(${opportunities.value}::numeric * coalesce(${opportunities.probability}, 50) / 100), 0)::numeric(12,2)`,
        rawValue: sql<number>`coalesce(sum(${opportunities.value}::numeric), 0)::numeric(12,2)`,
        count: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .where(and(eq(opportunities.status, 'open'), isNull(opportunities.deletedAt)))

    return {
      weightedValue: Number(result?.weightedValue ?? 0),
      rawValue: Number(result?.rawValue ?? 0),
      count: result?.count ?? 0,
    }
  }

  async getAtRiskDeals(staleThresholdDays = 14) {
    const openOpps = await this.ctx.db
      .select({
        id: opportunities.id,
        name: opportunities.name,
        value: opportunities.value,
        stageId: opportunities.stageId,
        pipelineId: opportunities.pipelineId,
      })
      .from(opportunities)
      .where(and(eq(opportunities.status, 'open'), isNull(opportunities.deletedAt)))

    if (openOpps.length === 0) return []

    const transitions = await this.ctx.db
      .select({
        entityId: stageTransitions.entityId,
        toStageId: stageTransitions.toStageId,
        transitionedAt: stageTransitions.transitionedAt,
      })
      .from(stageTransitions)
      .where(eq(stageTransitions.entityType, 'opportunity'))
      .orderBy(desc(stageTransitions.transitionedAt))

    const allStages = await this.ctx.db.select().from(pipelineStages)
    const stageMap = new Map(allStages.map((s) => [s.id, s.name]))

    const { latestTransitionByOpp, stageAvgDays } = this.computeTransitionMetrics(transitions)

    return this.identifyAtRiskDeals(
      openOpps,
      latestTransitionByOpp,
      stageAvgDays,
      stageMap,
      staleThresholdDays,
    )
  }

  private computeTransitionMetrics(
    transitions: { entityId: string; toStageId: string; transitionedAt: Date }[],
  ) {
    const latestTransitionByOpp = new Map<string, Date>()
    const transitionsByEntity = new Map<string, typeof transitions>()

    for (const t of transitions) {
      if (!latestTransitionByOpp.has(t.entityId)) {
        latestTransitionByOpp.set(t.entityId, t.transitionedAt)
      }
      const existing = transitionsByEntity.get(t.entityId) ?? []
      existing.push(t)
      transitionsByEntity.set(t.entityId, existing)
    }

    const stageAvgDays = this.computeStageAverages(transitionsByEntity)
    return { latestTransitionByOpp, stageAvgDays }
  }

  private computeStageAverages(
    transitionsByEntity: Map<string, { toStageId: string; transitionedAt: Date }[]>,
  ) {
    const stageDurations: Record<string, number[]> = {}

    for (const [, entityTransitions] of transitionsByEntity) {
      for (let i = 0; i < entityTransitions.length - 1; i++) {
        const current = entityTransitions[i]
        const next = entityTransitions[i + 1]
        if (!current || !next) continue
        const days =
          (current.transitionedAt.getTime() - next.transitionedAt.getTime()) / (1000 * 60 * 60 * 24)
        const stageId = current.toStageId
        if (!stageDurations[stageId]) stageDurations[stageId] = []
        stageDurations[stageId].push(days)
      }
    }

    const stageAvgDays = new Map<string, number>()
    for (const [stageId, durations] of Object.entries(stageDurations)) {
      stageAvgDays.set(stageId, durations.reduce((a, b) => a + b, 0) / durations.length)
    }
    return stageAvgDays
  }

  private identifyAtRiskDeals(
    openOpps: { id: string; name: string; value: string | null; stageId: string }[],
    latestTransitionByOpp: Map<string, Date>,
    stageAvgDays: Map<string, number>,
    stageMap: Map<string, string>,
    staleThresholdDays: number,
  ) {
    const now = new Date()
    const atRisk: {
      opportunityId: string
      name: string
      value: number
      stageName: string
      daysInStage: number
      averageDays: number
      riskLevel: 'warning' | 'critical'
    }[] = []

    for (const opp of openOpps) {
      const lastTransition = latestTransitionByOpp.get(opp.id)
      if (!lastTransition) continue

      const daysInStage = Math.floor(
        (now.getTime() - lastTransition.getTime()) / (1000 * 60 * 60 * 24),
      )
      const avgDays = stageAvgDays.get(opp.stageId) ?? staleThresholdDays
      const isStale = daysInStage > staleThresholdDays || daysInStage > avgDays * 1.5

      if (!isStale) continue

      atRisk.push({
        opportunityId: opp.id,
        name: opp.name,
        value: Number(opp.value ?? 0),
        stageName: stageMap.get(opp.stageId) ?? 'Unknown',
        daysInStage,
        averageDays: Math.round(avgDays),
        riskLevel:
          daysInStage > avgDays * 2 || daysInStage > staleThresholdDays * 2
            ? 'critical'
            : 'warning',
      })
    }

    return atRisk.sort((a, b) => b.daysInStage - a.daysInStage)
  }

  async getLeadTrend(dateRange: RequiredDateRange, bucket: Bucket) {
    return this.ctx.db
      .select({
        count: sql<number>`count(*)::int`,
        period: sql<string>`date_trunc(${sql.raw(`'${bucket}'`)}, ${leads.createdAt})::text`,
      })
      .from(leads)
      .where(and(gte(leads.createdAt, dateRange.from), lte(leads.createdAt, dateRange.to)))
      .groupBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${leads.createdAt})`)
      .orderBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${leads.createdAt})`)
  }

  async getOpportunityTrend(dateRange: RequiredDateRange, bucket: Bucket) {
    return this.ctx.db
      .select({
        count: sql<number>`count(*)::int`,
        period: sql<string>`date_trunc(${sql.raw(`'${bucket}'`)}, ${opportunities.createdAt})::text`,
        totalValue: sql<number>`coalesce(sum(${opportunities.value}::numeric), 0)::numeric`,
      })
      .from(opportunities)
      .where(
        and(
          gte(opportunities.createdAt, dateRange.from),
          lte(opportunities.createdAt, dateRange.to),
        ),
      )
      .groupBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${opportunities.createdAt})`)
      .orderBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${opportunities.createdAt})`)
  }

  async getConversionTrend(dateRange: RequiredDateRange, bucket: Bucket) {
    return this.ctx.db
      .select({
        leadToOpp: sql<number>`count(*) filter (where ${conversions.type} = 'lead_to_opportunity')::int`,
        oppToWon: sql<number>`count(*) filter (where ${conversions.type} = 'opportunity_to_won')::int`,
        period: sql<string>`date_trunc(${sql.raw(`'${bucket}'`)}, ${conversions.convertedAt})::text`,
        visitorToLead: sql<number>`count(*) filter (where ${conversions.type} = 'visitor_to_lead')::int`,
      })
      .from(conversions)
      .where(
        and(
          gte(conversions.convertedAt, dateRange.from),
          lte(conversions.convertedAt, dateRange.to),
        ),
      )
      .groupBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${conversions.convertedAt})`)
      .orderBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${conversions.convertedAt})`)
  }

  async getVisitorTrend(dateRange: RequiredDateRange, bucket: Bucket) {
    return this.ctx.db
      .select({
        identified: sql<number>`count(*) filter (where ${visitorSessions.identified} = true)::int`,
        period: sql<string>`date_trunc(${sql.raw(`'${bucket}'`)}, ${visitorSessions.createdAt})::text`,
        total: sql<number>`count(*)::int`,
      })
      .from(visitorSessions)
      .where(
        and(
          gte(visitorSessions.createdAt, dateRange.from),
          lte(visitorSessions.createdAt, dateRange.to),
        ),
      )
      .groupBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${visitorSessions.createdAt})`)
      .orderBy(sql`date_trunc(${sql.raw(`'${bucket}'`)}, ${visitorSessions.createdAt})`)
  }

  async getDashboardSummary(dateRange?: DateRange) {
    const leadConditions: SQL[] = []
    if (dateRange?.from) {
      leadConditions.push(gte(leads.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      leadConditions.push(lte(leads.createdAt, dateRange.to))
    }

    const [leadCount] = await this.ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .where(leadConditions.length > 0 ? and(...leadConditions) : undefined)

    const oppConditions: SQL[] = [eq(opportunities.status, 'open')]
    if (dateRange?.from) {
      oppConditions.push(gte(opportunities.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      oppConditions.push(lte(opportunities.createdAt, dateRange.to))
    }

    const [oppCount] = await this.ctx.db
      .select({
        count: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${opportunities.value}::numeric), 0)::numeric`,
      })
      .from(opportunities)
      .where(and(...oppConditions))

    const visitorConditions: SQL[] = [
      gte(visitorSessions.startedAt, sql`now() - interval '7 days'`),
    ]
    if (dateRange?.from) {
      visitorConditions.push(gte(visitorSessions.createdAt, dateRange.from))
    }
    if (dateRange?.to) {
      visitorConditions.push(lte(visitorSessions.createdAt, dateRange.to))
    }

    const [recentVisitors] = await this.ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(visitorSessions)
      .where(and(...visitorConditions))

    const [winRate, weighted] = await Promise.all([
      this.getWinRate(dateRange),
      this.getWeightedPipelineValue(),
    ])

    return {
      totalLeads: leadCount?.count ?? 0,
      openOpportunities: oppCount?.count ?? 0,
      pipelineValue: oppCount?.totalValue ?? 0,
      weightedPipelineValue: weighted.weightedValue,
      recentVisitors: recentVisitors?.count ?? 0,
      winRate: winRate.winRate,
    }
  }

  /** How many contacts and leads there are, whatever page size a list uses. */
  async getRecordTotals() {
    const [[contactTotal], [leadTotal]] = await Promise.all([
      this.ctx.db
        .select({ count: sql<number>`count(*)::int` })
        .from(contacts)
        .where(isNull(contacts.deletedAt)),
      this.ctx.db
        .select({ count: sql<number>`count(*)::int` })
        .from(leads)
        .where(isNull(leads.deletedAt)),
    ])

    return { contacts: contactTotal?.count ?? 0, leads: leadTotal?.count ?? 0 }
  }

  async getQuoteFunnel() {
    const rows = await this.ctx.db
      .select({
        count: sql<number>`count(*)::int`,
        status: quotes.status,
        totalValue: sql<number>`coalesce(sum(${quotes.totalAmount}::numeric), 0)::numeric`,
      })
      .from(quotes)
      .where(isNull(quotes.deletedAt))
      .groupBy(quotes.status)

    return rows
  }

  async getOrderFunnel() {
    const rows = await this.ctx.db
      .select({
        count: sql<number>`count(*)::int`,
        status: orders.status,
        totalValue: sql<number>`coalesce(sum(${orders.totalAmount}::numeric), 0)::numeric`,
      })
      .from(orders)
      .where(isNull(orders.deletedAt))
      .groupBy(orders.status)

    return rows
  }

  async getQuoteToOrderRate() {
    const [quoteResult] = await this.ctx.db
      .select({
        accepted: sql<number>`count(*) filter (where ${quotes.status} = 'accepted')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(quotes)
      .where(isNull(quotes.deletedAt))

    const [orderResult] = await this.ctx.db
      .select({
        total: sql<number>`count(*)::int`,
      })
      .from(orders)
      .where(isNull(orders.deletedAt))

    const acceptedQuotes = quoteResult?.accepted ?? 0
    const totalOrders = orderResult?.total ?? 0
    const rate = acceptedQuotes > 0 ? Number(((totalOrders / acceptedQuotes) * 100).toFixed(1)) : 0

    return {
      acceptedQuotes,
      rate,
      totalOrders,
      totalQuotes: quoteResult?.total ?? 0,
    }
  }

  /** Tulana SKU campaigns grouped by status (Phase 4.3). */
  async getSkuCampaignFunnel() {
    const rows = await this.ctx.db
      .select({
        skuKey: campaigns.skuKey,
        status: campaigns.status,
        count: sql<number>`count(*)::int`,
      })
      .from(campaigns)
      .where(isNotNull(campaigns.skuKey))
      .groupBy(campaigns.skuKey, campaigns.status)
      .orderBy(campaigns.skuKey)

    return rows.map((row) => ({
      skuKey: row.skuKey ?? 'unknown',
      status: row.status,
      count: row.count,
    }))
  }

  /** Buyer-signal outcomes grouped by SKU + event type (Phase 4.3). */
  async getSkuBuyerSignalFunnel() {
    const rows = await this.ctx.db
      .select({
        skuKey: campaignBuyerSignals.skuKey,
        eventType: campaignBuyerSignals.eventType,
        count: sql<number>`count(*)::int`,
      })
      .from(campaignBuyerSignals)
      .groupBy(campaignBuyerSignals.skuKey, campaignBuyerSignals.eventType)
      .orderBy(campaignBuyerSignals.skuKey)

    return rows.map((row) => ({
      skuKey: row.skuKey,
      eventType: row.eventType,
      count: row.count,
    }))
  }

  /** RouteCraft / ecosystem payment attribution (Phase 4.4). */
  async getPaymentAttributionSummary(dateRange?: DateRange) {
    const conditions = [eq(conversions.type, 'ecosystem_payment_succeeded')]
    if (dateRange?.from) {
      conditions.push(gte(conversions.convertedAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(conversions.convertedAt, dateRange.to))
    }
    const whereClause = and(...conditions)

    const [totals] = await this.ctx.db
      .select({
        totalPayments: sql<number>`count(*)::int`,
        linkedPayments: sql<number>`count(*) filter (where ${conversions.contactId} is not null)::int`,
        totalRevenue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)
      .where(whereClause)

    const byProvider = await this.ctx.db
      .select({
        provider: sql<string>`coalesce(${conversions.metadata}->>'provider', 'unknown')`,
        count: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)
      .where(whereClause)
      .groupBy(sql`coalesce(${conversions.metadata}->>'provider', 'unknown')`)
      .orderBy(sql`count(*) desc`)

    const byCampaign = await this.ctx.db
      .select({
        campaignKey: sql<string>`coalesce(${conversions.metadata}->'attribution'->>'campaign_id', 'unattributed')`,
        count: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)
      .where(whereClause)
      .groupBy(
        sql`coalesce(${conversions.metadata}->'attribution'->>'campaign_id', 'unattributed')`,
      )
      .orderBy(sql`count(*) desc`)
      .limit(12)

    const byReferral = await this.ctx.db
      .select({
        referralCode: sql<string>`coalesce(${conversions.metadata}->'attribution'->>'referral_code', 'none')`,
        count: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)
      .where(whereClause)
      .groupBy(sql`coalesce(${conversions.metadata}->'attribution'->>'referral_code', 'none')`)
      .orderBy(sql`count(*) desc`)
      .limit(12)

    const totalPayments = totals?.totalPayments ?? 0
    const linkedPayments = totals?.linkedPayments ?? 0

    return {
      totalPayments,
      linkedPayments,
      unlinkedPayments: totalPayments - linkedPayments,
      linkRate: totalPayments > 0 ? Number(((linkedPayments / totalPayments) * 100).toFixed(1)) : 0,
      totalRevenue: Number(totals?.totalRevenue ?? 0),
      byProvider: byProvider.map((row) => ({
        provider: row.provider,
        count: row.count,
        totalValue: Number(row.totalValue),
      })),
      byCampaign: byCampaign.map((row) => ({
        campaignKey: row.campaignKey,
        count: row.count,
        totalValue: Number(row.totalValue),
      })),
      byReferral: byReferral.map((row) => ({
        referralCode: row.referralCode,
        count: row.count,
        totalValue: Number(row.totalValue),
      })),
    }
  }

  /**
   * Signal-level attribution (RFC 0035 P4). Groups conversions by the Fortuna
   * master join key (`conversions.metadata->>'fortuna_signal_id'`, threaded from
   * the tezca CTA's utm_content) and joins the owned posting profile recorded on
   * the originating campaign (`campaigns.tulanaMetadata->'profile'`). Reads empty
   * until the fortuna signal → post → consent → conversion loop has produced
   * attributed conversions.
   */
  async getSignalAttribution(dateRange?: DateRange) {
    const conditions: SQL[] = [sql`${conversions.metadata}->>'fortuna_signal_id' is not null`]
    if (dateRange?.from) {
      conditions.push(gte(conversions.convertedAt, dateRange.from))
    }
    if (dateRange?.to) {
      conditions.push(lte(conversions.convertedAt, dateRange.to))
    }

    const rows = await this.ctx.db
      .select({
        fortunaSignalId: sql<string>`${conversions.metadata}->>'fortuna_signal_id'`,
        profileHandle: sql<string | null>`${campaigns.tulanaMetadata}->'profile'->>'handle'`,
        profilePlatform: sql<string | null>`${campaigns.tulanaMetadata}->'profile'->>'platform'`,
        count: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${conversions.value}::numeric), 0)::numeric`,
      })
      .from(conversions)
      .leftJoin(campaigns, eq(conversions.campaignId, campaigns.id))
      .where(and(...conditions))
      .groupBy(
        sql`${conversions.metadata}->>'fortuna_signal_id'`,
        sql`${campaigns.tulanaMetadata}->'profile'->>'handle'`,
        sql`${campaigns.tulanaMetadata}->'profile'->>'platform'`,
      )
      .orderBy(sql`count(*) desc`)

    return rows.map((row) => ({
      fortunaSignalId: row.fortunaSignalId,
      profileHandle: row.profileHandle,
      profilePlatform: row.profilePlatform,
      count: row.count,
      totalValue: Number(row.totalValue),
    }))
  }
}
