import { getCacheManager } from '@/lib/federation/clients'
import { handleWebhook } from '@/lib/webhooks/handler'
import { DEFAULT_TENANT_ID } from '@phynd/config/constants'
import { getDb } from '@phynd/db'
import { CacheInvalidator } from '@phynd/federation'
import { createLogger } from '@phynd/logging'
import { ContactsService, createServiceContext } from '@phynd/services'
import { NextResponse } from 'next/server'

const logger = createLogger('web:webhook:janua')

interface JanuaUserCreatedData {
  email?: string
  id?: string
}

type JanuaWebhookPayload = {
  data?: unknown
  event?: string
  type?: string
}

function getJanuaEventType(payload: JanuaWebhookPayload): string {
  return payload.type ?? payload.event ?? 'unknown'
}

function getUserCreatedData(payload: JanuaWebhookPayload): JanuaUserCreatedData | null {
  if (getJanuaEventType(payload) !== 'user.created' || !payload.data) return null
  return payload.data as JanuaUserCreatedData
}

function createJanuaContactService(cache: ReturnType<typeof getCacheManager>) {
  const db = getDb()
  const botAuth = {
    userId: 'system:janua-webhook',
    tenantId: DEFAULT_TENANT_ID,
    roles: ['admin'] as string[],
    scopes: ['*'] as string[],
    accessToken: 'internal:janua-webhook',
  }

  return new ContactsService(createServiceContext(db, cache, botAuth))
}

async function linkExistingEmailContact(
  contactsService: ContactsService,
  data: JanuaUserCreatedData & { id: string },
): Promise<boolean> {
  if (!data.email) return false

  const emailContact = await contactsService.getByEmail(data.email)
  if (!emailContact) return false

  await contactsService.update(emailContact.id, { externalJanuaId: data.id })
  logger.info(
    { contactId: emailContact.id, januaId: data.id },
    'Linked existing email contact to Janua user',
  )
  return true
}

/**
 * A new MADFAM ID never becomes a contact here; it is only linked to a contact
 * the CRM already has. People who learn through an organisation stay out of the
 * CRM (owner ruling AVC-2, 2026-12-30), and `user.created` cannot tell them
 * apart: an invited learner may sign up on Janua's own page, with no
 * organisation in the event. Customers and leads get their contact from the
 * events that say so (Dhanam payments, lead intake, Tezca, ceq, Avala, Nauta).
 */
async function linkUserCreatedContact(
  payload: JanuaWebhookPayload,
  cache: ReturnType<typeof getCacheManager>,
) {
  const data = getUserCreatedData(payload)
  if (!data) return

  if (!data.id) {
    // The payload carries a name and an email, so it is not logged.
    logger.warn('user.created event missing user id — skipping contact link')
    return
  }

  const contactsService = createJanuaContactService(cache)
  const existing = await contactsService.getByJanuaId(data.id)
  if (existing) {
    logger.info({ januaId: data.id }, 'Contact already exists for Janua user — skipping')
    return
  }

  if (await linkExistingEmailContact(contactsService, { ...data, id: data.id })) return

  // No identifier in this line: the person may be someone the CRM must not hold.
  logger.info('No CRM contact for the new Janua user — none created')
}

export async function POST(req: Request) {
  const secret = process.env.JANUA_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 503 })
  }

  return handleWebhook(req, {
    secret,
    onEvent: async (payload) => {
      const cache = getCacheManager()
      const invalidator = new CacheInvalidator(cache)
      const eventType = getJanuaEventType(payload as JanuaWebhookPayload)

      // Always invalidate cache
      await invalidator.invalidate('janua', eventType, payload)
      await linkUserCreatedContact(payload as JanuaWebhookPayload, cache)
    },
  })
}
