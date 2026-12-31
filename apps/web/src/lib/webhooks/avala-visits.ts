import { laterVisitsJoin } from '@phynd/config/visits'
import { type ServiceContext, VisitErasureService, VisitorTrackingService } from '@phynd/services'
import { readDate, readObject, readString } from './avala-payload'

// What Avala says of its visitors: pages, searches, forms, sign-ins and
// refusals. `payload.sessionId` is the random id Avala gives a browser. The
// fields are listed in docs/AVALA_VISIT_EVENTS.md.

/** The product Avala's visits belong to: a form joins this product's visits only. */
const AVALA_PRODUCT = 'avala'
const AVALA_SITE = 'https://avala.studio'

interface AvalaEvent {
  event_id?: string
  event_type?: string
  occurred_at?: string
}
type Payload = Record<string, unknown>

export async function recordAvalaPage(ctx: ServiceContext, event: AvalaEvent, payload: Payload) {
  await recordVisit(ctx, event, payload, {
    url: pageUrl(readString(payload.url)),
    title: readString(payload.title) ?? event.event_type,
  })
}

export async function recordAvalaSearch(ctx: ServiceContext, event: AvalaEvent, payload: Payload) {
  const query = readString(payload.query) ?? ''
  const searchType = readString(payload.searchType) ?? 'GENERAL'
  await recordVisit(ctx, event, payload, {
    url: `${AVALA_SITE}/explorar?searchType=${encodeURIComponent(searchType)}&q=${encodeURIComponent(query)}`,
    title: `Avala search: ${searchType}`,
  })
}

async function recordVisit(
  ctx: ServiceContext,
  event: AvalaEvent,
  payload: Payload,
  page: { url: string; title?: string },
) {
  const externalSessionId = readString(payload.sessionId)
  if (!externalSessionId) return
  const viewedAt = readDate(event.occurred_at)
  await new VisitorTrackingService(ctx).recordVisit(
    {
      externalSessionId,
      product: AVALA_PRODUCT,
      startedAt: viewedAt,
      referrer: referringSite(payload.referrer),
      ...browserOf(payload),
    },
    [{ ...page, duration: readSeconds(payload.seconds), viewedAt }],
  )
}

/**
 * Joins a form's visits on Avala to the person who sent it, those that arrive
 * after the form too. The browser's id on the form is used to find them. Beside
 * the person only its hash stays, until a day after the last visit that can
 * join. Without the id there are none.
 */
export async function joinAvalaFormVisits(
  ctx: ServiceContext,
  event: AvalaEvent,
  attribution: Payload,
  contactId: string,
) {
  const externalSessionId = readString(attribution.sessionId)
  if (!externalSessionId) return null
  return new VisitorTrackingService(ctx).attachVisits({
    externalSessionId,
    product: AVALA_PRODUCT,
    contactId,
    convertedAt: readDate(event.occurred_at),
    reference: event.event_id ?? '',
    joinLater: true,
    referrer: referringSite(readObject(attribution.firstArrival).site),
    utmSource: readString(attribution.utmSource),
    utmMedium: readString(attribution.utmMedium),
    utmCampaign: readString(attribution.utmCampaign),
  })
}

/**
 * Joins the visits around a sign-in, once per person and browser. Only where
 * later visits join, and only when Avala says that this account's may: it does
 * not for someone under 18 or for one who came by an organisation's invitation.
 */
export async function joinAvalaSignInVisits(
  ctx: ServiceContext,
  event: AvalaEvent,
  payload: Payload,
  contactId: string,
) {
  const externalSessionId = readString(payload.sessionId)
  if (!externalSessionId || payload.mayJoinVisits !== true || !laterVisitsJoin(AVALA_PRODUCT))
    return
  await new VisitorTrackingService(ctx).attachVisits({
    externalSessionId,
    product: AVALA_PRODUCT,
    contactId,
    convertedAt: readDate(event.occurred_at),
    reference: `sign-in:${externalSessionId}:${contactId}`,
    joinLater: true,
  })
}

/** On a shared computer, signing out ends whom the browser's visits join. */
export async function endAvalaSignIn(ctx: ServiceContext, event: AvalaEvent, payload: Payload) {
  const externalSessionId = readString(payload.sessionId)
  if (!externalSessionId) return
  await new VisitorTrackingService(ctx).signOut(
    AVALA_PRODUCT,
    externalSessionId,
    readDate(event.occurred_at),
  )
}

/** The visitor turned measurement off in this browser. */
export async function forgetAvalaBrowser(ctx: ServiceContext, payload: Payload) {
  const externalSessionId = readString(payload.sessionId)
  if (!externalSessionId) return
  await new VisitErasureService(ctx).forgetBrowser(AVALA_PRODUCT, externalSessionId)
}

/** After an event is stored: a browser that refused measurement leaves no visit, however it arrived. */
export async function honourAvalaRefusal(ctx: ServiceContext, payload: Payload) {
  const externalSessionId =
    readString(payload.sessionId) ?? readString(readObject(payload.attribution).sessionId)
  if (!externalSessionId) return
  await new VisitErasureService(ctx).honourRefusal(AVALA_PRODUCT, externalSessionId)
}

/** The type of device, browser and system, without versions; the language and the country. */
function browserOf(payload: Payload) {
  const country = readString(payload.country)
  const language = readString(payload.language)
  return {
    deviceType: readString(payload.device)?.toLowerCase().slice(0, 50),
    browser: readString(payload.browser)?.slice(0, 100),
    os: readString(payload.system)?.slice(0, 100),
    language:
      language && /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(language)
        ? language.slice(0, 35)
        : undefined,
    ipCountry: country && /^[a-z]{2}$/i.test(country) ? country.toUpperCase() : undefined,
  }
}

/** The outside site a visit came from, without its page; Avala's own pages and labels are none. */
function referringSite(value: unknown): string | undefined {
  const raw = readString(value)
  if (!raw || !/^https?:\/\//i.test(raw) || !URL.canParse(raw)) return undefined
  const { hostname, origin } = new URL(raw)
  return hostname === 'avala.studio' || hostname.endsWith('.avala.studio') ? undefined : origin
}

const DAY_SECONDS = 86_400

function readSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 && value <= DAY_SECONDS
    ? Math.round(value)
    : undefined
}

function pageUrl(value: string | undefined): string {
  if (!value) return `${AVALA_SITE}/`
  if (value.startsWith('http://') || value.startsWith('https://')) return value
  return `${AVALA_SITE}${value.startsWith('/') ? '' : '/'}${value}`
}
