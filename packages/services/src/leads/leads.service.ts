import { isFeatureEnabled } from '@phynd/config/features'
import { conversions, leads, stageTransitions } from '@phynd/db/schema'
import type { LeadAttribution, PaginatedResult, PaginationInput } from '@phynd/types/crm'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { type ServiceContext, withTransaction } from '../context'
import { actorIdOf } from '../identity/actor'
import { LeadScoringService } from '../lead-scoring/lead-scoring.service'
import { NotificationsService } from '../notifications/notifications.service'
import { sanitizeLeadAttribution } from './lead-attribution'
import { assertMayAssignLeadOwner, recordLeadOwnerChange } from './lead-owner'

export interface LeadListFilters {
  ownerId?: string
  status?: string
  /** Exact match on the lead's source (`web`, `tezca`, …). */
  source?: string
}

export class LeadsService {
  constructor(private readonly ctx: ServiceContext) {}

  async list(
    pagination?: PaginationInput,
    filters?: LeadListFilters,
  ): Promise<PaginatedResult<typeof leads.$inferSelect>> {
    const limit = pagination?.limit ?? 50
    const conditions = [isNull(leads.deletedAt)]
    if (pagination?.cursor) {
      conditions.push(gt(leads.id, pagination.cursor))
    }
    if (filters?.ownerId) {
      conditions.push(eq(leads.ownerId, filters.ownerId))
    }
    if (filters?.status) {
      conditions.push(eq(leads.status, filters.status))
    }
    if (filters?.source) {
      conditions.push(eq(leads.source, filters.source))
    }

    const rows = await this.ctx.db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(leads.id)
      .limit(limit + 1)

    const hasMore = rows.length > limit
    const items = hasMore ? rows.slice(0, limit) : rows
    return {
      items,
      nextCursor: hasMore ? (items[items.length - 1]?.id ?? null) : null,
      hasMore,
    }
  }

  async listByContactId(
    contactId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<typeof leads.$inferSelect>> {
    const limit = pagination?.limit ?? 50
    const conditions = [eq(leads.contactId, contactId), isNull(leads.deletedAt)]
    if (pagination?.cursor) {
      conditions.push(gt(leads.id, pagination.cursor))
    }

    const rows = await this.ctx.db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(leads.id)
      .limit(limit + 1)

    const hasMore = rows.length > limit
    const items = hasMore ? rows.slice(0, limit) : rows
    return {
      items,
      nextCursor: hasMore ? (items[items.length - 1]?.id ?? null) : null,
      hasMore,
    }
  }

  async getById(id: string) {
    const [lead] = await this.ctx.db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), isNull(leads.deletedAt)))
    return lead ?? null
  }

  async create(data: {
    contactId?: string
    externalJanuaId?: string
    source?: string
    attribution?: LeadAttribution | null
    pipelineId: string
    stageId: string
    /**
     * The CRM user who owns the lead from the start (intake routes pass the
     * system owner rule's answer). That user gets an in-app assignment
     * notification. A staff session needs `admin` or `manager` to pass one
     * (`mayAssignLeadOwner`).
     */
    ownerId?: string | null
  }) {
    // Whatever the caller passes, only the known attribution shape is stored.
    const { attribution, ownerId, ...rest } = data
    if (ownerId) assertMayAssignLeadOwner(this.ctx)
    const fields = ownerId ? { ...rest, ownerId } : rest
    const values =
      attribution === undefined
        ? fields
        : { ...fields, attribution: sanitizeLeadAttribution(attribution) }

    const created = await this.ctx.db.transaction(async (tx) => {
      const [lead] = await tx.insert(leads).values(values).returning()
      // biome-ignore lint/style/noNonNullAssertion: Drizzle .returning() always returns the inserted row
      const newLead = lead!

      // Auto-record visitor_to_lead conversion
      await tx.insert(conversions).values({
        type: 'visitor_to_lead',
        contactId: data.contactId,
        leadId: newLead.id,
      })

      return newLead
    })

    // Auto-compute lead score on creation (outside transaction, non-blocking)
    await this.triggerScoring(created.id)

    if (ownerId) {
      recordLeadOwnerChange(this.ctx, {
        leadId: created.id,
        fromOwnerId: null,
        toOwnerId: ownerId,
        via: 'created',
      })
      // In its own (sub)transaction, like scoring: a failed insert never
      // aborts the caller's transaction or loses the lead.
      try {
        await this.ctx.db.transaction((tx) =>
          new NotificationsService(withTransaction(this.ctx, tx)).create(
            ownerAssignmentNotification(ownerId, 'lead', created.id, created.source ?? 'Lead'),
          ),
        )
      } catch {
        // Non-blocking: the lead and its owner are stored either way.
      }
    }

    return created
  }

  async update(
    id: string,
    data: Partial<{
      status: string
      score: number
      stageId: string
      ownerId: string
    }>,
  ) {
    // An owner change needs the role for it (a sales_rep or viewer asks for a
    // transfer instead), and is recorded and notified.
    let previousOwnerId: string | null = null
    if (data.ownerId) {
      const current = await this.getById(id)
      previousOwnerId = current?.ownerId ?? null
      if (data.ownerId !== previousOwnerId) assertMayAssignLeadOwner(this.ctx)
    }

    const [lead] = await this.ctx.db.update(leads).set(data).where(eq(leads.id, id)).returning()

    // Auto-recompute lead score on status change
    if (lead && data.status) {
      await this.triggerScoring(id)
    }

    if (lead && data.ownerId && data.ownerId !== previousOwnerId) {
      recordLeadOwnerChange(this.ctx, {
        leadId: id,
        fromOwnerId: previousOwnerId,
        toOwnerId: data.ownerId,
        via: 'direct',
      })
      await this.notifyOwnerAssignment(data.ownerId, 'lead', id, lead.source ?? 'Lead')
    }

    return lead ?? null
  }

  /**
   * Replaces a lead's attribution with `attribution`, cleaned to the shape
   * `sanitizeLeadAttribution` keeps (`null` clears it). For system writers
   * (the creator-census consumer); it also reaches a soft-deleted lead, so a
   * purge of identifiers covers every row that holds them.
   */
  async updateAttribution(id: string, attribution: LeadAttribution | null) {
    const [lead] = await this.ctx.db
      .update(leads)
      .set({ attribution: sanitizeLeadAttribution(attribution) })
      .where(eq(leads.id, id))
      .returning()
    return lead ?? null
  }

  async moveToStage(id: string, stageId: string) {
    const current = await this.getById(id)
    const result = await this.update(id, { stageId })

    // Record stage transition
    if (result) {
      await this.ctx.db.insert(stageTransitions).values({
        entityType: 'lead',
        entityId: id,
        fromStageId: current?.stageId ?? null,
        toStageId: stageId,
        transitionedBy: actorIdOf(this.ctx.auth) || null,
      })
    }

    return result
  }

  async bulkUpdateStatus(ids: string[], status: string) {
    const results = await this.ctx.db.transaction(async (tx) => {
      const updated = []
      for (const id of ids) {
        const [lead] = await tx.update(leads).set({ status }).where(eq(leads.id, id)).returning()
        if (lead) updated.push(lead)
      }
      return updated
    })
    return results
  }

  async delete(id: string) {
    const [deleted] = await this.ctx.db
      .update(leads)
      .set({ deletedAt: new Date() })
      .where(eq(leads.id, id))
      .returning()
    return deleted ?? null
  }

  private async notifyOwnerAssignment(
    userId: string,
    entityType: string,
    entityId: string,
    entityName: string,
  ) {
    try {
      const notificationsService = new NotificationsService(this.ctx)
      await notificationsService.create(
        ownerAssignmentNotification(userId, entityType, entityId, entityName),
      )
    } catch {
      // Non-blocking: notification failure should not break lead operations
    }
  }

  private async triggerScoring(leadId: string) {
    if (!isFeatureEnabled('leadScoring')) return
    try {
      // In its own (sub)transaction: when this service runs on a caller's
      // transaction, a failed scoring query rolls back to this savepoint
      // instead of aborting the caller's transaction.
      await this.ctx.db.transaction((tx) =>
        new LeadScoringService(withTransaction(this.ctx, tx)).computeScore(leadId),
      )
    } catch {
      // Non-blocking: scoring failure should not break lead operations
    }
  }
}

/** The in-app notification a user gets when a lead is assigned to them. */
function ownerAssignmentNotification(
  userId: string,
  entityType: string,
  entityId: string,
  entityName: string,
) {
  return {
    userId,
    type: 'owner_assignment',
    title: `New ${entityType} assigned to you`,
    message: `You have been assigned ${entityType}: ${entityName}`,
    entityType,
    entityId,
  }
}
