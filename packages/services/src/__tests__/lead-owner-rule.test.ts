/**
 * Who may set or change a lead's owner: an admin or a manager; a sales_rep, a
 * viewer or a session with no role may not (they ask for a transfer). Every
 * principal that is not a staff session (intake webhooks, the worker, the
 * census consumer, service and machine clients) keeps assigning as before.
 */
import type { AuthContext } from '@phynd/types/auth'
import {
  mayAssignLeadOwner,
  mayDecideLeadTransfer,
  mayRequestLeadTransfer,
} from '@phynd/types/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('@phynd/logging', () => ({ createLogger: () => logger }))
vi.mock('@phynd/config/features', () => ({ isFeatureEnabled: vi.fn().mockReturnValue(false) }))

import { ForbiddenError } from '../errors'
import { LEAD_OWNER_FORBIDDEN_MESSAGE } from '../leads/lead-owner'
import { LeadsService } from '../leads/leads.service'
import { createTestContext, makeLead } from './helpers'

type Ctx = ReturnType<typeof createTestContext>

const OWNER_A = '00000000-0000-4000-8000-00000000000a'
const OWNER_B = '00000000-0000-4000-8000-00000000000b'

/** A signed-in staff session whose CRM user holds `role` (roles: [] = no role). */
function staff(role?: string): Partial<AuthContext> {
  return {
    userId: 'janua-sub-1',
    januaSub: 'janua-sub-1',
    crmUserId: OWNER_B,
    roles: role ? [role] : [],
    scopes: [],
  }
}

/** Answers the next awaited queries, in order, with these results. */
function queue(ctx: Ctx, ...results: unknown[]): void {
  for (const result of results) {
    ctx.mockDb._qb.then.mockImplementationOnce((resolve: (value: unknown) => unknown) =>
      Promise.resolve(result).then(resolve),
    )
  }
}

function ownerChangeRecords() {
  return logger.info.mock.calls
    .map(([fields]) => fields as Record<string, unknown>)
    .filter((fields) => fields?.event === 'leads.owner_change')
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('mayAssignLeadOwner', () => {
  it.each([
    ['admin', true],
    ['manager', true],
    ['sales_rep', false],
    ['viewer', false],
  ])('a staff session with role %s: %s', (role, allowed) => {
    expect(mayAssignLeadOwner({ roles: [role], januaSub: 'sub' })).toBe(allowed)
  })

  it('refuses an unlinked break-glass session (signed in, no role)', () => {
    expect(mayAssignLeadOwner({ roles: [], januaSub: 'sub' })).toBe(false)
  })

  it('refuses a staff role even without a Janua subject', () => {
    expect(mayAssignLeadOwner({ roles: ['sales_rep'] })).toBe(false)
    expect(mayAssignLeadOwner({ roles: ['viewer'] })).toBe(false)
  })

  it.each([
    ['an intake webhook (lead-intake, Avala, Nauta, census)', ['service']],
    ['a webhook that runs as admin (ceq, Tezca, Fortuna, Janua)', ['admin']],
    ['the worker', ['system']],
    ['a machine or MCP client', ['service']],
    ['the demo and dev sessions', ['admin']],
  ])('keeps %s assigning owners', (_name, roles) => {
    expect(mayAssignLeadOwner({ roles })).toBe(true)
  })

  it('only a sales_rep requests a transfer; only an admin or a manager decides one', () => {
    expect(mayRequestLeadTransfer({ roles: ['sales_rep'] })).toBe(true)
    for (const role of ['viewer', 'manager', 'admin']) {
      expect(mayRequestLeadTransfer({ roles: [role] })).toBe(false)
    }
    expect(mayDecideLeadTransfer({ roles: ['manager'] })).toBe(true)
    expect(mayDecideLeadTransfer({ roles: ['admin'] })).toBe(true)
    for (const role of ['sales_rep', 'viewer', 'service', 'system']) {
      expect(mayDecideLeadTransfer({ roles: [role] })).toBe(false)
    }
  })
})

describe('LeadsService.update: owner changes', () => {
  it.each(['sales_rep', 'viewer', undefined])(
    'refuses a new owner from a %s session and writes nothing',
    async (role) => {
      const ctx = createTestContext([], { auth: staff(role) })
      queue(ctx, [makeLead({ ownerId: OWNER_A })])

      await expect(new LeadsService(ctx).update('lead-001', { ownerId: OWNER_B })).rejects.toThrow(
        new ForbiddenError(LEAD_OWNER_FORBIDDEN_MESSAGE),
      )
      expect(ctx.mockDb.update).not.toHaveBeenCalled()
      expect(ctx.mockDb.insert).not.toHaveBeenCalled()
      expect(ownerChangeRecords()).toEqual([])
    },
  )

  it('refuses a sales_rep giving an unowned lead an owner', async () => {
    const ctx = createTestContext([], { auth: staff('sales_rep') })
    queue(ctx, [makeLead({ ownerId: null })])

    await expect(new LeadsService(ctx).update('lead-001', { ownerId: OWNER_B })).rejects.toThrow(
      ForbiddenError,
    )
  })

  it('lets a sales_rep save the same owner and other fields', async () => {
    const ctx = createTestContext([], { auth: staff('sales_rep') })
    const lead = makeLead({ ownerId: OWNER_A, status: 'contacted' })
    queue(ctx, [makeLead({ ownerId: OWNER_A })], [lead])

    await expect(
      new LeadsService(ctx).update('lead-001', { ownerId: OWNER_A, status: 'contacted' }),
    ).resolves.toEqual(lead)
    expect(ownerChangeRecords()).toEqual([])
  })

  it('lets a sales_rep and a viewer change status and score without an owner', async () => {
    for (const role of ['sales_rep', 'viewer']) {
      const ctx = createTestContext([makeLead({ status: 'qualified' })], { auth: staff(role) })
      await new LeadsService(ctx).update('lead-001', { status: 'qualified', score: 40 })
      expect(ctx.mockDb._qb.set).toHaveBeenCalledWith({ status: 'qualified', score: 40 })
    }
  })

  it.each(['manager', 'admin'])(
    'lets a %s reassign, records who, from whom and to whom, and notifies the new owner',
    async (role) => {
      const ctx = createTestContext([], { auth: staff(role) })
      const moved = makeLead({ ownerId: OWNER_B, source: 'avala' })
      queue(ctx, [makeLead({ ownerId: OWNER_A })], [moved], [{ id: 'notification-1' }])

      await expect(new LeadsService(ctx).update('lead-001', { ownerId: OWNER_B })).resolves.toEqual(
        moved,
      )
      expect(ctx.mockDb._qb.set).toHaveBeenCalledWith({ ownerId: OWNER_B })
      expect(ownerChangeRecords()).toEqual([
        expect.objectContaining({
          actor: OWNER_B,
          leadId: 'lead-001',
          fromOwnerId: OWNER_A,
          toOwnerId: OWNER_B,
          via: 'direct',
        }),
      ])
      expect(ctx.mockDb._qb.values).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: OWNER_B,
          type: 'owner_assignment',
          entityId: 'lead-001',
        }),
      )
    },
  )
})

describe('LeadsService.create: an owner from the start', () => {
  const lead = { pipelineId: 'pipeline-001', stageId: 'stage-001', source: 'web' }

  it.each(['sales_rep', 'viewer'])('refuses an owner from a %s session', async (role) => {
    const ctx = createTestContext([], { auth: staff(role) })
    await expect(new LeadsService(ctx).create({ ...lead, ownerId: OWNER_A })).rejects.toThrow(
      ForbiddenError,
    )
    expect(ctx.mockDb.insert).not.toHaveBeenCalled()
  })

  it('lets a sales_rep create a lead without an owner', async () => {
    const ctx = createTestContext([makeLead()], { auth: staff('sales_rep') })
    await expect(new LeadsService(ctx).create(lead)).resolves.toMatchObject({ id: 'lead-001' })
  })

  it.each([
    ['an intake webhook', { userId: 'service:lead-intake', roles: ['service'] }],
    ['a webhook running as admin', { userId: 'service:tezca', roles: ['admin'] }],
    ['the worker', { userId: 'system', roles: ['system'] }],
  ])('keeps %s creating leads with the system owner', async (_name, auth) => {
    const ctx = createTestContext([], { auth })
    queue(ctx, [makeLead({ ownerId: OWNER_A })], [], [{ id: 'notification-1' }])

    await new LeadsService(ctx).create({ ...lead, ownerId: OWNER_A })

    expect(ctx.mockDb._qb.values).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: OWNER_A }),
    )
    expect(ownerChangeRecords()).toEqual([
      expect.objectContaining({ fromOwnerId: null, toOwnerId: OWNER_A, via: 'created' }),
    ])
  })
})
