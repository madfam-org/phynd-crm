import { AtRiskDealsCard } from '@/components/analytics/at-risk-deals-card'
import { ConversionFunnelChart } from '@/components/analytics/conversion-funnel-chart'
import { RevenueByStatusChart } from '@/components/analytics/revenue-by-status-chart'
import { Badge } from '@/components/ui/badge'
import { isDemoSession } from '@/lib/demo'
import { getServerCaller } from '@/lib/trpc/server'
import { cookies } from 'next/headers'

export default async function DashboardPage() {
  const caller = await getServerCaller()
  const demoSessionId = isDemoSession(await cookies())
  const [
    totals,
    conversions,
    revenueByStatus,
    activities,
    openDeals,
    quotesByStatus,
    ordersByStatus,
    demoDataDegraded,
  ] = await loadDashboardData(caller, !!demoSessionId)

  type ActivityRow = Awaited<ReturnType<typeof caller.activities.list>>['items'][number]

  // Counted in the database: a list returns one page, so its length is not a total.
  const openQuotes = countByStatus(
    quotesByStatus,
    (status) => status === 'draft' || status === 'sent',
  )
  const activeOrders = countByStatus(
    ordersByStatus,
    (status) => status !== 'fulfilled' && status !== 'cancelled',
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Dashboard</h1>
        <p className="text-muted-foreground">Welcome to Phynd CRM</p>
      </div>
      {demoDataDegraded ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Demo data is still warming up. The workspace is available, and cards will populate as
          seeded records become reachable.
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <DashboardCard
          title="Contacts"
          value={String(totals.contacts)}
          description="Total contacts"
        />
        <DashboardCard title="Leads" value={String(totals.leads)} description="Total leads" />
        <DashboardCard
          title="Opportunities"
          value={String(openDeals.count)}
          description="Open deals"
        />
        <DashboardCard
          title="Pipeline Value"
          value={`$${openDeals.rawValue.toLocaleString()}`}
          description={`Weighted: $${openDeals.weightedValue.toLocaleString()}`}
        />
        <DashboardCard
          title="Open Quotes"
          value={String(openQuotes)}
          description={`${countByStatus(quotesByStatus)} total quotes`}
        />
        <DashboardCard
          title="Active Orders"
          value={String(activeOrders)}
          description={`${countByStatus(ordersByStatus)} total orders`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">Conversion Funnel</h3>
          <ConversionFunnelChart data={conversions} />
        </div>
        <div className="rounded-lg border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">Revenue by Status</h3>
          <RevenueByStatusChart data={revenueByStatus} />
        </div>
      </div>

      <div className="rounded-lg border bg-card p-6">
        <h3 className="mb-4 text-lg font-semibold">At-Risk Deals</h3>
        <AtRiskDealsCard />
      </div>

      <div className="rounded-lg border bg-card p-6">
        <h3 className="mb-4 text-lg font-semibold">Recent Activities</h3>
        {activities.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recent activities.</p>
        ) : (
          <div className="space-y-3">
            {activities.items.map((activity: ActivityRow) => (
              <div
                key={activity.id}
                className="flex items-center justify-between rounded-lg border p-3"
              >
                <div className="flex items-center gap-3">
                  <Badge variant="outline">{activity.type}</Badge>
                  <span className="text-sm font-medium">{activity.title}</span>
                </div>
                <Badge variant={activity.status === 'completed' ? 'success' : 'secondary'}>
                  {activity.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

async function loadDashboardData(
  caller: Awaited<ReturnType<typeof getServerCaller>>,
  isDemo: boolean,
) {
  try {
    const result = await Promise.all([
      caller.analytics.recordTotals(),
      caller.analytics.conversionMetrics(),
      caller.analytics.revenueByStatus(),
      caller.activities.list({ limit: 5 }),
      caller.analytics.weightedPipelineValue(),
      caller.analytics.quoteFunnel(),
      caller.analytics.orderFunnel(),
    ])
    return [...result, false] as const
  } catch (error) {
    if (!isDemo) throw error
    console.error('Demo dashboard data failed to load', error)
    const emptyRevenueByStatus: Awaited<ReturnType<typeof caller.analytics.revenueByStatus>> = []
    return [
      { contacts: 0, leads: 0 },
      { visitorToLead: 0, leadToOpportunity: 0, opportunityToWon: 0 },
      emptyRevenueByStatus,
      { items: [] },
      { weightedValue: 0, rawValue: 0, count: 0 },
      [],
      [],
      true,
    ] as const
  }
}

function countByStatus(
  rows: readonly { status: string; count: number }[],
  include: (status: string) => boolean = () => true,
) {
  return rows.reduce((sum, row) => (include(row.status) ? sum + row.count : sum), 0)
}

function DashboardCard({
  title,
  value,
  description,
}: {
  title: string
  value: string
  description: string
}) {
  return (
    <div className="rounded-lg border bg-card p-6">
      <div className="text-sm font-medium text-muted-foreground">{title}</div>
      <div className="mt-2 text-2xl font-bold">{value}</div>
      <p className="text-xs text-muted-foreground">{description}</p>
    </div>
  )
}
