import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Janua sends `user.created` for every password sign-up, whichever product the
// person came from. People who learn through an organisation stay out of the
// CRM (owner ruling AVC-2, 2026-12-30) and the event does not say who they
// are, so this route may link an account to a contact but never create one.
//
// The signature check and the handler are the real ones; only the rate
// limiter, the cache and the contacts service are replaced.
// ---------------------------------------------------------------------------

const SECRET = 'test-janua-secret'

vi.mock('@/lib/webhooks/rate-limiter', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 99 })),
}))

vi.mock('@/lib/federation/clients', () => ({
  getCacheManager: vi.fn(() => ({ invalidate: vi.fn() })),
}))

vi.mock('@phynd/db', () => ({
  getDb: vi.fn(() => ({})),
}))

const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => mockLog,
}))

const mockGetByJanuaId = vi.fn()
const mockGetByEmail = vi.fn()
const mockUpdate = vi.fn()
const mockCreate = vi.fn()

vi.mock('@phynd/services', () => ({
  ContactsService: class MockContactsService {
    getByJanuaId = mockGetByJanuaId
    getByEmail = mockGetByEmail
    update = mockUpdate
    create = mockCreate
  },
  createServiceContext: vi.fn(() => ({})),
}))

const NEW_USER = {
  id: 'janua-user-1',
  email: 'persona@example.com',
  first_name: 'Persona',
  last_name: 'Ejemplo',
  username: 'persona-ejemplo',
}

async function send(payload: unknown, signature?: string) {
  const body = JSON.stringify(payload)
  const { POST } = await import('../route')
  return POST(
    new Request('http://localhost/api/webhooks/janua', {
      method: 'POST',
      headers: {
        'x-webhook-signature': signature ?? createHmac('sha256', SECRET).update(body).digest('hex'),
      },
      body,
    }),
  )
}

describe('POST /api/webhooks/janua', () => {
  beforeEach(() => {
    vi.stubEnv('JANUA_WEBHOOK_SECRET', SECRET)
    mockGetByJanuaId.mockResolvedValue(null)
    mockGetByEmail.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetAllMocks()
  })

  it('creates no contact for a new account the CRM does not know', async () => {
    const res = await send({ type: 'user.created', data: NEW_USER })

    expect(res.status).toBe(200)
    expect(mockGetByEmail).toHaveBeenCalledWith(NEW_USER.email)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('writes nothing about that person to the log', async () => {
    await send({ type: 'user.created', data: NEW_USER })
    await send({ type: 'user.created', data: { ...NEW_USER, id: undefined } })

    const logged = JSON.stringify(
      [mockLog.info, mockLog.warn, mockLog.error].map((log) => log.mock.calls),
    )
    expect(logged).toContain('none created')
    for (const value of Object.values(NEW_USER)) expect(logged).not.toContain(value)
  })

  it('links the account to a contact the CRM already has, and changes nothing else on it', async () => {
    mockGetByEmail.mockResolvedValue({ id: 'contact-1', email: NEW_USER.email })

    const res = await send({ type: 'user.created', data: NEW_USER })

    expect(res.status).toBe(200)
    expect(mockUpdate).toHaveBeenCalledTimes(1)
    expect(mockUpdate).toHaveBeenCalledWith('contact-1', { externalJanuaId: NEW_USER.id })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('leaves an account that is already linked alone', async () => {
    mockGetByJanuaId.mockResolvedValue({ id: 'contact-1' })

    await send({ type: 'user.created', data: NEW_USER })

    expect(mockGetByEmail).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('touches no contact on any other event', async () => {
    const res = await send({ type: 'user.updated', user_id: NEW_USER.id, data: NEW_USER })

    expect(res.status).toBe(200)
    expect(mockGetByJanuaId).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('refuses a request with a wrong signature before reading any contact', async () => {
    const res = await send({ type: 'user.created', data: NEW_USER }, 'f'.repeat(64))

    expect(res.status).toBe(401)
    expect(mockGetByJanuaId).not.toHaveBeenCalled()
  })

  it('answers 503 when the secret is not configured', async () => {
    vi.stubEnv('JANUA_WEBHOOK_SECRET', '')

    expect((await send({ type: 'user.created', data: NEW_USER })).status).toBe(503)
    expect(mockGetByJanuaId).not.toHaveBeenCalled()
  })
})
