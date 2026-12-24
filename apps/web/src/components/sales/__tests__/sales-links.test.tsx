import * as Radix from '@radix-ui/react-select'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EditCampaignDialog } from '../../campaigns/edit-campaign-dialog'
import { CreateEngagementDialog } from '../../engagements/create-engagement-dialog'
import { EngagementInfoForm } from '../../engagements/engagement-info-form'
import { EditLeadDialog } from '../../leads/edit-lead-dialog'
import { EditOpportunityDialog } from '../../opportunities/edit-opportunity-dialog'
import { CreateOrderDialog } from '../../orders/create-order-dialog'
import { EditOrderDialog } from '../../orders/edit-order-dialog'
import { NO_LINK, editableLink, optionalLink } from '../optional-link'

// Render real Radix items inline to exercise validation in Node.
vi.mock('@/components/ui/dialog', async (original) => ({
  ...(await original<typeof import('@/components/ui/dialog')>()),
  DialogContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('@/components/ui/select', async (original) => ({
  ...(await original<typeof import('@/components/ui/select')>()),
  Select: (props: Radix.SelectProps) => <Radix.Root {...props} open />,
  SelectContent: Radix.Content,
}))
vi.mock('@/lib/trpc/client', () => {
  const list = { useQuery: () => ({ data: { items: [] } }) }
  const mutation = { useMutation: () => ({ isPending: false }) }
  const router = { list, listByContactId: list, create: mutation, update: mutation }
  // The lead owner picker is shown to an admin or a manager (lead-transfer.test.tsx
  // covers the other roles).
  const me = { useQuery: () => ({ data: { crmUserId: null, leadOwner: { assign: true } } }) }
  const directory = { useQuery: () => ({ data: [] }) }
  const routers = {
    users: { ...router, me, directory },
    contacts: router,
    quotes: router,
    offers: router,
    leads: router,
    orders: router,
    campaigns: router,
    opportunities: router,
    engagements: router,
  }
  return { trpc: { ...routers, useUtils: () => routers } }
})

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const dialog = { open: true, onOpenChange: () => {} }

describe('optional sales links', () => {
  it('only submits explicit, visible changes and keeps an absent or unchanged link', () => {
    const options = [{ id }, { id: other }]
    expect(optionalLink(NO_LINK)).toBe('')
    expect(optionalLink(other)).toBe(other)
    expect(editableLink(id, undefined, options)).toEqual({ value: id, update: undefined })
    expect(editableLink(id, id, options).update).toBeUndefined()
    expect(editableLink(id, optionalLink(NO_LINK), options).update).toBeUndefined()
    expect(editableLink(id, other, [])).toEqual({ value: '', update: undefined })
    expect(editableLink(id, other, options).update).toBe(other)
    expect(editableLink(null, other, options).update).toBe(other)
    expect(editableLink(null, undefined, options).update).toBeUndefined()
  })
  it('renders order and contact-scoped engagement creation with empty option lists', () => {
    const order = renderToStaticMarkup(<CreateOrderDialog />)
    expect(order.match(/>None</g)).toHaveLength(2)
    expect(order).toMatch(/<input[^>]*id="order-contact"[^>]*role="combobox"/)
    expect(renderToStaticMarkup(<CreateEngagementDialog contactId={id} />)).toContain('None')
  })
  it.each([null, other])(
    'renders edits even when the existing link %s is outside the page',
    (ownerId) => {
      const shared = { id, ownerId }
      const edits = [
        <EditLeadDialog key="lead" {...dialog} lead={{ ...shared, status: 'new', score: null }} />,
        <EngagementInfoForm
          key="engagement"
          engagement={{ ...shared, projectName: 'Project', description: null, status: 'active' }}
        />,
        <EditOrderDialog
          key="order"
          {...dialog}
          order={{
            ...shared,
            orderNumber: 'ABC',
            currency: 'CAD',
            totalAmount: null,
            status: 'pending',
            estimatedCompletion: null,
            actualCompletion: null,
          }}
        />,
      ]
      for (const edit of edits)
        expect(renderToStaticMarkup(edit)).toContain(ownerId ? 'Keep current owner' : 'Unassigned')
      const campaign = {
        id,
        name: 'Demo',
        description: null,
        channel: null,
        status: 'draft',
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        budget: null,
        spend: null,
        currency: null,
        startDate: null,
        endDate: null,
        offerId: ownerId,
      }
      expect(
        renderToStaticMarkup(<EditCampaignDialog {...dialog} campaign={campaign} />),
      ).toContain(ownerId ? 'Keep current offer' : 'None')
      const opportunity = {
        ...shared,
        name: 'Sample',
        value: null,
        probability: null,
        status: 'open',
      }
      expect(
        renderToStaticMarkup(<EditOpportunityDialog {...dialog} opportunity={opportunity} />),
      ).toContain(ownerId ? 'Assigned' : 'Unassigned')
    },
  )
})
