import { AutomaticSignIn } from '@/app/(auth)/login/automatic-sign-in'
import LoginPage from '@/app/(auth)/login/page'
import { DEMO_COOKIE_NAME } from '@/lib/demo'
import { CANONICAL_PHYND_APP_HOST } from '@/lib/http/app-host'
import middleware from '@/middleware'
import { type NextFetchEvent, NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: new Set<string>(),
  signIn: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  auth: (handler: unknown) => handler,
  signIn: fixture.signIn,
}))
vi.mock('@/lib/portal/refresh', () => ({ refreshPortalSession: async () => [] }))
vi.mock('next/headers', () => ({
  headers: async () => fixture.headers,
  cookies: async () => fixture.cookies,
}))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`Redirect to ${path}`)
  },
}))
// Exercise the generic application host as an active deployment.
vi.mock('@/lib/http/app-host', async (load) => ({
  ...(await load<typeof import('@/lib/http/app-host')>()),
  getDormantClientHostRedirect: () => null,
}))

async function visit(path: string, signedIn = false) {
  const request = new NextRequest(new URL(path, `https://${CANONICAL_PHYND_APP_HOST}`), {
    headers: fixture.headers,
  })
  if (signedIn) Object.assign(request, { auth: { user: { id: 'reader' } } })
  const response = (await middleware(request, {} as NextFetchEvent)) as Response
  const location = response.headers.get('location')
  return location ? new URL(location).pathname + new URL(location).search : null
}

const renderLogin = (params: Record<string, string | undefined> = { sso: '1' }) =>
  LoginPage({ searchParams: Promise.resolve(params) })

describe('staff entry', () => {
  beforeEach(() => {
    fixture.headers = new Headers({ host: CANONICAL_PHYND_APP_HOST, 'x-forwarded-proto': 'https' })
    fixture.cookies.clear()
    fixture.signIn.mockReset()
    vi.stubEnv('AUTH_JANUA_ISSUER', 'https://identity.example.test')
    vi.stubEnv('AUTH_JANUA_CLIENT_ID', 'fixture')
    vi.stubEnv('AUTH_JANUA_CLIENT_SECRET', 'fixture')
  })

  afterEach(() => vi.unstubAllEnvs())

  it('keeps the direct app, verified session and speculative paths distinct', async () => {
    expect(await visit('/')).toBe('/login')
    expect(await visit('/?sso=1', true)).toBe('/overview')
    expect(await visit('/?sso=1')).toBe('/login?sso=1')
    expect(await visit('/?sso=1&next=/demo')).toBe('/login')
    fixture.headers.set('purpose', 'prefetch')
    expect(await visit('/?sso=1')).toBe('/login')
    expect(fixture.signIn).not.toHaveBeenCalled()
  })

  it('ignores the demo cookie on entry and after a lost session without disabling the demo', async () => {
    vi.stubEnv('PHYND_DEMO_ENABLED', 'true')
    fixture.headers.set('cookie', `${DEMO_COOKIE_NAME}=${crypto.randomUUID()}`)
    expect(await visit('/?sso=1')).toBe('/login?sso=1')
    expect(await visit('/')).toBe('/login')
    expect(await visit('/overview')).toBeNull()
    expect(await visit('/demo')).toBeNull()
  })

  it('does not start a sign-in during rendering and fixes the action return to the root', async () => {
    const page = await renderLogin()
    expect(page.type).toBe(AutomaticSignIn)
    const html = renderToStaticMarkup(page)
    expect(html).toContain('Opening the CRM')
    expect(html).not.toContain('Sign in with Janua')
    expect(fixture.signIn).not.toHaveBeenCalled()
    const authorization = new URL('https://identity.example.test/authorize?response_type=code')
    authorization.searchParams.set(
      'redirect_uri',
      `https://${CANONICAL_PHYND_APP_HOST}/api/auth/callback/janua`,
    )
    fixture.signIn.mockResolvedValueOnce(authorization.href)
    await expect(page.props.action()).rejects.toThrow(`Redirect to ${authorization.href}`)
    expect(fixture.signIn).toHaveBeenCalledExactlyOnceWith('janua', {
      redirect: false,
      redirectTo: '/',
    })
  })

  it('stops on a provider failure at ordinary recovery', async () => {
    const page = await renderLogin()
    fixture.signIn.mockRejectedValueOnce(new Error('unavailable'))
    await expect(page.props.action()).rejects.toThrow('Redirect to /login?error=Configuration')
    fixture.signIn.mockResolvedValueOnce(
      'https://crm.example.test/api/auth/error?error=Configuration',
    )
    await expect(page.props.action()).rejects.toThrow('Redirect to /login?error=Configuration')
    const recovery = await renderLogin({ error: 'Configuration' })
    expect(recovery.type).not.toBe(AutomaticSignIn)
    expect(renderToStaticMarkup(recovery)).toContain('role="alert"')
    expect(fixture.signIn).toHaveBeenCalledTimes(2)
  })

  it('does not overwrite a flow started after the page arrived', async () => {
    const page = await renderLogin()
    fixture.cookies.add('__Secure-authjs.nonce')
    await expect(page.props.action()).rejects.toThrow('Redirect to /login')
    expect(fixture.signIn).not.toHaveBeenCalled()
  })

  it('stops when the authorization request would send the callback to another app', async () => {
    const page = await renderLogin()
    const authorization = new URL('https://identity.example.test/authorize?response_type=code')
    authorization.searchParams.set(
      'redirect_uri',
      'https://other.example.test/api/auth/callback/janua',
    )
    fixture.signIn.mockResolvedValueOnce(authorization.href)
    await expect(page.props.action()).rejects.toThrow('Redirect to /login?error=Configuration')
  })

  it('keeps interactive sign-in for ordinary links, errors, pending flows and other hosts', async () => {
    for (const params of [{}, { sso: '1', next: '/demo' }, { sso: '1', error: 'AccessDenied' }]) {
      expect((await renderLogin(params)).type).not.toBe(AutomaticSignIn)
    }
    fixture.cookies.add('__Secure-authjs.pkce.code_verifier')
    expect((await renderLogin()).type).not.toBe(AutomaticSignIn)
    fixture.cookies.clear()
    fixture.headers.set('sec-fetch-dest', 'iframe')
    expect((await renderLogin()).type).not.toBe(AutomaticSignIn)
    fixture.headers.delete('sec-fetch-dest')
    fixture.headers.set('x-forwarded-proto', 'http')
    expect((await renderLogin()).type).not.toBe(AutomaticSignIn)
    fixture.headers.set('x-forwarded-proto', 'https')
    fixture.headers.set('host', 'other.example.test')
    expect((await renderLogin()).type).not.toBe(AutomaticSignIn)
    fixture.headers.set('host', CANONICAL_PHYND_APP_HOST)
    vi.stubEnv('AUTH_JANUA_CLIENT_SECRET', '')
    expect((await renderLogin()).type).not.toBe(AutomaticSignIn)
    expect(fixture.signIn).not.toHaveBeenCalled()
  })
})
