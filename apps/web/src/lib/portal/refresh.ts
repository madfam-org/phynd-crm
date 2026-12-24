import type { NextRequest } from 'next/server'
import { type VerifiedJanuaClaims, januaIssuer, verifyJanuaAccessToken } from './jwks'
import {
  PORTAL_COOKIE,
  PORTAL_REFRESH_COOKIE,
  type PortalCookie,
  type PortalSessionPayload,
  expiredPortalCookie,
  openPortalSession,
  portalSessionCookies,
} from './session-seal'

// Extends a portal session while the client uses it. Called from the
// middleware, which can write cookies and runs before the page and before
// every portal form and file route.

// A session is extended once it is this old, so a client in constant use asks
// Janua at most once per interval (every portal client shares this server's
// budget there), and always has at least 9 of the 14 minutes left to be idle.
const REFRESH_AFTER_MS = 5 * 60 * 1000
const JANUA_TIMEOUT_MS = 5000

type Exchange = { accessToken: string; refreshToken: string } | 'refused'

// Requests that arrive together with the same refresh token share one
// exchange: the token is single use, and all of them need the one it returns.
const inFlight = new Map<string, Promise<Exchange>>()

/**
 * The cookies to write for this request: the extended session, the removal of
 * one that cannot go on, or none. Never throws: when Janua cannot answer, the
 * session keeps the time it has and the next request tries again.
 */
export async function refreshPortalSession(req: NextRequest): Promise<PortalCookie[]> {
  if (!isPortalSessionPath(req.nextUrl.pathname)) return []
  const sealed = req.cookies.get(PORTAL_COOKIE)?.value
  const refreshToken = req.cookies.get(PORTAL_REFRESH_COOKIE)?.value
  if (!sealed || !refreshToken) return []

  try {
    const opened = await openPortalSession(sealed)
    if (!opened || Date.now() - opened.sealedAt < REFRESH_AFTER_MS) return []
    const { session } = opened

    const next = await exchangeOnce(refreshToken)
    if (next === 'refused') {
      logRefresh('refused by Janua')
      return [expiredPortalCookie(PORTAL_REFRESH_COOKIE)]
    }

    const claims = await verifyJanuaAccessToken(next.accessToken)
    if (!continuesSession(claims, session)) {
      logRefresh('token does not continue the session')
      return [expiredPortalCookie(PORTAL_COOKIE), expiredPortalCookie(PORTAL_REFRESH_COOKIE)]
    }
    return await portalSessionCookies(
      { ...session, accessToken: next.accessToken, expiresAt: (claims.exp ?? 0) * 1000 },
      next.refreshToken,
    )
  } catch (err) {
    const { name, code } = err as { name?: string; code?: string }
    logRefresh('not available', { name, code })
    return []
  }
}

// `/portal/<engagement>` and everything under it. `/portal/verify` opens a new
// session of its own, and `/portal/expired` needs none.
function isPortalSessionPath(pathname: string): boolean {
  const [, root, segment] = pathname.split('/')
  return root === 'portal' && !!segment && segment !== 'verify' && segment !== 'expired'
}

// A session opens only for a verified address (see `verifyPortalLink`). The
// refreshed token must name that same subject and that same address, so the
// verification still stands, and must not say the address is unverified.
function continuesSession(claims: VerifiedJanuaClaims, session: PortalSessionPayload): boolean {
  return (
    claims.sub === session.januaUserId &&
    typeof claims.email === 'string' &&
    claims.email.toLowerCase().trim() === session.email.toLowerCase().trim() &&
    (claims.email_verified === undefined || claims.email_verified === true)
  )
}

function exchangeOnce(refreshToken: string): Promise<Exchange> {
  const running = inFlight.get(refreshToken)
  if (running) return running
  const exchange = exchangeRefreshToken(refreshToken).finally(() => inFlight.delete(refreshToken))
  inFlight.set(refreshToken, exchange)
  return exchange
}

async function exchangeRefreshToken(refreshToken: string): Promise<Exchange> {
  const resp = await fetch(`${januaIssuer()}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: 'no-store',
    signal: AbortSignal.timeout(JANUA_TIMEOUT_MS),
  })
  if (resp.status === 401) return 'refused'
  if (!resp.ok) throw Object.assign(new Error('Janua refresh failed'), { code: resp.status })

  const data = (await resp.json()) as { access_token?: string; refresh_token?: string }
  if (!data.access_token || !data.refresh_token) {
    throw new Error('Janua did not return expected tokens')
  }
  return { accessToken: data.access_token, refreshToken: data.refresh_token }
}

// The edge runtime has no pino; same JSON shape, never a token or an address.
function logRefresh(outcome: string, detail: Record<string, unknown> = {}): void {
  console.warn(
    JSON.stringify({
      level: 'warn',
      service: 'web:portal-refresh',
      msg: `portal session refresh: ${outcome}`,
      ...detail,
    }),
  )
}
