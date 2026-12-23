import { createLogger } from '@phynd/logging'
import { cookies } from 'next/headers'
import { verifyJanuaAccessToken } from './jwks'
import {
  PORTAL_COOKIE,
  PORTAL_REFRESH_COOKIE,
  type PortalSessionPayload,
  openPortalSession,
  portalSessionCookies,
} from './session-seal'

export { PORTAL_COOKIE, PORTAL_REFRESH_COOKIE, type PortalSessionPayload }

const logger = createLogger('web:portal-session')

// External-client portal session. Distinct from the Auth.js v5 staff
// session — lives in its own cookie so a client loading /portal/*
// never shares state with a staff user who happens to hit the same
// browser. The cookie is sealed by the server (see `session-seal.ts`), and the
// Janua access token inside it (RS256) is verified against Janua's published
// JWKS on every read, so a cookie kept past a key rotation fails hard. The
// middleware extends a session in use (see `refresh.ts`).

export async function setPortalSession(
  payload: PortalSessionPayload,
  refreshToken?: string,
): Promise<void> {
  const written = await portalSessionCookies(payload, refreshToken)
  const jar = await cookies()
  for (const { name, value, options } of written) jar.set(name, value, options)
}

// Fast read — opens the sealed cookie and checks its expiry. Does NOT verify
// the Janua JWT inside it. Use for non-security decisions (e.g. logging,
// optimistic routing). For any access-granting decision, call
// `readAndVerifyPortalSession`.
export async function readPortalSession(): Promise<PortalSessionPayload | null> {
  const jar = await cookies()
  const raw = jar.get(PORTAL_COOKIE)?.value
  if (!raw) return null
  try {
    return (await openPortalSession(raw))?.session ?? null
  } catch {
    return null
  }
}

// Access-gating read. Opens the sealed cookie, then verifies the Janua access
// token inside it (signature, issuer, audience, expiry) and that the token
// names the same subject and address as the session. Returns null on any
// failure — callers should redirect to /portal/expired.
export async function readAndVerifyPortalSession(): Promise<PortalSessionPayload | null> {
  const shallow = await readPortalSession()
  if (!shallow) return null
  try {
    const claims = await verifyJanuaAccessToken(shallow.accessToken)
    if (claims.sub !== shallow.januaUserId) return null
    if (
      typeof claims.email === 'string' &&
      claims.email.toLowerCase().trim() !== shallow.email.toLowerCase().trim()
    ) {
      return null
    }
    return shallow
  } catch (err) {
    // The seal opened, so this is our own session with a token Janua's keys or
    // our issuer/audience pin refused. Log which check, never the claims.
    const { code, claim } = err as { code?: string; claim?: string }
    logger.warn({ code, claim }, 'portal session token refused')
    return null
  }
}

export async function clearPortalSession(): Promise<void> {
  const jar = await cookies()
  jar.delete(PORTAL_COOKIE)
  jar.delete(PORTAL_REFRESH_COOKIE)
}
