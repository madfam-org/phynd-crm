import { LeadTransferRequests } from '@/components/leads/lead-transfer-requests'
import { LeadsNav } from '@/components/leads/leads-nav'
import { WaitingLeads } from '@/components/leads/waiting-leads'
import { staffLocale } from '@/lib/leads/transfer-copy'
import { getServerCaller } from '@/lib/trpc/server'
import { WAITING_LEAD_FILTERS, type WaitingLeadFilter } from '@phynd/services'
import { headers } from 'next/headers'

interface WaitingLeadsPageProps {
  searchParams: Promise<{ filter?: string | string[]; page?: string | string[]; tests?: string }>
}

function readFilter(value: unknown): WaitingLeadFilter {
  return WAITING_LEAD_FILTERS.find((filter) => filter === value) ?? 'all'
}

function readPage(value: unknown): number {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

export default async function WaitingLeadsPage({ searchParams }: WaitingLeadsPageProps) {
  const params = await searchParams
  const filter = readFilter(params.filter)
  const includeTest = params.tests === 'show'
  const caller = await getServerCaller()
  const data = await caller.leads.waiting({ filter, page: readPage(params.page), includeTest })
  // Transfer requests wait for an admin or a manager: they decide them here.
  const me = await caller.users.me()
  const transfers = me.leadOwner.decideTransfers ? await caller.leadTransfers.listPending() : null
  const locale = staffLocale((await headers()).get('accept-language'))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Leads</h1>
        <p className="text-muted-foreground">
          Open leads, longest wait first. The wait starts when a lead arrives and restarts when
          someone completes an activity or writes a note.
        </p>
      </div>
      <LeadsNav current="waiting" />
      {transfers && <LeadTransferRequests initial={transfers} locale={locale} />}
      <WaitingLeads data={data} filter={filter} includeTest={includeTest} now={new Date()} />
    </div>
  )
}
