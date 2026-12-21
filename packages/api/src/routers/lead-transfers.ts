import { LEAD_TRANSFER_REASON_MAX_LENGTH, LeadTransfersService } from '@phynd/services'
import { LEAD_OWNER_ASSIGNER_ROLES, LEAD_TRANSFER_REQUESTER_ROLES } from '@phynd/types/auth'
import { z } from 'zod'
import { protectedProcedure, requireRole, router } from '../trpc'

const reason = z.string().trim().min(1).max(LEAD_TRANSFER_REASON_MAX_LENGTH)

/** `admin` and `manager`: they change owners directly and decide requests. */
const deciderProcedure = protectedProcedure.use(requireRole(...LEAD_OWNER_ASSIGNER_ROLES))

/** `sales_rep`: asks for a lead to change owner. A `viewer` cannot. */
const requesterProcedure = protectedProcedure.use(requireRole(...LEAD_TRANSFER_REQUESTER_ROLES))

/**
 * Lead transfer requests (`LeadTransfersService`). A staff member who may not
 * change a lead's owner asks; an admin or manager approves or declines.
 */
export const leadTransfersRouter = router({
  /** Ask for a lead to go to `toOwnerId`, or to the caller when omitted. */
  request: requesterProcedure
    .input(
      z.object({
        leadId: z.string().uuid(),
        toOwnerId: z.string().uuid().optional(),
        reason,
      }),
    )
    .mutation(({ ctx, input }) => new LeadTransfersService(ctx).request(input)),

  /** The requester withdraws their own pending request (the service checks who). */
  cancel: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => new LeadTransfersService(ctx).cancel(input.id)),

  /** The pending request for one lead, or null (any staff member). */
  pendingForLead: protectedProcedure
    .input(z.object({ leadId: z.string().uuid() }))
    .query(({ ctx, input }) => new LeadTransfersService(ctx).pendingForLead(input.leadId)),

  listPending: deciderProcedure.query(({ ctx }) => new LeadTransfersService(ctx).listPending()),

  approve: deciderProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => new LeadTransfersService(ctx).approve(input.id)),

  decline: deciderProcedure
    .input(z.object({ id: z.string().uuid(), reason }))
    .mutation(({ ctx, input }) => new LeadTransfersService(ctx).decline(input.id, input.reason)),
})
