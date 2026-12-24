import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ListLimitNote } from '../../ui/list-limit-note'
import { ContactPicker } from '../contact-picker'
import { matchesContactSearch } from '../matches-contact-search'

vi.mock('@/lib/trpc/client', () => ({
  trpc: { contacts: { list: { useQuery: () => ({ data: undefined }) } } },
}))

// Opening, searching and choosing run in e2e/contacts.test.ts.
describe('ContactPicker', () => {
  it('starts as a closed text box that takes the label of its field', () => {
    const markup = renderToStaticMarkup(
      <ContactPicker id="quote-contact" value={null} onChange={() => {}} />,
    )
    expect(markup).toContain('id="quote-contact"')
    expect(markup).toContain('role="combobox"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).not.toContain('role="listbox"')
  })

  it('shows the chosen contact and a way to change it', () => {
    const value = { id: 'c-1', name: 'Persona Ficticia' }
    const markup = renderToStaticMarkup(<ContactPicker value={value} onChange={() => {}} />)
    expect(markup).toContain('aria-label="Change: Persona Ficticia"')
    expect(markup).not.toContain('role="combobox"')
  })
})

describe('matchesContactSearch', () => {
  const contact = { name: 'Ana Ficticia', email: 'ana@example.com', company: null }
  it.each([
    ['ANA', true],
    ['example.com', true],
    ['', true],
    ['Bruno', false],
  ])('%s: %s', (text, expected) => {
    expect(matchesContactSearch(contact, text)).toBe(expected)
  })
})

describe('ListLimitNote', () => {
  it('speaks only when rows are missing', () => {
    const items = [1, 2, 3]
    expect(
      renderToStaticMarkup(<ListLimitNote page={{ items, hasMore: true }} noun="orders" />),
    ).toContain('This list shows 3 orders and there are more.')
    expect(
      renderToStaticMarkup(<ListLimitNote page={{ items, hasMore: false }} noun="orders" />),
    ).toBe('')
    expect(renderToStaticMarkup(<ListLimitNote page={undefined} noun="orders" />)).toBe('')
  })
})
