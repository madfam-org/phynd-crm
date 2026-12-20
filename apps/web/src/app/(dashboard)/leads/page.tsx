import { LeadsDataTable } from '@/components/leads/leads-data-table'
import { LEADS_LIST_LIMIT } from '@/components/leads/leads-list-limit'
import { LeadsNav } from '@/components/leads/leads-nav'
import { getServerCaller } from '@/lib/trpc/server'

export default async function LeadsPage() {
  const caller = await getServerCaller()
  const leads = await caller.leads.list({ limit: LEADS_LIST_LIMIT })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Leads</h1>
        <p className="text-muted-foreground">Track and qualify leads</p>
      </div>
      <LeadsNav current="all" />
      <LeadsDataTable initialData={leads} />
    </div>
  )
}
