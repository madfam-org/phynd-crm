import { type JWTPayload, createRemoteJWKSet, jwtVerify } from 'jose'

// JWKS-backed RS256 verification for the Janua access token that lives
// in the portal session cookie. Until this module was added, the
// portal trusted the freshly-minted Janua token at /portal/verify —
// that's correct the first time, but if the cookie were replayed after
// Janua rotated its signing key the portal would still accept it.
// This verifier re-checks the signature on every portal page render
// against Janua's published JWKS.

// One remote key set per JWKS URL, shared by every Janua verifier in this
// app (the portal session below, and the machine-token path in
// `lib/trpc/machine-auth.ts`), so they never hold two caches of the same keys.
const _remoteSets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

/** The cached remote JWKS for `url` (created on first use). */
export function remoteJwksFor(url: URL): ReturnType<typeof createRemoteJWKSet> {
  const key = url.toString()
  let set = _remoteSets.get(key)
  if (!set) {
    set = createRemoteJWKSet(url, {
      // Pull fresh keys every 15 min. Janua's RS256 keypair has a
      // multi-day TTL, so this is conservative but cheap — the remote
      // set caches in-process between fetches.
      cacheMaxAge: 15 * 60 * 1000,
      cooldownDuration: 30 * 1000,
    })
    _remoteSets.set(key, set)
  }
  return set
}

// The audiences of this app's client in Janua, which portal session tokens
// carry. Keep this list in step with that client's registration: change it here
// first, then in Janua.
export const PORTAL_TOKEN_AUDIENCES = ['phynd-crm-api', 'janua.dev']

/** Janua's base URL, which is also the `iss` of every token it signs. */
export function januaIssuer(): string {
  const base = process.env.JANUA_API_URL
  if (!base) {
    throw new Error('JANUA_API_URL not configured for JWKS verification')
  }
  return base.replace(/\/$/, '')
}

export interface VerifiedJanuaClaims extends JWTPayload {
  sub: string
  email?: string
  email_verified?: boolean
  roles?: string[]
  scopes?: string[]
}

// Verifies the RS256 signature, the expiry, the issuer (JANUA_API_URL) and the
// audience (PORTAL_TOKEN_AUDIENCES). Returns the verified claims or throws.
export async function verifyJanuaAccessToken(token: string): Promise<VerifiedJanuaClaims> {
  const issuer = januaIssuer()
  const jwks = remoteJwksFor(new URL('/.well-known/jwks.json', issuer))
  const { payload } = await jwtVerify(token, jwks, {
    algorithms: ['RS256'],
    issuer,
    audience: PORTAL_TOKEN_AUDIENCES,
  })
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Janua token missing sub claim')
  }
  return payload as VerifiedJanuaClaims
}

// Test helper: clear the cached JWKS so a test can re-mock the remote.
// Not exported from any barrel — only imported by unit tests.
export function __resetJwksCacheForTesting(): void {
  _remoteSets.clear()
}
