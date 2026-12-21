import { createLogger } from '@phynd/logging'
import { mayAssignLeadOwner } from '@phynd/types/auth'
import type { ServiceContext } from '../context'
import { ForbiddenError } from '../errors'
import { actorIdOf } from '../identity/actor'

/**
 * Audit trail for lead owners: every owner change a person makes and every
 * decision on a transfer request, one structured record each (who, from whom,
 * to whom; the record's time is when). Same pattern as the Janua-link audit
 * (`services:users:janua-link`). Ids only, never names or contact data.
 */
const auditLogger = createLogger('services:leads:owner')

export const LEAD_OWNER_FORBIDDEN_MESSAGE =
  'Only an admin or a manager can change who owns a lead. Ask for a transfer instead.'

/** Throws unless the caller may set or change a lead's owner (`mayAssignLeadOwner`). */
export function assertMayAssignLeadOwner(ctx: ServiceContext): void {
  if (!mayAssignLeadOwner(ctx.auth)) throw new ForbiddenError(LEAD_OWNER_FORBIDDEN_MESSAGE)
}

/**
 * How an owner change happened: `created` (the lead was created with an owner,
 * usually by an intake route), `direct` (an admin or manager changed it) or
 * `transfer_request` (an approved request).
 */
export type LeadOwnerChangeVia = 'created' | 'direct' | 'transfer_request'

export function recordLeadOwnerChange(
  ctx: ServiceContext,
  change: {
    leadId: string
    fromOwnerId: string | null
    toOwnerId: string
    via: LeadOwnerChangeVia
    requestId?: string
  },
): void {
  auditLogger.info(
    {
      event: 'leads.owner_change',
      actor: actorIdOf(ctx.auth),
      tenantId: ctx.tenantId,
      ...change,
    },
    'Lead owner changed',
  )
}

export type LeadTransferAction = 'requested' | 'cancelled' | 'approved' | 'declined'

export function recordLeadTransferDecision(
  ctx: ServiceContext,
  decision: {
    action: LeadTransferAction
    requestId: string
    leadId: string
    fromOwnerId: string | null
    toOwnerId: string
    requestedBy: string
  },
): void {
  auditLogger.info(
    {
      event: 'leads.transfer_request',
      actor: actorIdOf(ctx.auth),
      tenantId: ctx.tenantId,
      ...decision,
    },
    `Lead transfer request ${decision.action}`,
  )
}
