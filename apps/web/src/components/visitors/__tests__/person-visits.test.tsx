import type { PersonVisit, PersonVisits } from '@phynd/services'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PersonVisitsCard, pageLabel } from '../person-visits'

const VISIT: PersonVisit = {
  id: 'visit',
  product: 'avala',
  deviceType: 'computer',
  browser: 'Chrome',
  os: 'macOS',
  language: 'es-MX',
  ipCity: null,
  ipCountry: 'MX',
  referrer: 'https://www.example.com',
  utmSource: 'boletin',
  utmMedium: 'email',
  utmCampaign: 'enero',
  pageCount: 2,
  seconds: 252,
  pages: [
    {
      id: 'later',
      url: 'https://avala.studio/precios',
      title: 'page_view',
      seconds: 240,
      viewedAt: new Date('2027-01-01T03:30:00Z'),
    },
    {
      id: 'first',
      url: 'https://avala.studio/',
      title: 'page_view',
      seconds: 12,
      viewedAt: new Date('2026-12-31T20:40:00Z'),
    },
  ],
}

function card(visits: PersonVisit[], data: Partial<PersonVisits> = {}) {
  const html = renderToStaticMarkup(<PersonVisitsCard data={{ refused: false, visits, ...data }} />)
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
}

describe('PersonVisitsCard', () => {
  it('says what the person opened, for how long, when in Mexico City, and how they came', () => {
    const text = card([VISIT])
    expect(text).toContain('2 pages, 4 min')
    expect(text).toContain('31 Dec 2026, 21:30 /precios 4 min')
    expect(text).toContain('31 Dec 2026, 14:40 / 12 s')
    expect(text).toContain('Device Computer, Chrome, macOS')
    expect(text).toContain('Country Mexico')
    expect(text).toContain('Language Mexican Spanish')
    expect(text).toContain('Came from example.com')
    expect(text).toContain('Campaign boletin / email / enero')
  })

  it('leaves out what is not known, and does not invent a time', () => {
    const text = card([
      {
        ...VISIT,
        deviceType: null,
        browser: null,
        os: null,
        language: null,
        ipCountry: null,
        referrer: null,
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        pageCount: 1,
        seconds: null,
        pages: VISIT.pages.slice(0, 1).map((page) => ({ ...page, seconds: null })),
      },
    ])
    expect(text).not.toMatch(/Device|Country|Language|Came from|Campaign|null| 0 s/)
    expect(text).toContain('1 page When')
    expect(text).toContain('/precios —')
  })

  it('shows a code it cannot name as it came', () => {
    expect(card([{ ...VISIT, ipCountry: 'Mexico', language: '??' }])).toMatch(
      /Country Mexico Language \?\?/,
    )
  })

  it('says when there are more pages than it shows', () => {
    expect(card([{ ...VISIT, pageCount: 130 }])).toContain('the newest 2 shown')
  })

  it('tells no visits from a refusal', () => {
    expect(card([])).toContain('No visits are linked to this person.')
    expect(card([], { refused: true })).toContain('asked us not to link their visits')
  })
})

describe('pageLabel', () => {
  it('is the page, or what was searched on it', () => {
    expect(pageLabel('https://avala.studio/explorar/est%C3%A1ndares', null)).toBe(
      '/explorar/estándares',
    )
    expect(pageLabel('https://avala.studio/explorar?searchType=ALL&q=soldadura', null)).toBe(
      'Searched «soldadura»',
    )
    expect(pageLabel('https://avala.studio/%E0%A4%A', null)).toBe('/%E0%A4%A')
  })

  it('is the title when the address is not of a page', () => {
    expect(pageLabel('forj://asset/7/3d_load', '3D Asset: 3d_load')).toBe('3D Asset: 3d_load')
    expect(pageLabel('unknown', null)).toBe('unknown')
  })
})
