import * as Radix from '@radix-ui/react-select'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LEAD_TRANSFER_COPY, staffLocale } from '../../../lib/leads/transfer-copy'
import { EditLeadDialog } from '../edit-lead-dialog'
import { LeadTransferRequests } from '../lead-transfer-requests'

// Invented people and ids.
const LEAD = '00000000-0000-4000-8000-000000000011'
const MANAGER = '00000000-0000-4000-8000-0000000000a1'
const REP = '00000000-0000-4000-8000-0000000000b1'
const DIRECTORY = [
  { id: MANAGER, name: 'Gerente Ficticio' },
  { id: REP, name: 'Vendedora Ficticia' },
]

const state = vi.hoisted(() => ({
  me: undefined as unknown,
  pending: null as unknown,
}))

vi.mock('@/components/ui/dialog', async (original) => ({
  ...(await original<typeof import('@/components/ui/dialog')>()),
  DialogContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('@/components/ui/select', async (original) => ({
  ...(await original<typeof import('@/components/ui/select')>()),
  Select: (props: Radix.SelectProps) => <Radix.Root {...props} open />,
  SelectContent: Radix.Content,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/trpc/client', () => {
  const mutation = { useMutation: () => ({ isPending: false, mutate: vi.fn() }) }
  const invalidate = { invalidate: vi.fn() }
  const routers = {
    users: {
      me: { useQuery: () => ({ data: state.me }) },
      directory: { useQuery: () => ({ data: DIRECTORY }) },
    },
    leads: { update: mutation },
    leadTransfers: {
      pendingForLead: { useQuery: () => ({ data: state.pending }) },
      listPending: { useQuery: () => ({ data: undefined }) },
      request: mutation,
      cancel: mutation,
      approve: mutation,
      decline: mutation,
    },
  }
  const utils = {
    leads: { list: invalidate },
    leadTransfers: { pendingForLead: invalidate, listPending: invalidate },
  }
  return { trpc: { ...routers, useUtils: () => utils } }
})

function meAs(role: 'admin' | 'manager' | 'sales_rep' | 'viewer', crmUserId = REP) {
  const decides = role === 'admin' || role === 'manager'
  return {
    crmUserId,
    roles: [role],
    leadOwner: { assign: decides, requestTransfer: role === 'sales_rep', decideTransfers: decides },
  }
}

function dialog(locale?: 'es' | 'en') {
  return renderToStaticMarkup(
    <EditLeadDialog
      lead={{ id: LEAD, status: 'new', score: null, ownerId: MANAGER }}
      open
      onOpenChange={() => {}}
      locale={locale}
    />,
  )
}

function pendingRequest(requestedBy = REP) {
  return {
    id: 'request-1',
    leadId: LEAD,
    leadLabel: 'Persona Ficticia',
    leadSource: 'avala',
    fromOwner: { id: MANAGER, name: 'Gerente Ficticio' },
    toOwner: { id: REP, name: 'Vendedora Ficticia' },
    requestedBy: { id: requestedBy, name: 'Vendedora Ficticia' },
    reason: 'Conozco a la empresa',
    status: 'pending' as const,
    createdAt: new Date('2026-12-20T18:00:00.000Z'),
    stale: false,
  }
}

afterEach(() => {
  state.me = undefined
  state.pending = null
})

describe('staffLocale', () => {
  it('follows the first language the browser lists that has copy, else Spanish', () => {
    expect(staffLocale('es-MX,es;q=0.9,en;q=0.8')).toBe('es')
    expect(staffLocale('en-US,en;q=0.9,es;q=0.5')).toBe('en')
    expect(staffLocale('fr-FR,en;q=0.8')).toBe('en')
    expect(staffLocale(['de-DE'])).toBe('es')
    expect(staffLocale(null)).toBe('es')
  })

  it('has every string in both languages', () => {
    expect(Object.keys(LEAD_TRANSFER_COPY.en).sort()).toEqual(
      Object.keys(LEAD_TRANSFER_COPY.es).sort(),
    )
  })
})

describe('edit lead dialog: the owner by role', () => {
  it.each(['manager', 'admin'] as const)('gives a %s the owner picker', (role) => {
    state.me = meAs(role, MANAGER)
    const html = dialog()
    expect(html).toContain('id="edit-lead-owner"')
    expect(html).toContain('Keep current owner')
    expect(html).toContain('Vendedora Ficticia')
    expect(html).not.toContain('Solicitar transferencia')
  })

  it('shows a sales_rep the owner and «Solicitar transferencia», never the picker', () => {
    state.me = meAs('sales_rep')
    const html = dialog()
    expect(html).not.toContain('id="edit-lead-owner"')
    expect(html).toContain('Responsable')
    expect(html).toContain('Gerente Ficticio')
    expect(html).toContain('Solicitar transferencia')
  })

  it('shows a viewer the owner and nothing to act on', () => {
    state.me = meAs('viewer')
    const html = dialog()
    expect(html).not.toContain('id="edit-lead-owner"')
    expect(html).toContain('Gerente Ficticio')
    expect(html).not.toContain('Solicitar transferencia')
  })

  it('shows no owner control before the server says who the caller is', () => {
    const html = dialog()
    expect(html).not.toContain('id="edit-lead-owner"')
    expect(html).not.toContain('Solicitar transferencia')
  })

  it('shows the pending request, and «Retirar solicitud» only to whoever asked', () => {
    state.me = meAs('sales_rep')
    state.pending = pendingRequest(REP)
    const mine = dialog()
    expect(mine).toContain('Transferencia solicitada')
    expect(mine).toContain('De Gerente Ficticio a Vendedora Ficticia')
    expect(mine).toContain('Conozco a la empresa')
    expect(mine).toContain('Retirar solicitud')
    expect(mine).not.toContain('Solicitar transferencia')

    state.pending = pendingRequest('someone-else')
    expect(dialog()).not.toContain('Retirar solicitud')
  })

  it('speaks English when the browser prefers it', () => {
    state.me = meAs('sales_rep')
    const html = dialog('en')
    expect(html).toContain('Request transfer')
    expect(html).toContain('Owner')
  })
})

describe('transfer requests on «Waiting longest»', () => {
  it('lists each pending request with what it asks and Approve and Decline', () => {
    const html = renderToStaticMarkup(
      <LeadTransferRequests initial={[pendingRequest()]} locale="es" />,
    )
    expect(html).toContain('Solicitudes de transferencia')
    expect(html).toContain(`href="/leads/${LEAD}"`)
    expect(html).toContain('De Gerente Ficticio a Vendedora Ficticia')
    expect(html).toContain('Solicitada por Vendedora Ficticia')
    expect(html).toContain('Aprobar')
    expect(html).toContain('Rechazar')
  })

  it('offers only Decline on a request the lead has moved past', () => {
    const html = renderToStaticMarkup(
      <LeadTransferRequests initial={[{ ...pendingRequest(), stale: true }]} locale="en" />,
    )
    expect(html).toContain('It can only be declined')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve<\/button>/)
  })

  it('renders nothing when no request is pending', () => {
    expect(renderToStaticMarkup(<LeadTransferRequests initial={[]} locale="es" />)).toBe('')
  })
})
