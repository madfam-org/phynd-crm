import type { WaitingLead, WaitingLeadsPage } from '@phynd/services'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { formatLeadDate, formatWait } from '../lead-dates'
import { WaitingLeads } from '../waiting-leads'

const NOW = new Date('2026-12-10T18:00:00.000Z')

const LEAD: WaitingLead = {
  id: '0f1e2d3c-0000-4000-8000-000000000001',
  contactName: 'Persona Ficticia',
  company: 'Empresa Ficticia',
  source: 'marketing_contact',
  status: 'new',
  waitlist: false,
  createdAt: new Date('2026-11-01T18:00:00.000Z'),
  ownerId: null,
  ownerName: null,
  lastActivityAt: null,
  waitingSince: new Date('2026-11-01T18:00:00.000Z'),
  openTask: {
    id: 'task-1',
    title: 'Primer contacto: Persona Ficticia',
    dueAt: new Date('2026-11-03T15:00:00.000Z'),
    overdue: true,
  },
}

function page(overrides: Partial<WaitingLeadsPage> = {}): WaitingLeadsPage {
  return {
    items: [LEAD],
    counts: { total: 12, unassigned: 7, untouched: 5, overdue: 2 },
    page: 1,
    pageCount: 1,
    ...overrides,
  }
}

function render(
  data: WaitingLeadsPage,
  props: { filter?: 'all' | 'overdue'; tests?: boolean } = {},
) {
  return renderToStaticMarkup(
    <WaitingLeads
      data={data}
      filter={props.filter ?? 'all'}
      includeTest={props.tests ?? false}
      now={NOW}
    />,
  )
}

describe('WaitingLeads', () => {
  it('shows the wait, source, created date, missing owner and overdue task', () => {
    const html = render(page())
    for (const text of [
      '39 days',
      'no activity yet',
      'marketing_contact',
      '1 Nov 2026',
      'No owner',
      'Due 3 Nov 2026',
      'Overdue',
    ]) {
      expect(html).toContain(text)
    }
    expect(html).toContain(`href="/leads/${LEAD.id}"`)
  })

  it('links each count to the leads it counts', () => {
    const html = render(page())
    expect(html).toMatch(/href="\/leads\/waiting\?filter=unassigned"[^>]*>No owner<span[^>]*>7</)
    expect(html).toMatch(/filter=untouched"[^>]*>No activity yet<span[^>]*>5</)
    expect(html).toMatch(/filter=overdue"[^>]*>Overdue task<span[^>]*>2</)
  })

  it('keeps the filter and the test switch when paging', () => {
    const html = render(page({ page: 2, pageCount: 3 }), { filter: 'overdue', tests: true })
    expect(html).toContain('Page 2 of 3')
    expect(html).toContain('filter=overdue&amp;tests=show&amp;page=3')
    expect(html).toContain('Hide test entries')
  })

  it('says an empty view is good news, and what it means', () => {
    expect(render(page({ items: [] }), { filter: 'overdue' })).toContain(
      'No open lead has an overdue task.',
    )
  })

  it('marks a waitlist entry as not a sale and a lead without a task', () => {
    const html = render(page({ items: [{ ...LEAD, waitlist: true, openTask: null }] }))
    expect(html).toContain('Waitlist, not a sale')
    expect(html).toContain('No open task')
  })
})

describe('lead dates', () => {
  it('reads a date in Mexico City, not in UTC', () => {
    // 1 December 23:30 in Mexico City is already 2 December in UTC.
    expect(formatLeadDate('2026-12-02T05:30:00.000Z')).toBe('1 Dec 2026')
  })

  it('gives a wait in its largest whole unit', () => {
    const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
    expect(formatWait(ago(0.5), NOW)).toBe('under 1 hour')
    expect(formatWait(ago(1), NOW)).toBe('1 hour')
    expect(formatWait(ago(23.9), NOW)).toBe('23 hours')
    expect(formatWait(ago(24), NOW)).toBe('1 day')
    expect(formatWait(ago(24 * 34), NOW)).toBe('34 days')
  })
})
