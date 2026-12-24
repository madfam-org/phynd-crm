import * as Radix from '@radix-ui/react-select'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CreateQuoteDialog } from '../create-quote-dialog'
import { EditQuoteDialog } from '../edit-quote-dialog'
import { NO_LINK, optionalQuoteLink } from '../optional-quote-link'

// Inline both portal layers so the real Radix item validation runs in Node.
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
  return {
    trpc: {
      contacts: { list },
      opportunities: { list },
      users: { list },
      quotes: { create: mutation, update: mutation },
      useUtils: () => ({ quotes: {} }),
    },
  }
})

describe('quote dialogs with empty option lists', () => {
  it('preserves a chosen UUID and clears the control without storing the sentinel', () => {
    const id = '00000000-0000-4000-8000-000000000001'
    expect(optionalQuoteLink(id)).toBe(id)
    expect(optionalQuoteLink(NO_LINK)).toBe('')
  })

  it('renders the optional opportunity choice and the contact search on create', () => {
    const markup = renderToStaticMarkup(<CreateQuoteDialog />)
    expect(markup.match(/>None</g)).toHaveLength(1)
    expect(markup).toMatch(/<input[^>]*id="quote-contact"[^>]*role="combobox"/)
  })

  it('renders the unassigned owner choice on edit', () => {
    const quote = {
      id: 'fixture',
      quoteNumber: 'EXAMPLE',
      totalAmount: null,
      currency: 'MXN',
      status: 'draft',
      validUntil: null,
      ownerId: null,
    }
    expect(
      renderToStaticMarkup(<EditQuoteDialog quote={quote} open onOpenChange={() => {}} />),
    ).toContain('Unassigned')
    const assigned = { ...quote, ownerId: '00000000-0000-4000-8000-000000000001' }
    const markup = renderToStaticMarkup(
      <EditQuoteDialog quote={assigned} open onOpenChange={() => {}} />,
    )
    expect(markup).toContain('Keep current owner')
    expect(markup).not.toContain(assigned.ownerId)
  })
})
