import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { encode } from 'next-auth/jwt'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetJwksCacheForTesting } from '../jwks'
import {
  PORTAL_COOKIE,
  PORTAL_REFRESH_COOKIE,
  type PortalSessionPayload,
  readAndVerifyPortalSession,
  readPortalSession,
  setPortalSession,
} from '../session'

const { jar, cookieOptions } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  cookieOptions: new Map<string, Record<string, unknown>>(),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      jar.set(name, value)
      cookieOptions.set(name, options)
    },
    delete: (name: string) => jar.delete(name),
  }),
}))
vi.mock('@phynd/db', () => ({ getDb: () => ({}) }))

const ISSUER = 'https://auth.madfam.io'
const SECRET = 'portal-session-test-secret-0123456789'
const EMAIL = 'client@example.com'
const SUBJECT = 'usr-janua-001'
const ENGAGEMENT = 'eng-001'
const COOKIE_LIMIT_BYTES = 4096

type SigningKey = Parameters<SignJWT['sign']>[0]

let privateKey: SigningKey
let publicJwk: Record<string, unknown>

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true })
  privateKey = pair.privateKey
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
})

function mintToken(
  overrides: { sub?: string; email?: string; aud?: string; extra?: Record<string, unknown> } = {},
): Promise<string> {
  return new SignJWT({ email: overrides.email ?? EMAIL, ...overrides.extra })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(ISSUER)
    .setAudience(overrides.aud ?? 'phynd-crm-api')
    .setSubject(overrides.sub ?? SUBJECT)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)
}

async function session(
  overrides: Partial<PortalSessionPayload> = {},
): Promise<PortalSessionPayload> {
  return {
    engagementId: ENGAGEMENT,
    email: EMAIL,
    januaUserId: SUBJECT,
    accessToken: await mintToken(),
    expiresAt: Date.now() + 15 * 60 * 1000,
    ...overrides,
  }
}

describe('portal session cookie', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    jar.clear()
    cookieOptions.clear()
    process.env.JANUA_API_URL = ISSUER
    process.env.AUTH_SECRET = SECRET
    __resetJwksCacheForTesting()
    vi.spyOn(global, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reads back the session the server wrote', async () => {
    const written = await session()
    await setPortalSession(written, 'refresh-token-value')

    expect(await readPortalSession()).toEqual(written)
    expect(await readAndVerifyPortalSession()).toEqual(written)
    expect(jar.get(PORTAL_REFRESH_COOKIE)).toBe('refresh-token-value')
    expect(cookieOptions.get(PORTAL_COOKIE)).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/portal',
      maxAge: 14 * 60,
    })
  })

  it('keeps the cookie value opaque', async () => {
    const written = await session()
    await setPortalSession(written)
    const value = jar.get(PORTAL_COOKIE) ?? ''

    expect(value.split('.')).toHaveLength(5)
    const decoded = value
      .split('.')
      .map((part) => Buffer.from(part, 'base64url').toString('utf8'))
      .join('\n')
    for (const text of [value, decoded]) {
      expect(text).not.toContain(EMAIL)
      expect(text).not.toContain(ENGAGEMENT)
      expect(text).not.toContain(written.accessToken)
    }
  })

  it('fits in one cookie with a large access token', async () => {
    const accessToken = await mintToken({ extra: { roles: ['x'.repeat(900)] } })
    expect(accessToken.length).toBeGreaterThan(1500)
    await setPortalSession(await session({ accessToken }))

    const size = PORTAL_COOKIE.length + 1 + (jar.get(PORTAL_COOKIE) ?? '').length
    expect(size).toBeLessThan(COOKIE_LIMIT_BYTES)
  })

  it.each([
    ['plain text', async () => JSON.stringify(await session())],
    [
      'another secret',
      async () =>
        encode({ token: { ...(await session()) }, secret: `${SECRET}-other`, salt: PORTAL_COOKIE }),
    ],
    [
      'another cookie name',
      async () =>
        encode({
          token: { ...(await session()) },
          secret: SECRET,
          salt: '__Secure-authjs.session-token',
        }),
    ],
    [
      'a changed seal',
      async () => {
        await setPortalSession(await session())
        const parts = (jar.get(PORTAL_COOKIE) ?? '').split('.')
        const body = parts[3] ?? ''
        parts[3] = `${body.startsWith('A') ? 'B' : 'A'}${body.slice(1)}`
        return parts.join('.')
      },
    ],
  ])('opens only its own seal: %s', async (_label, makeValue) => {
    const value = await makeValue()
    jar.set(PORTAL_COOKIE, value)

    expect(await readPortalSession()).toBeNull()
    expect(await readAndVerifyPortalSession()).toBeNull()
  })

  it.each(['engagementId', 'email', 'januaUserId', 'accessToken', 'expiresAt'] as const)(
    'needs every field: %s',
    async (field) => {
      const { [field]: _omitted, ...rest } = await session()
      jar.set(PORTAL_COOKIE, await encode({ token: rest, secret: SECRET, salt: PORTAL_COOKIE }))
      expect(await readPortalSession()).toBeNull()
    },
  )

  it('ends 14 minutes after it was written', async () => {
    const start = Date.now()
    vi.useFakeTimers({ toFake: ['Date'], now: start })
    await setPortalSession(await session({ expiresAt: start + 60 * 60 * 1000 }))

    vi.setSystemTime(start + 13 * 60 * 1000)
    expect(await readAndVerifyPortalSession()).not.toBeNull()
    vi.setSystemTime(start + 15 * 60 * 1000)
    expect(await readPortalSession()).toBeNull()
    expect(await readAndVerifyPortalSession()).toBeNull()
  })

  it('ends when the access token does', async () => {
    await setPortalSession(await session({ expiresAt: Date.now() - 1000 }))
    expect(await readPortalSession()).toBeNull()
  })

  it.each([
    ['subject', { sub: 'usr-janua-002' }],
    ['address', { email: 'someone-else@example.com' }],
    ['audience', { aud: 'another-app' }],
  ])('needs an access token that agrees with the session: %s', async (_label, claims) => {
    await setPortalSession(await session({ accessToken: await mintToken(claims) }))
    expect(await readAndVerifyPortalSession()).toBeNull()
  })

  it('needs AUTH_SECRET to write or read a session', async () => {
    await setPortalSession(await session())
    delete process.env.AUTH_SECRET

    expect(await readPortalSession()).toBeNull()
    await expect(setPortalSession(await session())).rejects.toThrow(/AUTH_SECRET/)
  })

  it('keeps the engagement and address of the session across a refresh', async () => {
    const { refreshPortalSessionIfNeeded } = await import('../refresh')
    const written = await session({ expiresAt: Date.now() + 60 * 1000 })
    await setPortalSession(written, 'refresh-token-long-enough')
    const nextToken = await mintToken({ extra: { n: 2 } })
    vi.spyOn(global, 'fetch').mockImplementation(async (input) =>
      String(input).endsWith('/jwks.json')
        ? Response.json({ keys: [publicJwk] })
        : Response.json({
            user: { id: SUBJECT, email: EMAIL, email_verified: true },
            tokens: { access_token: nextToken, refresh_token: 'rotated', expires_in: 900 },
          }),
    )

    await refreshPortalSessionIfNeeded()

    expect(await readAndVerifyPortalSession()).toMatchObject({
      engagementId: ENGAGEMENT,
      email: EMAIL,
      januaUserId: SUBJECT,
      accessToken: nextToken,
    })
    expect(jar.get(PORTAL_REFRESH_COOKIE)).toBe('rotated')
  })
})
