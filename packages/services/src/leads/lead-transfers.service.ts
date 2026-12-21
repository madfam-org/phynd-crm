import {
  type LeadTransferStatus,
  contacts,
  leadTransferRequests,
  leads,
  users,
} from '@phynd/db/schema'
import { LEAD_OWNER_ASSIGNER_ROLES } from '@phynd/types/auth'
import { type SQL, and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../context'
import { isUniqueViolation } from '../db-errors'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors'
import { requireCrmUserId } from '../identity/actor'
import { NotificationsService } from '../notifications/notifications.service'
import { recordLeadOwnerChange, recordLeadTransferDecision } from './lead-owner'

/** Longest reason a request or a decline may carry. */
export const LEAD_TRANSFER_REASON_MAX_LENGTH = 500

/** Pending requests shown at once; there is one per lead at most. */
const PENDING_LIMIT = 200

type LeadTransferRow = typeof leadTransferRequests.$inferSelect

export interface LeadTransferPerson {
  id: string
  name: string
}

/** A transfer request as the screens show it. */
export interface LeadTransferView {
  id: string
  leadId: string
  /** The contact's name, else `Lead <first 8 of the id>`. */
  leadLabel: string
  leadSource: string | null
  /** The lead's owner when the request was made; null when it had none. */
  fromOwner: LeadTransferPerson | null
  toOwner: LeadTransferPerson
  requestedBy: LeadTransferPerson
  reason: string
  status: LeadTransferStatus
  createdAt: Date
  /**
   * The lead changed since the request (another owner, or deleted): it can no
   * longer be approved, only declined.
   */
  stale: boolean
}

export const LEAD_TRANSFER_STALE_MESSAGE =
  'The lead changed since this request was made (another owner, or deleted). Decline it; a new request can be made.'

/**
 * Lead transfer requests: a staff member who may not change a lead's owner
 * (`sales_rep`) asks for it to move, to themselves or to someone named, with
 * a reason; an `admin` or `manager` approves or declines. Approving sets the
 * owner in the same transaction, and only if the lead still has the owner it
 * had when the request was made. One pending request per lead (a partial
 * unique index). Role checks are the router's (`leadTransfers.*`); identity
 * checks (only the requester cancels) are here.
 */
export class LeadTransfersService {
  constructor(private readonly ctx: ServiceContext) {}

  async request(input: { leadId: string; toOwnerId?: string; reason: string }) {
    const requestedBy = requireCrmUserId(this.ctx.auth)
    const toOwnerId = input.toOwnerId ?? requestedBy
    const reason = checkedReason(input.reason)

    const [lead] = await this.ctx.db
      .select({ id: leads.id, ownerId: leads.ownerId, source: leads.source })
      .from(leads)
      .where(and(eq(leads.id, input.leadId), isNull(leads.deletedAt)))
    if (!lead) throw new NotFoundError('Lead', input.leadId)
    if (lead.ownerId === toOwnerId) {
      throw new ValidationError('The lead already belongs to that user', { leadId: lead.id })
    }
    const [target] = await this.ctx.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, toOwnerId))
    if (!target) throw new NotFoundError('User', toOwnerId)

    let created: LeadTransferRow | undefined
    try {
      ;[created] = await this.ctx.db
        .insert(leadTransferRequests)
        .values({ leadId: lead.id, fromOwnerId: lead.ownerId, toOwnerId, requestedBy, reason })
        .returning()
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError('A transfer request is already pending for this lead', {
          leadId: lead.id,
        })
      }
      throw err
    }
    // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
    const request = created!

    this.record('requested', request)
    await this.notifyDeciders(request, lead.source)
    return request
  }

  /** Withdraws a pending request; only the person who made it can. */
  async cancel(id: string) {
    const me = requireCrmUserId(this.ctx.auth)
    const [request] = await this.ctx.db
      .update(leadTransferRequests)
      .set({ status: 'cancelled', decidedBy: me, decidedAt: new Date() })
      .where(
        and(
          eq(leadTransferRequests.id, id),
          eq(leadTransferRequests.status, 'pending'),
          eq(leadTransferRequests.requestedBy, me),
        ),
      )
      .returning()
    if (!request) {
      const existing = await this.find(id)
      if (existing && existing.requestedBy !== me) {
        throw new ForbiddenError('Only the person who made a transfer request can cancel it')
      }
      throw this.notPending(id, existing)
    }
    this.record('cancelled', request)
    return request
  }

  /**
   * Approves a pending request: in one transaction the request is marked
   * approved and the lead gets its new owner, only if the lead still has the
   * owner it had when the request was made and is not deleted (otherwise
   * nothing changes and the request stays pending). Then the requester and
   * both owners are notified.
   */
  async approve(id: string) {
    const decidedBy = requireCrmUserId(this.ctx.auth)
    const { request, lead } = await this.ctx.db.transaction(async (tx) => {
      const [approved] = await tx
        .update(leadTransferRequests)
        .set({ status: 'approved', decidedBy, decidedAt: new Date() })
        .where(and(eq(leadTransferRequests.id, id), eq(leadTransferRequests.status, 'pending')))
        .returning()
      if (!approved) throw this.notPending(id, await this.find(id))

      const [moved] = await tx
        .update(leads)
        .set({ ownerId: approved.toOwnerId })
        .where(
          and(
            eq(leads.id, approved.leadId),
            isNull(leads.deletedAt),
            approved.fromOwnerId === null
              ? isNull(leads.ownerId)
              : eq(leads.ownerId, approved.fromOwnerId),
          ),
        )
        .returning({ id: leads.id, source: leads.source })
      // Throwing rolls the approval back with it.
      if (!moved) throw new ConflictError(LEAD_TRANSFER_STALE_MESSAGE, { requestId: id })
      return { request: approved, lead: moved }
    })

    recordLeadOwnerChange(this.ctx, {
      leadId: request.leadId,
      fromOwnerId: request.fromOwnerId,
      toOwnerId: request.toOwnerId,
      via: 'transfer_request',
      requestId: request.id,
    })
    this.record('approved', request)
    await this.notifyApproved(request, lead.source, decidedBy)
    return request
  }

  /** Declines a pending request with a reason the requester is told. */
  async decline(id: string, reason: string) {
    const decidedBy = requireCrmUserId(this.ctx.auth)
    const decisionReason = checkedReason(reason)
    const [request] = await this.ctx.db
      .update(leadTransferRequests)
      .set({ status: 'declined', decidedBy, decidedAt: new Date(), decisionReason })
      .where(and(eq(leadTransferRequests.id, id), eq(leadTransferRequests.status, 'pending')))
      .returning()
    if (!request) throw this.notPending(id, await this.find(id))

    this.record('declined', request)
    const [lead] = await this.ctx.db
      .select({ source: leads.source })
      .from(leads)
      .where(eq(leads.id, request.leadId))
    if (request.requestedBy !== decidedBy) {
      await this.notify(request.requestedBy, {
        type: 'lead_transfer_declined',
        title: 'Lead transfer declined',
        message: `Lead ${leadName(lead?.source)}: ${decisionReason}`,
        leadId: request.leadId,
      })
    }
    return request
  }

  /** Every pending request, oldest first. */
  async listPending(): Promise<LeadTransferView[]> {
    return this.views(eq(leadTransferRequests.status, 'pending'), PENDING_LIMIT)
  }

  /** The pending request for one lead, or null. */
  async pendingForLead(leadId: string): Promise<LeadTransferView | null> {
    const [view] = await this.views(
      and(eq(leadTransferRequests.status, 'pending'), eq(leadTransferRequests.leadId, leadId)),
      1,
    )
    return view ?? null
  }

  private async views(where: SQL | undefined, limit: number): Promise<LeadTransferView[]> {
    const rows = await this.ctx.db
      .select({
        request: leadTransferRequests,
        leadSource: leads.source,
        leadOwnerId: leads.ownerId,
        leadDeletedAt: leads.deletedAt,
        contactName: contacts.name,
      })
      .from(leadTransferRequests)
      .innerJoin(leads, eq(leads.id, leadTransferRequests.leadId))
      .leftJoin(contacts, and(eq(contacts.id, leads.contactId), isNull(contacts.deletedAt)))
      .where(where)
      .orderBy(asc(leadTransferRequests.createdAt), asc(leadTransferRequests.id))
      .limit(limit)
    if (rows.length === 0) return []

    const names = await this.names(
      rows.flatMap(({ request }) => [request.fromOwnerId, request.toOwnerId, request.requestedBy]),
    )
    const person = (userId: string): LeadTransferPerson => ({
      id: userId,
      name: names.get(userId) ?? 'Unknown user',
    })
    return rows.map(({ request, leadSource, leadOwnerId, leadDeletedAt, contactName }) => ({
      id: request.id,
      leadId: request.leadId,
      leadLabel: contactName ?? `Lead ${request.leadId.slice(0, 8)}`,
      leadSource,
      fromOwner: request.fromOwnerId ? person(request.fromOwnerId) : null,
      toOwner: person(request.toOwnerId),
      requestedBy: person(request.requestedBy),
      reason: request.reason,
      status: request.status,
      createdAt: request.createdAt,
      stale: leadDeletedAt !== null || leadOwnerId !== request.fromOwnerId,
    }))
  }

  /** `users.name`, else the email, for each id. */
  private async names(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
    if (wanted.length === 0) return new Map()
    const rows = await this.ctx.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, wanted))
    return new Map(rows.map((row) => [row.id, row.name || row.email]))
  }

  private async find(id: string): Promise<LeadTransferRow | null> {
    const [row] = await this.ctx.db
      .select()
      .from(leadTransferRequests)
      .where(eq(leadTransferRequests.id, id))
    return row ?? null
  }

  private notPending(id: string, existing: LeadTransferRow | null) {
    if (!existing) return new NotFoundError('Lead transfer request', id)
    return new ConflictError(`This transfer request is already ${existing.status}`, {
      requestId: id,
      status: existing.status,
    })
  }

  private record(action: 'requested' | 'cancelled' | 'approved' | 'declined', r: LeadTransferRow) {
    recordLeadTransferDecision(this.ctx, {
      action,
      requestId: r.id,
      leadId: r.leadId,
      fromOwnerId: r.fromOwnerId,
      toOwnerId: r.toOwnerId,
      requestedBy: r.requestedBy,
    })
  }

  /** Every admin and manager hears of a new request (the requester never decides their own). */
  private async notifyDeciders(request: LeadTransferRow, leadSource: string | null) {
    const deciders = await this.ctx.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.role, [...LEAD_OWNER_ASSIGNER_ROLES]))
    const names = await this.names([request.requestedBy, request.toOwnerId])
    const requester = names.get(request.requestedBy) ?? 'A colleague'
    const label = leadName(leadSource)
    const ask =
      request.toOwnerId === request.requestedBy
        ? `${requester} asks to take lead ${label}`
        : `${requester} asks for lead ${label} to go to ${names.get(request.toOwnerId) ?? 'another user'}`
    for (const { id } of deciders) {
      if (id === request.requestedBy) continue
      await this.notify(id, {
        type: 'lead_transfer_requested',
        title: 'Lead transfer requested',
        message: `${ask}: ${request.reason}. Decide in Leads, Waiting longest.`,
        leadId: request.leadId,
      })
    }
  }

  /** The new owner, the previous owner and the requester, once each; never the decider. */
  private async notifyApproved(
    request: LeadTransferRow,
    leadSource: string | null,
    decider: string,
  ) {
    const label = leadName(leadSource)
    const names = await this.names([request.toOwnerId])
    const toName = names.get(request.toOwnerId) ?? 'another user'
    const told = new Set<string>([decider])
    const tell = async (userId: string | null, title: string, message: string) => {
      if (!userId || told.has(userId)) return
      told.add(userId)
      await this.notify(userId, {
        type: 'lead_transfer_approved',
        title,
        message,
        leadId: request.leadId,
      })
    }
    await tell(
      request.toOwnerId,
      'New lead assigned to you',
      `Lead ${label} is yours: a transfer request was approved.`,
    )
    await tell(
      request.fromOwnerId,
      'Lead moved to another owner',
      `Lead ${label} now belongs to ${toName}.`,
    )
    await tell(
      request.requestedBy,
      'Lead transfer approved',
      `Lead ${label} now belongs to ${toName}.`,
    )
  }

  private async notify(
    userId: string,
    note: { type: string; title: string; message: string; leadId: string },
  ) {
    try {
      await new NotificationsService(this.ctx).create({
        userId,
        type: note.type,
        title: note.title,
        message: note.message,
        entityType: 'lead',
        entityId: note.leadId,
      })
    } catch {
      // Non-blocking, like owner assignment: the decision stands either way.
    }
  }
}

function checkedReason(value: string): string {
  const reason = value.trim()
  if (!reason) throw new ValidationError('A reason is required')
  if (reason.length > LEAD_TRANSFER_REASON_MAX_LENGTH) {
    throw new ValidationError(`A reason has at most ${LEAD_TRANSFER_REASON_MAX_LENGTH} characters`)
  }
  return reason
}

/** How notifications name a lead: its source, as owner assignment does. */
function leadName(source: string | null | undefined): string {
  return source ?? 'Lead'
}
