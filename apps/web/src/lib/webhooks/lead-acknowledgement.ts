import { createHash } from 'node:crypto'
import { campaignEmailEvents } from '@phynd/db/schema'
import { createLogger } from '@phynd/logging'
import {
  ConsentService,
  EmailService,
  type ServiceContext,
  SuppressionService,
} from '@phynd/services'
import { leadAcknowledgementEmail } from '@phynd/services/email/templates/lead-acknowledgement'
import { isTestLead } from '@phynd/services/leads/test-lead'
import { eq } from 'drizzle-orm'
import { type AvalaLeadContext, isAvalaWaitlistLead } from './avala-lead-context'

// The acknowledgement a person gets after sending a form that asks to be
// contacted. OFF unless `PHYND_CRM_LEAD_ACK_ENABLED` is exactly `true`: the
// text and the switch are the owner's to rule.
//
// Feeds that never call this: Kalya (its booking flow confirms the meeting),
// the madfam.io forms (the site already sends «Recibimos tu mensaje»), Cotiza
// (a quote request is answered with the quote), Tezca and ceq (their drip
// welcomes the person) and Fortuna (no consent to write at all).

const logger = createLogger('web:lead-acknowledgement')

export const LEAD_ACK_SWITCH = 'PHYND_CRM_LEAD_ACK_ENABLED'

/** Lead acknowledgements are conversation, not system mail (ruling R101): replies reach a person. */
const CONVERSATION_SENDER = 'MADFAM <hola@madfam.io>'

/** What a person asks for on Avala when they expect an answer from us. */
const AVALA_CONTACT_INTENTS = ['sales-request', 'request-access']

export function isLeadAckEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[LEAD_ACK_SWITCH] === 'true'
}

/**
 * Whether an Avala lead asked to be contacted. A waitlist entry did not: it
 * asked to hear when a standard is available. An unknown intent is a no.
 */
export function avalaLeadAskedForContact(context: AvalaLeadContext): boolean {
  if (isAvalaWaitlistLead(context) || context.intent === 'waitlist') return false
  return AVALA_CONTACT_INTENTS.includes(context.intent ?? '')
}

/** The calendar day in Mexico City, the window in which a person gets one. */
function staffDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(now)
}

/**
 * One acknowledgement per address and day. Keyed by the address, not the
 * contact, so one person gets one whatever contact the lead is stored under
 * and however the address is cased. Hashed, so the key itself holds no address.
 */
function acknowledgementKey(email: string, now: Date): string {
  const address = createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
  return `lead-ack:${address}:${staffDay(now)}`
}

/**
 * Sends the acknowledgement, at most one per address and day however many
 * forms the person sends or times the sender retries. Called after the lead is
 * stored; best effort and never throws, so it cannot fail a webhook.
 *
 * Order matters: the day is claimed in `campaign_email_events` (unique dedup
 * key) before sending, so two concurrent deliveries send one email; a send
 * that fails gives the claim back.
 */
export async function acknowledgeLead(
  ctx: ServiceContext,
  input: {
    product: string
    contactId: string
    leadId: string
    email: string
    name?: string
    source?: string
    now?: Date
  },
): Promise<void> {
  if (!isLeadAckEnabled()) return
  const log = { leadId: input.leadId, contactId: input.contactId }
  try {
    if (isTestLead(input)) return
    // An address that bounced, complained or opted out gets nothing.
    const { suppressed } = await new SuppressionService(ctx).check(input.email, 'email')
    if (suppressed) {
      logger.info(log, 'lead acknowledgement not sent: address is suppressed')
      return
    }
    // Neither does a person who withdrew their consent to email: the consent
    // API records that without a suppression entry.
    const consent = await new ConsentService(ctx).getConsent(input.email, 'email')
    if (consent?.status === 'revoked') {
      logger.info(log, 'lead acknowledgement not sent: email consent is revoked')
      return
    }

    const dedupKey = acknowledgementKey(input.email, input.now ?? new Date())
    const [claim] = await ctx.db
      .insert(campaignEmailEvents)
      .values({
        eventType: 'sent',
        recipient: input.email.toLowerCase(),
        contactId: input.contactId,
        leadId: input.leadId,
        dedupKey,
        metadata: { kind: 'lead_acknowledgement' },
      })
      .onConflictDoNothing({ target: campaignEmailEvents.dedupKey })
      .returning({ id: campaignEmailEvents.id })
    if (!claim) return

    const sent = await send(input).catch((error: unknown) => {
      logger.error({ ...log, err: error }, 'lead acknowledgement failed')
      return null
    })
    if (!sent) {
      await ctx.db.delete(campaignEmailEvents).where(eq(campaignEmailEvents.id, claim.id))
      return
    }
    await ctx.db
      .update(campaignEmailEvents)
      .set({ emailId: sent.id })
      .where(eq(campaignEmailEvents.id, claim.id))
    logger.info(log, 'lead acknowledgement sent')
  } catch (error) {
    logger.error({ ...log, err: error }, 'lead acknowledgement failed')
  }
}

function send(input: { product: string; contactId: string; leadId: string; email: string }) {
  return new EmailService().send({
    ...leadAcknowledgementEmail({ product: input.product }),
    from: CONVERSATION_SENDER,
    to: input.email,
    tags: [
      { name: 'stream', value: 'conversational' },
      { name: 'lead_id', value: input.leadId },
      { name: 'contact_id', value: input.contactId },
    ],
  })
}
