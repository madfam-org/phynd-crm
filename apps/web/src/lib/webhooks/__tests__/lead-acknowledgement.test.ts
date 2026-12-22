import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ send: vi.fn(), check: vi.fn(), getConsent: vi.fn() }))
vi.mock('@phynd/services', () => ({
  ConsentService: class {
    getConsent = mocks.getConsent
  },
  EmailService: class {
    send = mocks.send
  },
  SuppressionService: class {
    check = mocks.check
  },
}))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import type { ServiceContext } from '@phynd/services'
import { leadAcknowledgementEmail } from '@phynd/services/email/templates/lead-acknowledgement'
import { readAvalaLeadContext } from '../avala-lead-context'
import {
  LEAD_ACK_SWITCH,
  acknowledgeLead,
  avalaLeadAskedForContact,
  isLeadAckEnabled,
} from '../lead-acknowledgement'

/** `campaign_email_events` with its unique dedup key, in memory. */
function fakeContext() {
  const rows = new Map<string, Record<string, unknown>>()
  const db = {
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (rows.has(String(row.dedupKey))) return []
            rows.set(String(row.dedupKey), row)
            return [{ id: String(row.dedupKey) }]
          },
        }),
      }),
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
    delete: () => ({ where: async () => rows.clear() }),
  }
  return { ctx: { db } as unknown as ServiceContext, rows }
}

const LEAD = {
  product: 'Avala',
  contactId: 'contact-1',
  leadId: 'lead-1',
  email: 'ana@empresa-ficticia.mx',
  now: new Date('2026-12-21T18:00:00.000Z'),
}

function avala(lead: Record<string, unknown>, attribution: Record<string, unknown> = {}) {
  return avalaLeadAskedForContact(readAvalaLeadContext({ lead, attribution }))
}

describe('avalaLeadAskedForContact', () => {
  it('is true for a sales or an access request', () => {
    expect(avala({ source: 'marketing_contact' }, { intent: 'sales-request' })).toBe(true)
    expect(avala({ source: 'producto-comply' }, { intent: 'request-access' })).toBe(true)
  })

  it('is false for every form a waitlist entry can take, and for an unknown intent', () => {
    expect(avala({ source: 'ec_waitlist' }, { intent: 'request-access' })).toBe(false)
    expect(avala({ interests: ['waitlist'] }, { intent: 'sales-request' })).toBe(false)
    expect(avala({ source: 'explorer' }, { intent: 'waitlist' })).toBe(false)
    expect(avala({ source: 'explorer' })).toBe(false)
  })
})

describe('acknowledgeLead', () => {
  beforeEach(() => {
    mocks.send.mockReset().mockResolvedValue({ id: 'msg-1' })
    mocks.check.mockReset().mockResolvedValue({ suppressed: false, entries: [] })
    mocks.getConsent.mockReset().mockResolvedValue(null)
    vi.stubEnv(LEAD_ACK_SWITCH, 'true')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('sends nothing unless the switch is exactly true', async () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE']) {
      expect(isLeadAckEnabled({ [LEAD_ACK_SWITCH]: value })).toBe(false)
    }
    vi.stubEnv(LEAD_ACK_SWITCH, 'false')
    await acknowledgeLead(fakeContext().ctx, LEAD)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('sends one email from the address a person answers', async () => {
    await acknowledgeLead(fakeContext().ctx, LEAD)
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send.mock.calls[0]?.[0]).toMatchObject({
      to: 'ana@empresa-ficticia.mx',
      from: 'MADFAM <hola@madfam.io>',
      subject: 'Recibimos su solicitud en Avala',
    })
  })

  it('sends one per contact and day, however many forms arrive', async () => {
    const { ctx } = fakeContext()
    await Promise.all([
      acknowledgeLead(ctx, LEAD),
      acknowledgeLead(ctx, { ...LEAD, leadId: 'lead-2' }),
    ])
    expect(mocks.send).toHaveBeenCalledTimes(1)
    await acknowledgeLead(ctx, { ...LEAD, now: new Date('2026-12-22T18:00:00.000Z') })
    expect(mocks.send).toHaveBeenCalledTimes(2)
  })

  it('sends nothing to a suppressed address, a test lead, or when suppression cannot be read', async () => {
    mocks.check.mockResolvedValueOnce({ suppressed: true, entries: [] })
    await acknowledgeLead(fakeContext().ctx, LEAD)
    await acknowledgeLead(fakeContext().ctx, { ...LEAD, email: 'e2e-1@empresa-ficticia.mx' })
    await acknowledgeLead(fakeContext().ctx, { ...LEAD, source: 'provisioning_smoke' })
    mocks.check.mockRejectedValueOnce(new Error('database down'))
    await acknowledgeLead(fakeContext().ctx, LEAD)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('sends nothing to a person who revoked email consent, or when consent cannot be read', async () => {
    mocks.getConsent.mockResolvedValueOnce({ status: 'revoked' })
    await acknowledgeLead(fakeContext().ctx, LEAD)
    mocks.getConsent.mockRejectedValueOnce(new Error('database down'))
    await acknowledgeLead(fakeContext().ctx, LEAD)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.getConsent).toHaveBeenCalledWith(LEAD.email, 'email')

    // Consent that is pending or granted changes nothing: this is an answer, not marketing.
    mocks.getConsent.mockResolvedValueOnce({ status: 'pending_double_opt_in' })
    await acknowledgeLead(fakeContext().ctx, LEAD)
    expect(mocks.send).toHaveBeenCalledTimes(1)
  })

  it('sends one per address and day when the person has two contacts', async () => {
    const { ctx, rows } = fakeContext()
    await acknowledgeLead(ctx, LEAD)
    await acknowledgeLead(ctx, {
      ...LEAD,
      contactId: 'contact-2',
      leadId: 'lead-2',
      email: 'Ana@Empresa-Ficticia.mx',
    })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect([...rows.keys()].join()).not.toContain('empresa-ficticia')
  })

  it('never throws, and a failed send can be tried again', async () => {
    const { ctx, rows } = fakeContext()
    mocks.send.mockRejectedValueOnce(new Error('provider down'))
    await acknowledgeLead(ctx, LEAD)
    expect(rows.size).toBe(0)
    await acknowledgeLead(ctx, LEAD)
    expect(rows.size).toBe(1)
  })
})

describe('leadAcknowledgementEmail', () => {
  it('sells nothing, promises no deadline and names the company and its privacy notice', () => {
    const { html, subject } = leadAcknowledgementEmail({ product: 'Nauta' })
    expect(subject).toBe('Recibimos su solicitud en Nauta')
    expect(html).toContain('Innovaciones MADFAM S.A.S. de C.V.')
    expect(html).toContain('https://www.madfam.io/privacy')
    expect(html).not.toMatch(/hora|día hábil|descuento|precio/i)
  })
})
