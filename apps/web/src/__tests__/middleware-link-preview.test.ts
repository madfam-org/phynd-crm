/**
 * The link-preview picture must answer an anonymous request. Before this, the
 * middleware sent `/og-image.png` to the staff login, so a shared link to the
 * landing showed no picture.
 */
import { NextRequest } from 'next/server'
import type { NextFetchEvent } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

// No session: the wrapper hands the request to the real callback as it came.
vi.mock('@/lib/auth', () => ({ auth: (handler: unknown) => handler }))
vi.mock('@/lib/portal/refresh', () => ({ refreshPortalSession: async () => [] }))

import middleware from '@/middleware'

async function anonymousGet(path: string) {
  const request = new NextRequest(`https://phynd.app${path}`, { headers: { host: 'phynd.app' } })
  const response = await middleware(request, {} as NextFetchEvent)
  return response as Response
}

describe('anonymous request for the link-preview picture', () => {
  it('is served, not redirected to the login', async () => {
    const response = await anonymousGet('/og-image.png')

    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
  })

  it.each(['/og-image.png.bak', '/private.png', '/og-image.png/x'])(
    'still sends %s to the login',
    async (path) => {
      const response = await anonymousGet(path)

      expect(response.status).toBe(307)
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/login')
    },
  )
})
