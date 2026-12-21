/**
 * The transfer request lifecycle with a mock database: request, cancel,
 * approve, decline, and what each records and notifies. The database's own
 * guarantees (one pending request per lead, the approval and the owner change
 * committing together) are tested on Postgres in
 * lead-transfers-postgres.integration.test.ts.
 */
import type { AuthContext } from '@phynd/types/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('@phynd/logging', () => ({ createLogger: () => logger }))

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors'
import { LEAD_TRANSFER_STALE_MESSAGE, LeadTransfersService } from '../leads/lead-transfers.service'
import { createTestContext } from './helpers'

type Ctx = ReturnType<typeof createTestContext>

// Invented ids; no person or client.
const LEAD = '00000000-0000-4000-8000-000000000011'
const MANAGER = '00000000-0000-4000-8000-0000000000a1'
const REP = '00000000-0000-4000-8000-0000000000b1'
const OTHER_REP = '00000000-0000-4000-8000-0000000000c1'
const REQUEST = '00000000-0000-4000-8000-0000000000d1'

function session(crmUserId: string, role: string): Partial<AuthContext> {
  return { userId: `sub-${role}`, januaSub: `sub-${role}`, crmUserId, roles: [role], scopes: [] }
}

function context(crmUserId: string, role: string): Ctx {
  return createTestContext([], { auth: session(crmUserId, role) })
}

/** Answers the next awaited queries, in order, with these results. */
function queue(ctx: Ctx, ...results: unknown[]): void {
  for (const result of results) {
    ctx.mockDb._qb.then.mockImplementationOnce((resolve: (value: unknown) => unknown) =>
      Promise.resolve(result).then(resolve),
    )
  }
}

/** The next awaited query fails with this error. */
function fail(ctx: Ctx, error: unknown): void {
  ctx.mockDb._qb.then.mockImplementationOnce(
    (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.reject(error).then(resolve, reject),
  )
}

/** A ConflictError with this message, whatever its details. */
function conflict(message: string) {
  return { name: 'ConflictError', message }
}

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST,
    leadId: LEAD,
    fromOwnerId: MANAGER,
    toOwnerId: REP,
    requestedBy: REP,
    reason: 'Conozco a la empresa',
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    createdAt: new Date('2026-12-20T18:00:00.000Z'),
    ...overrides,
  }
}

const NAMES = [
  { id: MANAGER, name: 'Gerente Ficticio', email: 'gerente@example.test' },
  { id: REP, name: 'Vendedora Ficticia', email: 'ventas@example.test' },
  { id: OTHER_REP, name: null, email: 'otra@example.test' },
]

function audit(event: string) {
  return logger.info.mock.calls
    .map(([fields]) => fields as Record<string, unknown>)
    .filter((fields) => fields?.event === event)
}

function notifications(ctx: Ctx) {
  return ctx.mockDb._qb.values.mock.calls
    .map(([values]) => values as Record<string, unknown>)
    .filter((values) => typeof values?.type === 'string' && 'userId' in values)
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('request', () => {
  it('asks for the lead for the requester by default, records it and tells every decider', async () => {
    const ctx = context(REP, 'sales_rep')
    queue(
      ctx,
      [{ id: LEAD, ownerId: MANAGER, source: 'avala' }], // the lead
      [{ id: REP }], // the target user
      [requestRow()], // insert
      [{ id: MANAGER }, { id: 'admin-1' }], // admins and managers
      NAMES, // names for the message
      [{}],
      [{}],
    )

    const created = await new LeadTransfersService(ctx).request({
      leadId: LEAD,
      reason: '  Conozco a la empresa  ',
    })

    expect(created.status).toBe('pending')
    expect(ctx.mockDb._qb.values).toHaveBeenCalledWith({
      leadId: LEAD,
      fromOwnerId: MANAGER,
      toOwnerId: REP,
      requestedBy: REP,
      reason: 'Conozco a la empresa',
    })
    expect(audit('leads.transfer_request')).toEqual([
      expect.objectContaining({ action: 'requested', actor: REP, requestId: REQUEST }),
    ])
    const sent = notifications(ctx)
    expect(sent.map((n) => n.userId)).toEqual([MANAGER, 'admin-1'])
    expect(sent[0]).toMatchObject({
      type: 'lead_transfer_requested',
      entityType: 'lead',
      entityId: LEAD,
    })
    expect(String(sent[0]?.message)).toContain('Vendedora Ficticia asks to take lead avala')
  })

  it('asks for the lead to go to a named user', async () => {
    const ctx = context(REP, 'sales_rep')
    queue(
      ctx,
      [{ id: LEAD, ownerId: MANAGER, source: null }],
      [{ id: OTHER_REP }],
      [requestRow({ toOwnerId: OTHER_REP })],
      [],
      NAMES,
    )

    await new LeadTransfersService(ctx).request({
      leadId: LEAD,
      toOwnerId: OTHER_REP,
      reason: 'Es de su zona',
    })

    expect(ctx.mockDb._qb.values).toHaveBeenCalledWith(
      expect.objectContaining({ toOwnerId: OTHER_REP, requestedBy: REP }),
    )
  })

  it('refuses a deleted or unknown lead, an unknown user and a no-op', async () => {
    const service = (ctx: Ctx) => new LeadTransfersService(ctx)

    const noLead = context(REP, 'sales_rep')
    queue(noLead, [])
    await expect(service(noLead).request({ leadId: LEAD, reason: 'x' })).rejects.toThrow(
      NotFoundError,
    )

    const noUser = context(REP, 'sales_rep')
    queue(noUser, [{ id: LEAD, ownerId: MANAGER, source: null }], [])
    await expect(
      service(noUser).request({ leadId: LEAD, toOwnerId: OTHER_REP, reason: 'x' }),
    ).rejects.toThrow(NotFoundError)

    const alreadyMine = context(REP, 'sales_rep')
    queue(alreadyMine, [{ id: LEAD, ownerId: REP, source: null }])
    await expect(service(alreadyMine).request({ leadId: LEAD, reason: 'x' })).rejects.toThrow(
      ValidationError,
    )
  })

  it('needs a reason', async () => {
    const ctx = context(REP, 'sales_rep')
    await expect(
      new LeadTransfersService(ctx).request({ leadId: LEAD, reason: '   ' }),
    ).rejects.toThrow(ValidationError)
    await expect(
      new LeadTransfersService(ctx).request({ leadId: LEAD, reason: 'x'.repeat(501) }),
    ).rejects.toThrow(ValidationError)
    expect(ctx.mockDb.select).not.toHaveBeenCalled()
  })

  it('answers CONFLICT when a request for the lead is already pending', async () => {
    const ctx = context(REP, 'sales_rep')
    queue(ctx, [{ id: LEAD, ownerId: MANAGER, source: null }], [{ id: REP }])
    fail(ctx, Object.assign(new Error('duplicate key'), { cause: { code: '23505' } }))

    await expect(
      new LeadTransfersService(ctx).request({ leadId: LEAD, reason: 'x' }),
    ).rejects.toMatchObject(conflict('A transfer request is already pending for this lead'))
    expect(audit('leads.transfer_request')).toEqual([])
  })
})

describe('cancel', () => {
  it('lets the requester withdraw a pending request', async () => {
    const ctx = context(REP, 'sales_rep')
    queue(ctx, [requestRow({ status: 'cancelled', decidedBy: REP, decidedAt: new Date() })])

    const cancelled = await new LeadTransfersService(ctx).cancel(REQUEST)

    expect(cancelled.status).toBe('cancelled')
    expect(ctx.mockDb._qb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled', decidedBy: REP }),
    )
    expect(audit('leads.transfer_request')).toEqual([
      expect.objectContaining({ action: 'cancelled', actor: REP }),
    ])
  })

  it('refuses anyone else, and a request already decided', async () => {
    const other = context(OTHER_REP, 'sales_rep')
    queue(other, [], [requestRow()])
    await expect(new LeadTransfersService(other).cancel(REQUEST)).rejects.toThrow(ForbiddenError)

    const late = context(REP, 'sales_rep')
    queue(late, [], [requestRow({ status: 'approved' })])
    await expect(new LeadTransfersService(late).cancel(REQUEST)).rejects.toMatchObject(
      conflict('This transfer request is already approved'),
    )

    const missing = context(REP, 'sales_rep')
    queue(missing, [], [])
    await expect(new LeadTransfersService(missing).cancel(REQUEST)).rejects.toThrow(NotFoundError)
  })
})

describe('approve', () => {
  it('marks the request approved and moves the lead in one transaction, then records and notifies', async () => {
    const ctx = context(MANAGER, 'manager')
    const approved = requestRow({ status: 'approved', decidedBy: MANAGER, decidedAt: new Date() })
    queue(
      ctx,
      [approved], // request: pending → approved
      [{ id: LEAD, source: 'avala' }], // lead: owner moved
      NAMES,
      [{}],
    )

    await new LeadTransfersService(ctx).approve(REQUEST)

    expect(ctx.mockDb.transaction).toHaveBeenCalledTimes(1)
    expect(ctx.mockDb._qb.set).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ status: 'approved', decidedBy: MANAGER }),
    )
    expect(ctx.mockDb._qb.set).toHaveBeenNthCalledWith(2, { ownerId: REP })
    expect(audit('leads.owner_change')).toEqual([
      expect.objectContaining({
        actor: MANAGER,
        leadId: LEAD,
        fromOwnerId: MANAGER,
        toOwnerId: REP,
        via: 'transfer_request',
        requestId: REQUEST,
      }),
    ])
    expect(audit('leads.transfer_request')).toEqual([
      expect.objectContaining({ action: 'approved', actor: MANAGER }),
    ])
    // The decider was the previous owner and is not told; the requester is the
    // new owner and is told once.
    expect(notifications(ctx)).toEqual([
      expect.objectContaining({ userId: REP, title: 'New lead assigned to you', entityId: LEAD }),
    ])
  })

  it('tells the new owner, the previous owner and the requester, once each', async () => {
    const ctx = context(MANAGER, 'manager')
    const approved = requestRow({
      fromOwnerId: 'previous-owner',
      toOwnerId: OTHER_REP,
      status: 'approved',
      decidedBy: MANAGER,
      decidedAt: new Date(),
    })
    queue(ctx, [approved], [{ id: LEAD, source: null }], NAMES, [{}], [{}], [{}])

    await new LeadTransfersService(ctx).approve(REQUEST)

    expect(notifications(ctx).map((n) => [n.userId, n.title])).toEqual([
      [OTHER_REP, 'New lead assigned to you'],
      ['previous-owner', 'Lead moved to another owner'],
      [REP, 'Lead transfer approved'],
    ])
  })

  it('changes nothing when the lead moved since the request: the transaction fails', async () => {
    const ctx = context(MANAGER, 'manager')
    queue(ctx, [requestRow({ status: 'approved' })], [])

    await expect(new LeadTransfersService(ctx).approve(REQUEST)).rejects.toMatchObject(
      conflict(LEAD_TRANSFER_STALE_MESSAGE),
    )
    expect(audit('leads.owner_change')).toEqual([])
    expect(audit('leads.transfer_request')).toEqual([])
    expect(notifications(ctx)).toEqual([])
  })

  it('answers CONFLICT for a request already decided and NOT_FOUND for an unknown one', async () => {
    const decided = context(MANAGER, 'manager')
    queue(decided, [], [requestRow({ status: 'declined' })])
    await expect(new LeadTransfersService(decided).approve(REQUEST)).rejects.toThrow(ConflictError)

    const unknown = context(MANAGER, 'manager')
    queue(unknown, [], [])
    await expect(new LeadTransfersService(unknown).approve(REQUEST)).rejects.toThrow(NotFoundError)
  })
})

describe('decline', () => {
  it('records the reason and tells the requester', async () => {
    const ctx = context(MANAGER, 'manager')
    const declined = requestRow({
      status: 'declined',
      decidedBy: MANAGER,
      decidedAt: new Date(),
      decisionReason: 'Ya lo atiende otra persona',
    })
    queue(ctx, [declined], [{ source: 'avala' }], [{}])

    await new LeadTransfersService(ctx).decline(REQUEST, ' Ya lo atiende otra persona ')

    expect(ctx.mockDb._qb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'declined',
        decidedBy: MANAGER,
        decisionReason: 'Ya lo atiende otra persona',
      }),
    )
    expect(ctx.mockDb.transaction).not.toHaveBeenCalled()
    expect(notifications(ctx)).toEqual([
      expect.objectContaining({
        userId: REP,
        type: 'lead_transfer_declined',
        message: 'Lead avala: Ya lo atiende otra persona',
      }),
    ])
    expect(audit('leads.transfer_request')).toEqual([
      expect.objectContaining({ action: 'declined', actor: MANAGER }),
    ])
  })

  it('needs a reason', async () => {
    await expect(
      new LeadTransfersService(context(MANAGER, 'manager')).decline(REQUEST, ' '),
    ).rejects.toThrow(ValidationError)
  })
})

describe('listPending and pendingForLead', () => {
  it('names the people and flags a request the lead has moved past', async () => {
    const ctx = context(MANAGER, 'manager')
    queue(
      ctx,
      [
        {
          request: requestRow(),
          leadSource: 'avala',
          leadOwnerId: MANAGER,
          leadDeletedAt: null,
          contactName: 'Persona Ficticia',
        },
        {
          request: requestRow({ id: 'request-2', leadId: 'lead-2', fromOwnerId: null }),
          leadSource: null,
          leadOwnerId: OTHER_REP,
          leadDeletedAt: null,
          contactName: null,
        },
      ],
      NAMES,
    )

    const [current, stale] = await new LeadTransfersService(ctx).listPending()

    expect(current).toMatchObject({
      leadLabel: 'Persona Ficticia',
      fromOwner: { id: MANAGER, name: 'Gerente Ficticio' },
      toOwner: { id: REP, name: 'Vendedora Ficticia' },
      requestedBy: { id: REP, name: 'Vendedora Ficticia' },
      stale: false,
    })
    expect(stale).toMatchObject({ leadLabel: 'Lead lead-2', fromOwner: null, stale: true })
  })

  it('answers null when a lead has no pending request', async () => {
    const ctx = context(REP, 'sales_rep')
    queue(ctx, [])
    await expect(new LeadTransfersService(ctx).pendingForLead(LEAD)).resolves.toBeNull()
  })
})
