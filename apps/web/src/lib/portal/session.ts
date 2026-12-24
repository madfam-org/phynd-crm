import { createLogger } from '@phynd/logging'
import { decode, encode } from 'next-auth/jwt'
import { cookies } from 'next/headers'
import { verifyJanuaAccessToken } from './jwks'

const logger = createLogger('web:portal-session')

// External-client portal session. Distinct from the Auth.js v5 staff
// session — lives in its own cookie so a client loading /portal/*
// never shares state with a staff user who happens to hit the same
// browser. The cookie is sealed by the server (see `sealSession`), and the
// Janua access token inside it (RS256) is verified against Janua's published
// JWKS on every read, so a cookie kept past a key rotation fails hard.

export const PORTAL_COOKIE = 'phynd-portal-session'
export const PORTAL_REFRESH_COOKIE = 'phynd-portal-refresh'

// Janua access tokens default to 15 min; keep the cookie slightly
// shorter so the token never expires between middleware and page render.
const PORTAL_COOKIE_MAX_AGE_S = 14 * 60
// Refresh token cookie — long enough for a working session; Janua may
// revoke earlier. Not used for access decisions until exchanged.
const PORTAL_REFRESH_MAX_AGE_S = 24 * 60 * 60

export interface PortalSessionPayload {
  engagementId: string
  email: string
  januaUserId: string
  accessToken: string
  expiresAt: number
}

function sealingSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET not configured for the portal session')
  return secret
}

// The session is sealed with Auth.js's own JWE helpers (authenticated
// encryption, key derived from AUTH_SECRET). The derivation is salted with the
// cookie name, so the portal cookie and the staff session cookie never open
// with each other's key. The seal carries its own expiry, equal to the
// cookie's lifetime.
async function sealSession(payload: PortalSessionPayload): Promise<string> {
  return encode({
    token: { ...payload },
    secret: sealingSecret(),
    salt: PORTAL_COOKIE,
    maxAge: PORTAL_COOKIE_MAX_AGE_S,
  })
}

async function openSession(sealed: string): Promise<PortalSessionPayload | null> {
  const opened = await decode<Partial<Record<keyof PortalSessionPayload, unknown>>>({
    token: sealed,
    secret: sealingSecret(),
    salt: PORTAL_COOKIE,
  })
  if (!opened) return null
  const { engagementId, email, januaUserId, accessToken, expiresAt } = opened
  if (
    !isFilled(engagementId) ||
    !isFilled(email) ||
    !isFilled(januaUserId) ||
    !isFilled(accessToken) ||
    typeof expiresAt !== 'number'
  ) {
    return null
  }
  return { engagementId, email, januaUserId, accessToken, expiresAt }
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export async function setPortalSession(
  payload: PortalSessionPayload,
  refreshToken?: string,
): Promise<void> {
  const sealed = await sealSession(payload)
  const jar = await cookies()
  jar.set(PORTAL_COOKIE, sealed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/portal',
    maxAge: PORTAL_COOKIE_MAX_AGE_S,
  })

  if (refreshToken) {
    jar.set(PORTAL_REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/portal',
      maxAge: PORTAL_REFRESH_MAX_AGE_S,
    })
  }
}

export async function readPortalRefreshToken(): Promise<string | null> {
  const jar = await cookies()
  return jar.get(PORTAL_REFRESH_COOKIE)?.value ?? null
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
    const session = await openSession(raw)
    if (!session || session.expiresAt < Date.now()) return null
    return session
  } catch {
    return null
  }
}

/** True when the access token expires within the refresh window. */
export function portalSessionNeedsRefresh(
  session: PortalSessionPayload,
  windowMs = 2 * 60 * 1000,
): boolean {
  return session.expiresAt - Date.now() <= windowMs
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
