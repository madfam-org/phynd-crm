import { ConsentService, type ServiceContext } from '@phynd/services'
import { AVALA_SERVICE_ACTOR } from './avala-lead-context'

// The `consent` block of an `avala.lead.captured` payload: whether the person
// ticked the box that asks for Avala's news by email.
//
//   consent: { commercialContact: boolean, text: string | null, capturedAt: ISO date }
//
// Only a yes that comes with the words the person read counts. Avala's older
// forms sent `commercialContact: true` without asking anyone, and those events
// have no `text`. Anything else is the absence of a yes, never a withdrawal:
// it records nothing and leaves an earlier consent as it was.
//
// The words name AVALA only, so the yes is for Avala's campaigns only: it never
// opens another product's, and never changes the person's general answer.
//
// A yes is recorded through ConsentService only. It never touches the
// suppression list or `leads.unsubscribed`, which the campaign send gate checks
// on their own, so a person who unsubscribed stays blocked.

/** `consent_records.source` for a box ticked on an Avala form. */
export const AVALA_NEWS_CONSENT_SOURCE = 'avala_form'

/** `consent_records.product` of that yes: the prefix of Avala's SKU keys (`avala__…`). */
export const AVALA_NEWS_CONSENT_PRODUCT = 'avala'

export interface AvalaNewsConsent {
  /** The words next to the box, exactly as Avala sent them. */
  text: string
  /** When the person ticked it. */
  capturedAt: Date
}

function readObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function readDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The person's yes, or null when the payload holds none. `occurredAt` (the
 * event's own time) stands in for a missing `capturedAt`; with neither there is
 * no date to keep, and an undated yes could reopen a later withdrawal.
 */
export function readAvalaNewsConsent(
  payload: Record<string, unknown>,
  occurredAt?: string,
): AvalaNewsConsent | null {
  const { commercialContact, text, capturedAt } = readObject(payload.consent)
  if (commercialContact !== true || typeof text !== 'string' || !text.trim()) return null
  const date = readDate(capturedAt) ?? readDate(occurredAt)
  return date ? { text, capturedAt: date } : null
}

/**
 * Records the yes of an `avala.lead.captured` event as an email consent granted
 * for Avala alone. Returns whether the event held one. A retry of an event whose consent is
 * already on record writes nothing, and a yes older than a recorded withdrawal
 * leaves the withdrawal in place (`ConsentService.capture`).
 */
export async function recordAvalaNewsConsent(
  ctx: ServiceContext,
  input: {
    payload: Record<string, unknown>
    email: string
    contactId: string
    eventId: string
    occurredAt?: string
  },
): Promise<boolean> {
  const consent = readAvalaNewsConsent(input.payload, input.occurredAt)
  if (!consent) return false

  const service = new ConsentService(ctx)
  const current = await service.getConsent(input.email, 'email', AVALA_NEWS_CONSENT_PRODUCT)
  if (current?.status === 'granted' && current.metadata?.event_id === input.eventId) return true

  const lead = readObject(input.payload.lead)
  const attribution = readObject(input.payload.attribution)
  await service.capture({
    identifier: input.email,
    channel: 'email',
    product: AVALA_NEWS_CONSENT_PRODUCT,
    action: 'grant',
    source: AVALA_NEWS_CONSENT_SOURCE,
    evidence: consent.text,
    contactId: input.contactId,
    actor: AVALA_SERVICE_ACTOR,
    occurredAt: consent.capturedAt,
    metadata: {
      captured_at: consent.capturedAt.toISOString(),
      source_page: attribution.sourcePage,
      form: lead.source,
      avala_lead_id: lead.id,
      event_id: input.eventId,
    },
  })
  return true
}
