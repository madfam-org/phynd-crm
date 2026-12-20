import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

const mocks = vi.hoisted(() => ({ createActivity: vi.fn(), resolveOwner: vi.fn() }))
vi.mock('../activities/activities.service', () => ({
  ActivitiesService: vi.fn().mockImplementation(() => ({ create: mocks.createActivity })),
}))
vi.mock('../tasks/system-task-owner', () => ({
  resolveSystemTaskOwner: (...args: unknown[]) => mocks.resolveOwner(...args),
}))

import { leads } from '@phynd/db/schema'
import { ReferralService } from '../referrals/referrals.service'
import { createTestContext } from './helpers'

const CODE = {
  id: 'code-1',
  code: 'DHN-TEST',
  ownerJanuaId: 'janua-referrer',
  isActive: true,
  expiresAt: null,
  maxUses: null,
  currentUses: 0,
}

/** Applies a referral; `existingContact` is the row found by email, if any. */
async function apply(existingContact?: Record<string, unknown>) {
  const ctx = createTestContext()
  const qb = ctx.mockDb._qb
  const results: unknown[][] = [
    [CODE], // code lookup
    [], // usage counter
    existingContact ? [existingContact] : [],
    ...(existingContact ? [] : [[{ id: 'contact-new' }]]),
    [{ id: 'pipeline-1' }],
    [{ id: 'stage-1' }],
    [{ id: 'lead-1' }],
    [], // referral campaign
    [{ id: 'conversion-1' }],
    [{ id: 'referral-1' }],
  ]
  qb.then.mockImplementation((resolve: (v: unknown) => void) =>
    Promise.resolve(results.shift() ?? []).then(resolve),
  )
  const referral = await new ReferralService(ctx).applyReferral(
    'DHN-TEST',
    'referida@example.test',
    'Persona Referida',
    'dhanam',
    'karafiel',
  )
  const leadInsert = ctx.mockDb.insert.mock.calls.findIndex(([table]) => table === leads)
  return { referral, lead: qb.values.mock.calls[leadInsert]?.[0] }
}

describe('ReferralService.applyReferral: owner and first contact', () => {
  beforeEach(() => {
    mocks.createActivity.mockReset().mockResolvedValue({ id: 'activity-1' })
    mocks.resolveOwner.mockReset().mockResolvedValue('owner-1')
  })

  it('gives the lead an owner and one first-contact task with the same owner', async () => {
    const { lead } = await apply()
    expect(lead).toMatchObject({ source: 'referral', ownerId: 'owner-1' })
    expect(mocks.createActivity).toHaveBeenCalledTimes(1)
    expect(mocks.createActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'task',
        title: 'Primer contacto: Persona Referida',
        entityType: 'lead',
        entityId: 'lead-1',
        ownerId: 'owner-1',
        dueAt: expect.any(Date),
      }),
    )
  })

  it("passes the existing contact's owner to the owner rule", async () => {
    await apply({ id: 'contact-1', ownerId: 'owner-of-contact' })
    expect(mocks.resolveOwner.mock.calls[0]?.[2]).toMatchObject({
      contactOwnerId: 'owner-of-contact',
    })
  })

  it('keeps the referral when the task cannot be written', async () => {
    mocks.createActivity.mockRejectedValue(new Error('constraint'))
    const { referral } = await apply()
    expect(referral).toEqual({ id: 'referral-1' })
  })
})
