import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { type NextFetchEvent, NextRequest } from 'next/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import middleware from '../../../middleware'
import { __resetJwksCacheForTesting } from '../jwks'
import {
  PORTAL_COOKIE,
  PORTAL_REFRESH_COOKIE,
  readAndVerifyPortalSession,
  setPortalSession,
} from '../session'

// Runs the middleware itself: what the page behind it reads and what the
// browser keeps are the two halves of extending a session.

// Auth.js reads its settings when the middleware is imported.
const { jar } = vi.hoisted(() => {
  process.env.AUTH_SECRET = 'portal-session-test-secret-0123456789'
  process.env.AUTH_JANUA_ISSUER = 'https://auth.example.com'
  process.env.AUTH_JANUA_CLIENT_ID = 'test-client'
  process.env.AUTH_JANUA_CLIENT_SECRET = 'test-client-secret'
  return { jar: new Map<string, string>() }
})

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}))

const ISSUER = 'https://auth.example.com'
const HOST = 'https://crm.example.com'
const EMAIL = 'client@example.com'
const SUBJECT = 'usr-janua-001'
const ENGAGEMENT = 'eng-001'
const PAGE = `/portal/${ENGAGEMENT}`
const REFRESH_TOKEN = 'refresh-token-one'
const MINUTE = 60 * 1000

type SigningKey = Parameters<SignJWT['sign']>[0]
type Answer = () => Response | Promise<Response>

let privateKey: SigningKey
let publicJwk: Record<string, unknown>
let start: number
let januaAnswer: Answer
let exchanges: { url: string; method?: string; body: unknown }[]

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true })
  privateKey = pair.privateKey
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
})

function mintToken(claims: Record<string, unknown> = {}, audience = 'phynd-crm-api') {
  return new SignJWT({ sub: SUBJECT, email: EMAIL, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('8h')
    .sign(privateKey)
}

// Janua's refresh answer: a new pair and its lifetime, without the user.
async function answerWith(accessToken: string, refreshToken = 'refresh-token-two') {
  januaAnswer = () =>
    Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: 8 * 60 * 60,
    })
  return accessToken
}

async function openSession(): Promise<void> {
  await setPortalSession(
    {
      engagementId: ENGAGEMENT,
      email: EMAIL,
      januaUserId: SUBJECT,
      accessToken: await mintToken({ n: 1 }),
      expiresAt: Date.now() + 8 * 60 * MINUTE,
    },
    REFRESH_TOKEN,
  )
}

interface Visit {
  /** Cookies the page or route behind the middleware reads. */
  forwarded: Map<string, string>
  /** `set-cookie` lines for the browser. */
  written: string[]
}

async function visit(
  path = PAGE,
  init: { method?: string; headers?: Record<string, string>; cookies?: Map<string, string> } = {},
): Promise<Visit> {
  const cookie = [...(init.cookies ?? jar)].map(([name, value]) => `${name}=${value}`).join('; ')
  const req = new NextRequest(`${HOST}${path}`, {
    method: init.method ?? 'GET',
    headers: { cookie, ...init.headers },
  })
  const response = (await middleware(req, {} as NextFetchEvent)) as Response
  const forwarded = response.headers.get('x-middleware-request-cookie') ?? ''
  return {
    forwarded: new Map(
      forwarded
        .split('; ')
        .filter(Boolean)
        .map((pair) => {
          const at = pair.indexOf('=')
          return [pair.slice(0, at), decodeURIComponent(pair.slice(at + 1))] as const
        }),
    ),
    written: response.headers.getSetCookie().filter((line) => line.startsWith('phynd-portal-')),
  }
}

/** What the page sees when it reads the session from `cookies`. */
async function readWith(cookies: Map<string, string>) {
  jar.clear()
  for (const [name, value] of cookies) jar.set(name, value)
  return readAndVerifyPortalSession()
}

function lineFor(written: string[], name: string): string {
  return written.find((line) => line.startsWith(`${name}=`)) ?? ''
}

describe('portal session refresh', () => {
  const originalEnv = { ...process.env }

  beforeEach(async () => {
    jar.clear()
    exchanges = []
    process.env.JANUA_API_URL = ISSUER
    __resetJwksCacheForTesting()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/jwks.json')) return Response.json({ keys: [publicJwk] })
      exchanges.push({
        url: String(input),
        method: init?.method,
        body: JSON.parse(String(init?.body)),
      })
      return januaAnswer()
    })
    start = Date.now()
    vi.useFakeTimers({ toFake: ['Date'], now: start })
    await openSession()
    await answerWith(await mintToken({ n: 2 }))
    vi.setSystemTime(start + 6 * MINUTE)
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps a client in the portal past the first 14 minutes', async () => {
    const accessToken = await answerWith(await mintToken({ n: 2 }))
    const { forwarded, written } = await visit()

    expect(exchanges).toEqual([
      {
        url: `${ISSUER}/api/v1/auth/refresh`,
        method: 'POST',
        body: { refresh_token: REFRESH_TOKEN },
      },
    ])
    expect(forwarded.get(PORTAL_REFRESH_COOKIE)).toBe('refresh-token-two')
    expect(lineFor(written, PORTAL_COOKIE)).toContain(forwarded.get(PORTAL_COOKIE))
    expect(lineFor(written, PORTAL_REFRESH_COOKIE)).toContain('refresh-token-two')

    vi.setSystemTime(start + 19 * MINUTE)
    expect(await readWith(forwarded)).toEqual({
      engagementId: ENGAGEMENT,
      email: EMAIL,
      januaUserId: SUBJECT,
      accessToken,
      expiresAt: expect.any(Number),
    })
  })

  it('writes the cookies the way the first ones were written', async () => {
    const { written } = await visit()

    expect(written).toHaveLength(2)
    expect(lineFor(written, PORTAL_COOKIE)).toMatch(/Max-Age=840;/)
    expect(lineFor(written, PORTAL_REFRESH_COOKIE)).toMatch(/Max-Age=86400;/)
    for (const line of written) {
      expect(line).toMatch(/Path=\/portal;/)
      expect(line).toMatch(/HttpOnly/)
      expect(line).toMatch(/SameSite=lax/i)
    }
  })

  it.each([
    ['a form', `${PAGE}/signoff`, { method: 'POST' }],
    ['a receipt', `${PAGE}/payments/pay-1/file`, {}],
    ['a proxied page', PAGE, { headers: { 'x-forwarded-proto': 'https,https' } }],
  ])('extends the session on %s', async (_label, path, init) => {
    const { forwarded, written } = await visit(path, init)
    expect(written).toHaveLength(2)
    expect(await readWith(forwarded)).not.toBeNull()
  })

  it('leaves a session younger than 5 minutes as it is', async () => {
    vi.setSystemTime(start + 4 * MINUTE)
    const { forwarded, written } = await visit()

    expect(exchanges).toHaveLength(0)
    expect(written).toHaveLength(0)
    expect(await readWith(forwarded)).not.toBeNull()
  })

  it.each(['/portal/verify?engagement=eng-001&token=t', '/portal/expired', '/portal', '/login'])(
    'stays out of %s',
    async (path) => {
      expect((await visit(path)).written).toHaveLength(0)
      expect(exchanges).toHaveLength(0)
    },
  )

  it.each([
    ['the session', PORTAL_COOKIE],
    ['the refresh token', PORTAL_REFRESH_COOKIE],
  ])('needs %s to be there', async (_label, missing) => {
    jar.delete(missing)
    expect((await visit()).written).toHaveLength(0)
    expect(exchanges).toHaveLength(0)
  })

  it('does not bring back a session left idle for more than 14 minutes', async () => {
    vi.setSystemTime(start + 15 * MINUTE)
    const { forwarded, written } = await visit()

    expect(exchanges).toHaveLength(0)
    expect(written).toHaveLength(0)
    expect(await readWith(forwarded)).toBeNull()
  })

  it('gives requests that arrive together the same new pair', async () => {
    const accessToken = await mintToken({ n: 2 })
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    januaAnswer = async () => {
      await held
      return Response.json({ access_token: accessToken, refresh_token: 'refresh-token-two' })
    }
    const browser = new Map(jar)
    const together = [PAGE, `${PAGE}/payments/pay-1/file`, PAGE].map((path) =>
      visit(path, { cookies: browser }),
    )
    await vi.waitFor(() => expect(exchanges.length).toBeGreaterThan(0))
    release()

    for (const { forwarded, written } of await Promise.all(together)) {
      expect(lineFor(written, PORTAL_REFRESH_COOKIE)).toContain('refresh-token-two')
      expect((await readWith(forwarded))?.accessToken).toBe(accessToken)
    }
    expect(exchanges).toHaveLength(1)
  })

  it('lets the session finish its time when Janua refuses the refresh token', async () => {
    januaAnswer = () => Response.json({ detail: 'refused' }, { status: 401 })
    const { forwarded, written } = await visit()

    expect(written).toHaveLength(1)
    expect(lineFor(written, PORTAL_REFRESH_COOKIE)).toMatch(/^phynd-portal-refresh=;.*Max-Age=0/)
    expect(forwarded.has(PORTAL_REFRESH_COOKIE)).toBe(false)
    expect(await readWith(forwarded)).not.toBeNull()
  })

  it.each<[string, Answer]>([
    ['is busy', () => Response.json({}, { status: 429 })],
    ['is down', () => Response.json({}, { status: 503 })],
    ['cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
    ['answers without tokens', () => Response.json({})],
  ])('changes nothing when Janua %s, and tries again', async (_label, answer) => {
    januaAnswer = answer
    const { forwarded, written } = await visit()
    expect(exchanges).toHaveLength(1)
    expect(written).toHaveLength(0)
    expect(forwarded.get(PORTAL_REFRESH_COOKIE)).toBe(REFRESH_TOKEN)
    expect(await readWith(forwarded)).not.toBeNull()

    await answerWith(await mintToken({ n: 2 }))
    expect((await visit()).written).toHaveLength(2)
  })

  it('changes nothing when the new token is for another audience', async () => {
    await answerWith(await mintToken({}, 'another-app'))
    const { forwarded, written } = await visit()
    expect(exchanges).toHaveLength(1)
    expect(written).toHaveLength(0)
    expect(await readWith(forwarded)).not.toBeNull()
  })

  it.each([
    ['another subject', { sub: 'usr-janua-002' }],
    ['another address', { email: 'someone-else@example.com' }],
    ['no address', { email: undefined }],
    ['an unverified address', { email_verified: false }],
  ])('ends the session when the new token names %s', async (_label, claims) => {
    await answerWith(await mintToken(claims))
    const { forwarded, written } = await visit()

    expect(written).toHaveLength(2)
    for (const line of written) expect(line).toMatch(/^phynd-portal-[a-z]+=;.*Max-Age=0/)
    expect(await readWith(forwarded)).toBeNull()
  })

  it.each([
    ['says the address is verified', { email_verified: true }],
    ['writes the address in capitals', { email: 'Client@Example.com' }],
  ])('goes on when the new token %s', async (_label, claims) => {
    const accessToken = await answerWith(await mintToken(claims))
    const { forwarded } = await visit()
    expect(await readWith(forwarded)).toMatchObject({
      email: EMAIL,
      januaUserId: SUBJECT,
      accessToken,
    })
  })

  it('never logs a token or an address', async () => {
    januaAnswer = () => Response.json({ detail: 'refused' }, { status: 401 })
    await visit()
    const logged = vi.mocked(console.warn).mock.calls.flat().map(String).join('\n')
    expect(logged).toContain('refused by Janua')
    expect(logged).not.toContain(REFRESH_TOKEN)
    expect(logged).not.toContain(EMAIL)
  })
})
