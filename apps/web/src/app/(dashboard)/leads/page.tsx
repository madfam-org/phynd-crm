import { LeadsDataTable } from '@/components/leads/leads-data-table'
import { LEADS_LIST_LIMIT } from '@/components/leads/leads-list-limit'
import { LeadsNav } from '@/components/leads/leads-nav'
import { staffLocale } from '@/lib/leads/transfer-copy'
import { getServerCaller } from '@/lib/trpc/server'
import { headers } from 'next/headers'

export default async function LeadsPage() {
  const caller = await getServerCaller()
  const leads = await caller.leads.list({ limit: LEADS_LIST_LIMIT })
  const locale = staffLocale((await headers()).get('accept-language'))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Leads</h1>
        <p className="text-muted-foreground">Track and qualify leads</p>
      </div>
      <LeadsNav current="all" />
      <LeadsDataTable initialData={leads} locale={locale} />
    </div>
  )
}
