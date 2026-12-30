import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getConsent: vi.fn(), capture: vi.fn() }))
vi.mock('@phynd/services', () => ({
  ConsentService: class {
    getConsent = mocks.getConsent
    capture = mocks.capture
  },
}))

import type { ServiceContext } from '@phynd/services'
import { readAvalaNewsConsent, recordAvalaNewsConsent } from '../avala-news-consent'

const WORDS = 'Quiero recibir novedades de AVALA por correo. Puedo darme de baja cuando quiera.'
const CAPTURED_AT = '2026-12-30T18:00:00.000Z'
const OCCURRED_AT = '2026-12-30T18:00:05.000Z'

const yes = { commercialContact: true, text: WORDS, capturedAt: CAPTURED_AT }

const NOT_A_YES: Array<[string, unknown]> = [
  ['a yes without text, as the old forms sent it', { commercialContact: true }],
  ['a yes with null text', { ...yes, text: null }],
  ['a yes with blank text', { ...yes, text: '  \n ' }],
  ['a yes whose text is not a string', { ...yes, text: { es: WORDS } }],
  ['a no', { ...yes, commercialContact: false, text: null }],
  ['a no that still carries the words', { ...yes, commercialContact: false }],
  ['an answer that is not a boolean', { ...yes, commercialContact: 'true' }],
  ['no consent block', undefined],
  ['a consent block of another shape', [yes]],
]

describe('readAvalaNewsConsent', () => {
  it('keeps the exact words and the date the box was ticked', () => {
    const text = `${WORDS} `
    expect(readAvalaNewsConsent({ consent: { ...yes, text } }, OCCURRED_AT)).toEqual({
      text,
      capturedAt: new Date(CAPTURED_AT),
    })
  })

  it.each(NOT_A_YES)('reads nothing from %s', (_case, consent) => {
    expect(readAvalaNewsConsent({ consent }, OCCURRED_AT)).toBeNull()
  })

  it("falls back to the event's own time, and reads nothing when no date is valid", () => {
    for (const capturedAt of [undefined, null, 'ayer']) {
      const payload = { consent: { ...yes, capturedAt } }
      expect(readAvalaNewsConsent(payload, OCCURRED_AT)?.capturedAt).toEqual(new Date(OCCURRED_AT))
      expect(readAvalaNewsConsent(payload, 'ayer')).toBeNull()
      expect(readAvalaNewsConsent(payload)).toBeNull()
    }
  })
})

describe('recordAvalaNewsConsent', () => {
  const ctx = {} as ServiceContext
  const input = {
    payload: {
      lead: { id: 'avala-lead-1', source: 'marketing_contact' },
      attribution: { sourcePage: '/contacto' },
      consent: yes,
    },
    email: 'persona@example.test',
    contactId: 'contact-1',
    eventId: 'event-1',
    occurredAt: OCCURRED_AT,
  }

  beforeEach(() => {
    mocks.getConsent.mockReset().mockResolvedValue(null)
    mocks.capture.mockReset().mockResolvedValue({})
  })

  it('grants email consent for Avala alone, with the words, the date and where the box was', async () => {
    expect(await recordAvalaNewsConsent(ctx, input)).toBe(true)
    expect(mocks.capture).toHaveBeenCalledTimes(1)
    expect(mocks.capture).toHaveBeenCalledWith({
      identifier: 'persona@example.test',
      channel: 'email',
      only: { product: 'avala', reference: 'avala-lead-1' },
      action: 'grant',
      source: 'avala_form',
      evidence: WORDS,
      contactId: 'contact-1',
      actor: 'service:avala',
      occurredAt: new Date(CAPTURED_AT),
      metadata: {
        captured_at: CAPTURED_AT,
        source_page: '/contacto',
        form: 'marketing_contact',
        event_id: 'event-1',
      },
    })
  })

  it.each(NOT_A_YES)('touches no consent on %s', async (_case, consent) => {
    const payload = { ...input.payload, consent }
    expect(await recordAvalaNewsConsent(ctx, { ...input, payload })).toBe(false)
    expect(mocks.getConsent).not.toHaveBeenCalled()
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('writes nothing again when the event is retried after its consent was stored', async () => {
    // Looks at the yes that came with this lead, not at any other answer.
    mocks.getConsent.mockResolvedValue({ status: 'granted', metadata: { event_id: 'event-1' } })
    expect(await recordAvalaNewsConsent(ctx, input)).toBe(true)
    expect(mocks.getConsent).toHaveBeenCalledWith('persona@example.test', 'email', {
      product: 'avala',
      reference: 'avala-lead-1',
    })
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('ties the yes to its event when the lead has no id', async () => {
    await recordAvalaNewsConsent(ctx, { ...input, payload: { consent: yes } })
    expect(mocks.capture).toHaveBeenCalledWith(
      expect.objectContaining({ only: { product: 'avala', reference: 'event-1' } }),
    )
  })

  it('records a yes given on another form after an earlier one', async () => {
    mocks.getConsent.mockResolvedValue({ status: 'granted', metadata: { event_id: 'event-0' } })
    await recordAvalaNewsConsent(ctx, input)
    expect(mocks.capture).toHaveBeenCalledTimes(1)
  })

  it('leaves the order of a yes and a withdrawal to ConsentService', async () => {
    mocks.getConsent.mockResolvedValue({ status: 'revoked', metadata: { event_id: 'event-1' } })
    await recordAvalaNewsConsent(ctx, input)
    expect(mocks.capture).toHaveBeenCalledWith(
      expect.objectContaining({ occurredAt: new Date(CAPTURED_AT) }),
    )
  })

  it('lets a failed write surface, so the event is retried', async () => {
    mocks.capture.mockRejectedValue(new Error('db down'))
    await expect(recordAvalaNewsConsent(ctx, input)).rejects.toThrow('db down')
  })
})
