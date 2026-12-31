import type { OrganizationDetail, OrganizationsPage } from '@phynd/services'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { formatDay, formatDuration } from '../format'
import { OrganizationLink } from '../organization-link'
import { OrganizationProfile } from '../organization-profile'
import { OrganizationsList } from '../organizations-list'

const KEY = '0123456789abcdef0123456789abcdef'

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

function list(overrides: Partial<OrganizationsPage> = {}, query = '') {
  const data: OrganizationsPage = {
    items: [
      {
        id: KEY,
        name: 'Empresa Ficticia',
        people: 3,
        customers: 1,
        requests: 4,
        lastActivityAt: new Date('2026-11-05T18:00:00Z'),
      },
    ],
    total: 1,
    page: 1,
    pageCount: 1,
    ...overrides,
  }
  return renderToStaticMarkup(<OrganizationsList data={data} query={query} />)
}

const DETAIL: OrganizationDetail = {
  id: KEY,
  name: 'Empresa Ficticia',
  otherNames: [],
  people: [
    {
      id: 'ana',
      name: 'Ana Ficticia',
      email: 'ana@ficticia.example.mx',
      ownerName: 'Ventas',
      lifecycleStage: 'customer',
      health: 'ok',
      requests: 60,
      days: 2,
      seconds: 4320,
      lastVisitAt: new Date('2026-11-12T20:00:00Z'),
      visitsRefused: false,
    },
    {
      id: 'beto',
      name: 'Beto Ficticio',
      email: null,
      ownerName: null,
      lifecycleStage: 'lead',
      health: null,
      requests: 0,
      days: 0,
      seconds: null,
      lastVisitAt: null,
      visitsRefused: true,
    },
  ],
  requests: [
    {
      id: 'lead-1',
      contactId: 'ana',
      contactName: 'Ana Ficticia',
      source: 'web',
      status: 'new',
      createdAt: new Date('2026-11-01T18:00:00Z'),
    },
  ],
  plans: [
    {
      id: 'plan-1',
      contactId: 'ana',
      contactName: 'Ana Ficticia',
      change: 'cancelled',
      planId: 'taller-pro',
      at: new Date('2026-11-13T18:00:00Z'),
    },
  ],
  visits: {
    days: 2,
    pages: 5,
    timedPages: 3,
    seconds: 4320,
    recent: [
      {
        day: '2026-11-12',
        contactId: 'ana',
        contactName: 'Ana Ficticia',
        product: 'avala',
        pages: 5,
        seconds: 4320,
      },
    ],
  },
}

describe('OrganizationsList', () => {
  it('links each organization to its page', () => {
    const html = list()
    expect(html).toContain(`href="/organizations/${KEY}"`)
    expect(text(html)).toContain('Empresa Ficticia 3 1 4 5 Nov 2026')
    expect(html).not.toContain('aria-label="Pages"')
  })

  it('keeps the search when it turns the page', () => {
    const html = list({ page: 2, pageCount: 3, total: 120 }, 'taller & co')
    expect(html).toContain('href="/organizations?q=taller+%26+co"')
    expect(html).toContain('href="/organizations?q=taller+%26+co&amp;page=3"')
    expect(text(html)).toContain('Page 2 of 3')
  })

  it('says why it is empty', () => {
    expect(text(list({ items: [], total: 0 }))).toContain('as soon as a contact has a company')
    expect(text(list({ items: [], total: 0 }, 'zeta'))).toContain('No organization matches “zeta”.')
  })
})

describe('OrganizationProfile', () => {
  const html = renderToStaticMarkup(<OrganizationProfile organization={DETAIL} />)

  it('shows its people, requests, plans, days and time', () => {
    const shown = text(html)
    expect(shown).toContain('People 2 1 customer')
    expect(shown).toContain('1 h 12 min measured on 3 of 5 pages')
    expect(shown).toContain('Ana Ficticia ana@ficticia.example.mx Cliente Pagos al corriente 60 2')
    expect(shown).toContain('13 Nov 2026 Ana Ficticia taller-pro Cancelled')
    expect(shown).toContain('12 Nov 2026 Ana Ficticia avala 5 1 h 12 min')
    expect(html).toContain('href="/clients/ana"')
    expect(html).toContain('href="/leads/lead-1"')
  })

  it('says when a table does not show everything', () => {
    expect(text(html)).toContain('The newest 1 of 60')
  })

  it('says who refused instead of showing zero days', () => {
    expect(text(html)).toContain('Beto Ficticio Prospecto 0 Asked us not to link their visits')
  })

  it('says what is missing when nothing happened yet', () => {
    const quiet = text(
      renderToStaticMarkup(
        <OrganizationProfile
          organization={{
            ...DETAIL,
            people: DETAIL.people.slice(1),
            requests: [],
            plans: [],
            visits: { days: 0, pages: 0, timedPages: 0, seconds: null, recent: [] },
          }}
        />,
      ),
    )
    expect(quiet).toContain('has asked for anything yet')
    expect(quiet).toContain('has started a plan yet')
    expect(quiet).toContain('No visits are linked to these people.')
    expect(quiet).toContain('— no visits yet')
  })
})

describe('OrganizationLink', () => {
  it('is plain text when the company names no organization', () => {
    expect(renderToStaticMarkup(<OrganizationLink company="N/A" companyKey={null} />)).toBe('N/A')
  })
})

describe('formats', () => {
  it.each([
    [null, '—'],
    [0, 'under 1 min'],
    [59, 'under 1 min'],
    [60, '1 min'],
    [3599, '59 min'],
    [3600, '1 h'],
    [90061, '25 h 1 min'],
  ])('%s seconds reads %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })

  it('keeps the calendar day', () => {
    expect(formatDay('2026-01-01')).toBe('1 Jan 2026')
  })
})
