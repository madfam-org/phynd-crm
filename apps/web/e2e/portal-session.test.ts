import { mock } from 'node:test'
import { type BrowserContext, type Page, expect, test } from '@playwright/test'
import { encode } from 'next-auth/jwt'

// A client's portal session on a real server: the middleware extends it, and
// both the page behind it and the browser get the extended one.
//
// The session starts with an access token nobody can verify, so the page only
// recognises the client if it reads the extended session. The engagement does
// not exist: a recognised client is told so, anyone else is sent to
// /portal/expired. Pages stream, so the text says which, not the status.

const SESSION = 'phynd-portal-session'
const REFRESH = 'phynd-portal-refresh'
const PAGE = '/portal/e2e-no-such-engagement'
const MINUTE = 60 * 1000

async function openSession(context: BrowserContext, minutesAgo: number, refreshToken: string) {
  const now = Date.now()
  mock.timers.enable({ apis: ['Date'], now: now - minutesAgo * MINUTE })
  const sealed = await encode({
    token: {
      engagementId: 'e2e-no-such-engagement',
      email: 'client@example.com',
      januaUserId: 'janua-e2e-user',
      accessToken: 'e2e-access-token',
      expiresAt: now + 60 * MINUTE,
    },
    secret: process.env.AUTH_SECRET ?? 'e2e-test-secret-minimum-16',
    salt: SESSION,
    maxAge: 14 * 60,
  }).finally(() => mock.timers.reset())
  const cookie = { domain: 'localhost', path: '/portal', httpOnly: true, sameSite: 'Lax' as const }
  await context.addCookies([
    { ...cookie, name: SESSION, value: sealed },
    { ...cookie, name: REFRESH, value: refreshToken },
  ])
  return sealed
}

async function portalCookies(context: BrowserContext) {
  const all = await context.cookies(`http://localhost:3000${PAGE}`)
  const value = (name: string) => all.find((cookie) => cookie.name === name)?.value
  return { session: value(SESSION), refresh: value(REFRESH) }
}

async function expectRecognised(page: Page) {
  await page.goto(PAGE)
  await expect(page.getByRole('heading', { name: 'No encontramos el proyecto' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`))
}

test.describe('Client portal session', () => {
  test('is extended for the page and kept by the browser', async ({ page, context }) => {
    const first = await openSession(context, 6, 'e2e-refresh-token')

    await expectRecognised(page)
    const extended = await portalCookies(context)
    expect(extended.refresh).toBe('e2e-refresh-token-rotated')
    expect(extended.session).toBeTruthy()
    expect(extended.session).not.toBe(first)

    // The next visit reads what the browser kept, and is too soon to extend again.
    await expectRecognised(page)
    expect(await portalCookies(context)).toEqual(extended)
  })

  test('is extended for a form', async ({ context }) => {
    await openSession(context, 6, 'e2e-refresh-token')
    const response = await context.request.post(`${PAGE}/signoff`, {
      form: { artifactId: 'none' },
      maxRedirects: 0,
    })
    // Recognised, and then refused because the engagement is not theirs.
    expect(response.headers().location).toContain('reason=email-mismatch')
    expect((await portalCookies(context)).refresh).toBe('e2e-refresh-token-rotated')
  })

  test('is not extended when the refresh token is refused', async ({ page, context }) => {
    const first = await openSession(context, 6, 'e2e-refresh-token-refused')
    await page.goto(PAGE)
    await expect(page).toHaveURL(/\/portal\/expired\?reason=no-session$/)
    expect(await portalCookies(context)).toEqual({ session: first, refresh: undefined })
  })
})
