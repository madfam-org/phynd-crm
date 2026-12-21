/**
 * The lead owner rule at the tRPC layer: only an admin or a manager changes a
 * lead's owner; a sales_rep asks for a transfer; a viewer can do neither; an
 * admin or a manager decides. Every write path to `leads.owner_id` a staff
 * session can reach is covered (update, create, moveToStage, bulkUpdateStatus).
 */
import { LeadTransfersService, UsersService } from '@phynd/services'
import type { ServiceContext } from '@phynd/services/context'
import type { AuthContext } from '@phynd/types/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@phynd/config/features', () => ({ isFeatureEnabled: vi.fn().mockReturnValue(false) }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { appRouter } from '../router'
import { createCallerFactory } from '../trpc'

const createCaller = createCallerFactory(appRouter)

// Invented ids.
const LEAD = '00000000-0000-4000-8000-000000000011'
const OWNER_A = '00000000-0000-4000-8000-0000000000a1'
const OWNER_B = '00000000-0000-4000-8000-0000000000b1'
const REQUEST = '00000000-0000-4000-8000-0000000000d1'
const PIPELINE = '00000000-0000-4000-8000-0000000000e1'
const STAGE = '00000000-0000-4000-8000-0000000000e2'

type Role = 'admin' | 'manager' | 'sales_rep' | 'viewer'

/** A mock database whose every query answers `rows`; `set`/`values` record writes. */
function context(role: Role | null, rows: unknown[] = []) {
  const qb: Record<string, unknown> & { _result: unknown[] } = { _result: rows }
  for (const m of [
    'delete',
    'from',
    'groupBy',
    'innerJoin',
    'insert',
    'leftJoin',
    'limit',
    'offset',
    'onConflictDoNothing',
    'orderBy',
    'returning',
    'select',
    'set',
    'update',
    'values',
    'where',
  ]) {
    qb[m] = vi.fn(() => qb)
  }
  Object.defineProperty(qb, 'then', {
    value: (resolve: (v: unknown) => void) => Promise.resolve(qb._result).then(resolve),
    configurable: true,
  })
  const db = {
    delete: vi.fn(() => qb),
    insert: vi.fn(() => qb),
    select: vi.fn(() => qb),
    update: vi.fn(() => qb),
    transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(db)),
  }
  const auth: AuthContext = {
    userId: 'janua-sub',
    januaSub: 'janua-sub',
    crmUserId: OWNER_B,
    tenantId: 'madfam',
    roles: role ? [role] : [],
    scopes: [],
    accessToken: '',
  }
  const ctx: ServiceContext = {
    auth,
    cache: {
      get: vi.fn(),
      set: vi.fn(),
      invalidate: vi.fn(),
    } as unknown as ServiceContext['cache'],
    db: db as unknown as ServiceContext['db'],
    tenantId: 'madfam',
  }
  return { caller: createCaller(ctx), qb }
}

const lead = (ownerId: string | null) => ({
  id: LEAD,
  ownerId,
  source: 'web',
  status: 'new',
  pipelineId: PIPELINE,
  stageId: STAGE,
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('leads: owner writes', () => {
  it.each<Role | null>(['sales_rep', 'viewer', null])(
    'update answers FORBIDDEN to a %s session giving the lead another owner',
    async (role) => {
      const { caller, qb } = context(role, [lead(OWNER_A)])
      await expect(caller.leads.update({ id: LEAD, ownerId: OWNER_B })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect(qb.set).not.toHaveBeenCalled()
    },
  )

  it.each<Role>(['manager', 'admin'])('update lets a %s reassign the lead', async (role) => {
    const { caller, qb } = context(role, [lead(OWNER_A)])
    await caller.leads.update({ id: LEAD, ownerId: OWNER_B })
    expect(qb.set).toHaveBeenCalledWith({ ownerId: OWNER_B })
  })

  it.each<Role>(['sales_rep', 'viewer'])(
    'update still lets a %s change status and score',
    async (role) => {
      const { caller, qb } = context(role, [lead(OWNER_A)])
      await caller.leads.update({ id: LEAD, status: 'contacted', score: 30 })
      expect(qb.set).toHaveBeenCalledWith({ status: 'contacted', score: 30 })
    },
  )

  it('create never takes an owner from a staff session (the input has no owner)', async () => {
    const { caller, qb } = context('sales_rep', [lead(null)])
    await caller.leads.create({
      pipelineId: PIPELINE,
      stageId: STAGE,
      // Not part of the input: dropped before the service.
      ...({ ownerId: OWNER_A } as object),
    })
    const written = (qb.values as ReturnType<typeof vi.fn>).mock.calls.map(([v]) => v)
    expect(written.some((v) => v && typeof v === 'object' && 'ownerId' in v)).toBe(false)
  })

  it('moveToStage and bulkUpdateStatus never write an owner', async () => {
    const { caller, qb } = context('sales_rep', [lead(OWNER_A)])
    await caller.leads.moveToStage({ id: LEAD, stageId: STAGE })
    await caller.leads.bulkUpdateStatus({ ids: [LEAD], status: 'contacted' })
    const sets = (qb.set as ReturnType<typeof vi.fn>).mock.calls.map(([v]) => v)
    expect(sets).toEqual([{ stageId: STAGE }, { status: 'contacted' }])
  })
})

describe('leadTransfers: who may do what', () => {
  it('a sales_rep may request; a viewer, a manager and an admin may not', async () => {
    const request = vi
      .spyOn(LeadTransfersService.prototype, 'request')
      .mockResolvedValue({} as never)
    const input = { leadId: LEAD, reason: 'Conozco a la empresa' }

    await context('sales_rep').caller.leadTransfers.request(input)
    expect(request).toHaveBeenCalledWith(input)

    for (const role of ['viewer', 'manager', 'admin', null] as const) {
      await expect(context(role).caller.leadTransfers.request(input)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('a request needs a reason of at most 500 characters', async () => {
    const { caller } = context('sales_rep')
    await expect(
      caller.leadTransfers.request({ leadId: LEAD, reason: '  ' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      caller.leadTransfers.request({ leadId: LEAD, reason: 'x'.repeat(501) }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('only an admin or a manager lists, approves and declines', async () => {
    vi.spyOn(LeadTransfersService.prototype, 'listPending').mockResolvedValue([])
    const approve = vi
      .spyOn(LeadTransfersService.prototype, 'approve')
      .mockResolvedValue({} as never)
    const decline = vi
      .spyOn(LeadTransfersService.prototype, 'decline')
      .mockResolvedValue({} as never)

    for (const role of ['manager', 'admin'] as const) {
      const { caller } = context(role)
      await expect(caller.leadTransfers.listPending()).resolves.toEqual([])
      await caller.leadTransfers.approve({ id: REQUEST })
      await caller.leadTransfers.decline({ id: REQUEST, reason: 'Ya tiene responsable' })
    }
    expect(approve).toHaveBeenCalledTimes(2)
    expect(decline).toHaveBeenCalledWith(REQUEST, 'Ya tiene responsable')

    for (const role of ['sales_rep', 'viewer', null] as const) {
      const { caller } = context(role)
      for (const call of [
        () => caller.leadTransfers.listPending(),
        () => caller.leadTransfers.approve({ id: REQUEST }),
        () => caller.leadTransfers.decline({ id: REQUEST, reason: 'No' }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
    }
    expect(approve).toHaveBeenCalledTimes(2)
  })

  it('maps a refusal from the service (cancel by someone else) to FORBIDDEN', async () => {
    const { caller, qb } = context('sales_rep')
    // No row updated, then the request belongs to someone else.
    let reads = 0
    Object.defineProperty(qb, 'then', {
      value: (resolve: (v: unknown) => void) =>
        Promise.resolve(reads++ === 0 ? [] : [{ id: REQUEST, requestedBy: OWNER_A }]).then(resolve),
    })
    await expect(caller.leadTransfers.cancel({ id: REQUEST })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})

describe('users: what a screen may show', () => {
  it.each([
    ['manager', { assign: true, requestTransfer: false, decideTransfers: true }],
    ['admin', { assign: true, requestTransfer: false, decideTransfers: true }],
    ['sales_rep', { assign: false, requestTransfer: true, decideTransfers: false }],
    ['viewer', { assign: false, requestTransfer: false, decideTransfers: false }],
  ] as const)('me tells a %s what it may do with a lead owner', async (role, leadOwner) => {
    await expect(context(role).caller.users.me()).resolves.toMatchObject({
      roles: [role],
      leadOwner,
    })
  })

  it('directory gives any staff member ids and names (users.list stays admin-only)', async () => {
    vi.spyOn(UsersService.prototype, 'directory').mockResolvedValue([{ id: OWNER_A, name: 'A' }])
    for (const role of ['manager', 'sales_rep', 'viewer'] as const) {
      await expect(context(role).caller.users.directory()).resolves.toEqual([
        { id: OWNER_A, name: 'A' },
      ])
    }
    await expect(context('manager').caller.users.list()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})
