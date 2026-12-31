import { getCacheManager } from '@/lib/federation/clients'
import { resolveRedisUrl } from '@phynd/config/connections'
import { getDb } from '@phynd/db'
import { visitorPageViews } from '@phynd/db/schema'
import { createLogger } from '@phynd/logging'
import { VisitorTrackingService, createServiceContext } from '@phynd/services'
import { Queue } from 'bullmq'

const logger = createLogger('web:janua-telemetry-handler')

export async function handleJanuaTelemetryEvent(
  payload: Record<string, unknown>,
  eventType: string,
  tenantId: string,
) {
  if (eventType === 'visitor.identified') {
    await handleVisitorIdentified(payload, tenantId)
    return
  }

  if (eventType === 'visitor.page_viewed') {
    await handleVisitorPageViewed(payload, tenantId)
  }
}

async function handleVisitorPageViewed(payload: Record<string, unknown>, tenantId: string) {
  const externalSessionId = payload.externalSessionId as string | undefined
  const pageViews = payload.pageViews as
    | Array<{ url: string; title?: string; duration?: number; viewedAt?: string }>
    | undefined

  if (!externalSessionId) return

  const db = getDb(tenantId)
  const service = createVisitorService(db, tenantId)

  const visit = {
    externalSessionId,
    product: readProduct(payload),
    fingerprint: (payload.fingerprint as string | undefined) ?? 'unknown',
    startedAt: new Date((payload.startedAt as string | undefined) ?? Date.now()),
  }

  if (!pageViews?.length) {
    await service.upsertFromWebhook(visit)
    return
  }

  // Always the browser's own row, never one already joined to a person.
  const session =
    (await service.getBrowserSession(externalSessionId, visit.product)) ??
    (await service.upsertFromWebhook({ ...visit, pageViewCount: pageViews.length }))
  if (!session) return

  const values = pageViews.map((pv) => ({
    sessionId: session.id,
    url: pv.url,
    title: pv.title,
    duration: pv.duration,
    viewedAt: pv.viewedAt ? new Date(pv.viewedAt) : new Date(),
  }))

  await db.insert(visitorPageViews).values(values)
}

async function handleVisitorIdentified(payload: Record<string, unknown>, tenantId: string) {
  const externalSessionId = payload.externalSessionId as string | undefined
  const contactId =
    (payload.contactId as string | undefined) ?? (payload.contact_id as string | undefined)

  if (!externalSessionId || !contactId) {
    logger.warn({ payload }, 'visitor.identified missing externalSessionId or contactId')
    return
  }

  const db = getDb(tenantId)
  const service = createVisitorService(db, tenantId)

  const product = readProduct(payload)
  const identifiedAt = new Date()

  // Once per browser and person: a later sign-in joins nothing more.
  await service.attachVisits({
    externalSessionId,
    product,
    contactId,
    convertedAt: identifiedAt,
    reference: `identify:${externalSessionId}:${contactId}`,
    fingerprint: (payload.fingerprint as string | undefined) ?? 'unknown',
    ipCity: payload.ipCity as string | undefined,
    ipCountry: payload.ipCountry as string | undefined,
    deviceType: payload.deviceType as string | undefined,
    browser: payload.browser as string | undefined,
    os: payload.os as string | undefined,
    referrer: payload.referrer as string | undefined,
    utmSource: payload.utmSource as string | undefined,
    utmMedium: payload.utmMedium as string | undefined,
    utmCampaign: payload.utmCampaign as string | undefined,
    utmTerm: payload.utmTerm as string | undefined,
    utmContent: payload.utmContent as string | undefined,
    duration: payload.duration as number | undefined,
  })

  await enqueueSessionIdentify({
    tenantId,
    externalSessionId,
    product,
    contactId,
    fingerprint: payload.fingerprint as string | undefined,
    identifiedAt: identifiedAt.toISOString(),
  })
}

/** The product a visit was on, when the sender says it. */
function readProduct(payload: Record<string, unknown>): string | undefined {
  const product = typeof payload.product === 'string' ? payload.product.trim().toLowerCase() : ''
  return product !== '' && product.length <= 50 ? product : undefined
}

function createVisitorService(db: ReturnType<typeof getDb>, tenantId: string) {
  return new VisitorTrackingService(
    createServiceContext(db, getCacheManager(), {
      userId: 'system:janua-telemetry',
      tenantId,
      roles: ['service'],
      scopes: ['visitorTracking:read', 'visitorTracking:write'],
      accessToken: '',
    }),
  )
}

async function enqueueSessionIdentify(data: {
  tenantId: string
  externalSessionId: string
  product?: string
  contactId: string
  fingerprint?: string
  identifiedAt: string
}) {
  try {
    const redisUrl = resolveRedisUrl()
    const url = new URL(redisUrl)
    const connection = {
      host: url.hostname,
      port: Number(url.port) || 6379,
      password: url.password || undefined,
    }
    const queue = new Queue('session-identify', { connection })
    await queue.add(
      'identify',
      {
        tenantId: data.tenantId,
        externalSessionId: data.externalSessionId,
        product: data.product,
        contactId: data.contactId,
        fingerprint: data.fingerprint,
        identifiedAt: data.identifiedAt,
      },
      { jobId: `identify:${data.tenantId}:${data.externalSessionId}:${data.contactId}` },
    )
    await queue.close()
  } catch (err) {
    logger.warn(
      { err, externalSessionId: data.externalSessionId, contactId: data.contactId },
      'Failed to enqueue session-identify — non-blocking',
    )
  }
}
