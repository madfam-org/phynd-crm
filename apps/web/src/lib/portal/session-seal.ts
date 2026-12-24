import { decode, encode } from 'next-auth/jwt'

// The portal cookies and the seal of the session one. No `next/headers` and no
// logger here: the middleware uses this file, and it runs in the edge runtime.

export const PORTAL_COOKIE = 'phynd-portal-session'
export const PORTAL_REFRESH_COOKIE = 'phynd-portal-refresh'

// How long a session lasts without activity. While the client uses the portal
// the middleware writes a new one (see `refresh.ts`).
const PORTAL_COOKIE_MAX_AGE_S = 14 * 60
// The refresh token only extends an open session; it never opens one.
const PORTAL_REFRESH_MAX_AGE_S = 24 * 60 * 60

export interface PortalSessionPayload {
  engagementId: string
  email: string
  januaUserId: string
  accessToken: string
  expiresAt: number
}

export interface PortalCookie {
  name: string
  value: string
  options: {
    httpOnly: true
    secure: boolean
    sameSite: 'lax'
    path: '/portal'
    maxAge: number
  }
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

/** The session in a sealed cookie and when it was sealed, or null. */
export async function openPortalSession(
  sealed: string,
): Promise<{ session: PortalSessionPayload; sealedAt: number } | null> {
  const opened = await decode<Partial<Record<keyof PortalSessionPayload | 'iat', unknown>>>({
    token: sealed,
    secret: sealingSecret(),
    salt: PORTAL_COOKIE,
  })
  if (!opened) return null
  const { engagementId, email, januaUserId, accessToken, expiresAt, iat } = opened
  if (
    !isFilled(engagementId) ||
    !isFilled(email) ||
    !isFilled(januaUserId) ||
    !isFilled(accessToken) ||
    typeof expiresAt !== 'number' ||
    typeof iat !== 'number' ||
    expiresAt < Date.now()
  ) {
    return null
  }
  return {
    session: { engagementId, email, januaUserId, accessToken, expiresAt },
    sealedAt: iat * 1000,
  }
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function portalCookie(name: string, value: string, maxAge: number): PortalCookie {
  return {
    name,
    value,
    options: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/portal',
      maxAge,
    },
  }
}

/** The cookies that carry `payload` and, when given, its refresh token. */
export async function portalSessionCookies(
  payload: PortalSessionPayload,
  refreshToken?: string,
): Promise<PortalCookie[]> {
  const written = [portalCookie(PORTAL_COOKIE, await sealSession(payload), PORTAL_COOKIE_MAX_AGE_S)]
  if (refreshToken) {
    written.push(portalCookie(PORTAL_REFRESH_COOKIE, refreshToken, PORTAL_REFRESH_MAX_AGE_S))
  }
  return written
}

/** A cookie that makes the browser forget `name`. */
export function expiredPortalCookie(name: string): PortalCookie {
  return portalCookie(name, '', 0)
}
