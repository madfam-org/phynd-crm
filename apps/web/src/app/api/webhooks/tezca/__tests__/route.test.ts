import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handleWebhook: vi.fn(),
  queueAdd: vi.fn(),
  getByEmail: vi.fn(),
  createContact: vi.fn(),
  createLead: vi.fn(),
  getDefault: vi.fn(),
  getStages: vi.fn(),
  resolveOwner: vi.fn(),
  openFirstContact: vi.fn(),
}))

vi.mock('@/lib/webhooks/handler', () => ({ handleWebhook: mocks.handleWebhook }))
vi.mock('@/lib/webhooks/first-contact', () => ({
  resolveIntakeLeadOwner: mocks.resolveOwner,
  openFirstContactTask: mocks.openFirstContact,
}))
vi.mock('@/lib/federation/clients', () => ({ getCacheManager: () => ({}) }))
vi.mock('@phynd/db', () => ({ getDb: () => ({}) }))
vi.mock('@phynd/config/connections', () => ({
  resolveRedisUrl: () => 'redis://localhost:6379',
}))
vi.mock('@phynd/config/constants', () => ({ DEFAULT_TENANT_ID: 'madfam' }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('bullmq', () => ({
  Queue: class {
    add = mocks.queueAdd
    close = vi.fn()
  },
}))
vi.mock('@phynd/services', () => ({
  ContactsService: class {
    getByEmail = mocks.getByEmail
    create = mocks.createContact
  },
  LeadsService: class {
    create = mocks.createLead
  },
  PipelinesService: class {
    getDefault = mocks.getDefault
    getStages = mocks.getStages
  },
  RedditBotService: class {},
  createServiceContext: () => ({ db: {} }),
}))

import { POST } from '../route'

async function drive(payload: unknown): Promise<void> {
  await POST(new Request('http://localhost/api/webhooks/tezca', { method: 'POST' }))
  const options = mocks.handleWebhook.mock.calls[0]?.[1] as {
    onEvent: (raw: unknown) => Promise<void>
  }
  await options.onEvent(payload)
}

const INTEREST = {
  type: 'interest.created',
  data: { email: 'persona@example.test', feature_key: 'labor' },
}

describe('POST /api/webhooks/tezca: owner and first contact', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
    vi.stubEnv('TEZCA_WEBHOOK_SECRET', 'test-secret')
    mocks.getByEmail.mockResolvedValue(null)
    mocks.createContact.mockResolvedValue({ id: 'contact-1', name: 'persona', ownerId: null })
    mocks.getDefault.mockResolvedValue({ id: 'pipeline-1' })
    mocks.getStages.mockResolvedValue([{ id: 'stage-1' }])
    mocks.createLead.mockResolvedValue({ id: 'lead-1' })
    mocks.resolveOwner.mockResolvedValue('owner-1')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('gives an interest lead an owner and one first-contact task', async () => {
    await drive(INTEREST)
    expect(mocks.createLead).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'tezca_interest:labor', ownerId: 'owner-1' }),
    )
    expect(mocks.openFirstContact).toHaveBeenCalledTimes(1)
    expect(mocks.openFirstContact.mock.calls[0]?.[2]).toMatchObject({
      leadId: 'lead-1',
      ownerId: 'owner-1',
      subject: 'persona',
    })
  })

  it('says in the task that a newsletter subscriber did not ask to be contacted', async () => {
    await drive({ type: 'newsletter.subscribed', data: { email: 'persona@example.test' } })
    expect(mocks.openFirstContact.mock.calls[0]?.[2]?.description).toContain(
      'no pidió que lo contacten',
    )
  })

  it('stores the lead unassigned, with its task, when no owner is configured', async () => {
    mocks.resolveOwner.mockResolvedValue(null)
    await drive(INTEREST)
    expect(mocks.createLead).toHaveBeenCalledWith(expect.objectContaining({ ownerId: null }))
    expect(mocks.openFirstContact.mock.calls[0]?.[2]).toMatchObject({ ownerId: null })
  })
})
