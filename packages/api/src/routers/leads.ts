import {
  LeadsService,
  WAITING_LEAD_FILTERS,
  WaitingLeadsService,
  requireCrmUserId,
} from '@phynd/services'
import {
  LEAD_ATTRIBUTION_MAX_LENGTH,
  LEAD_ATTRIBUTION_URL_MAX_LENGTH,
} from '@phynd/services/leads/lead-attribution'
import { z } from 'zod'
import { protectedProcedure, router } from '../trpc'
import { entityId } from '../validation'

const attributionValue = z.string().trim().min(1).max(LEAD_ATTRIBUTION_MAX_LENGTH)
const attributionUrl = z.string().trim().min(1).max(LEAD_ATTRIBUTION_URL_MAX_LENGTH)

// Same shape `sanitizeLeadAttribution` keeps; unknown keys are stripped.
const leadAttributionInput = z.object({
  utm_source: attributionValue.optional(),
  utm_medium: attributionValue.optional(),
  utm_campaign: attributionValue.optional(),
  utm_content: attributionValue.optional(),
  utm_term: attributionValue.optional(),
  referrer: attributionUrl.optional(),
  landing_page: attributionUrl.optional(),
  tenant: attributionValue.optional(),
  quote_id: attributionValue.optional(),
  quote_number: attributionValue.optional(),
  quote_total: attributionValue.optional(),
  quote_currency: attributionValue.optional(),
  lead_type: attributionValue.optional(),
  booking: z
    .object({
      id: attributionValue.optional(),
      starts_at: attributionValue.optional(),
      event_type_name: attributionValue.optional(),
      host_name: attributionValue.optional(),
      timezone: attributionValue.optional(),
    })
    .optional(),
})

const paginationInput = z
  .object({
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    ownerId: z.string().uuid().optional(),
  })
  .optional()

export const leadsRouter = router({
  list: protectedProcedure.input(paginationInput).query(({ ctx, input }) => {
    const { ownerId, ...pagination } = input ?? {}
    const service = new LeadsService(ctx)
    return service.list(pagination, ownerId ? { ownerId } : undefined)
  }),

  listMine: protectedProcedure
    .input(
      z
        .object({
          cursor: z.string().optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => {
      const service = new LeadsService(ctx)
      return service.list(input ?? undefined, { ownerId: requireCrmUserId(ctx.auth) })
    }),

  /** Open leads, longest wait first, with the counts the page shows. */
  waiting: protectedProcedure
    .input(
      z
        .object({
          filter: z.enum(WAITING_LEAD_FILTERS).optional(),
          page: z.number().int().min(1).optional(),
          includeTest: z.boolean().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => new WaitingLeadsService(ctx).list(input)),

  listByContactId: protectedProcedure
    .input(
      z.object({
        contactId: z.string().uuid(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    )
    .query(({ ctx, input }) => {
      const { contactId, ...pagination } = input
      const service = new LeadsService(ctx)
      return service.listByContactId(contactId, pagination)
    }),

  getById: protectedProcedure.input(z.object({ id: z.string().uuid() })).query(({ ctx, input }) => {
    const service = new LeadsService(ctx)
    return service.getById(input.id)
  }),

  create: protectedProcedure
    .input(
      z.object({
        contactId: z.string().uuid().optional(),
        externalJanuaId: z.string().optional(),
        source: z.string().max(100).optional(),
        attribution: leadAttributionInput.nullable().optional(),
        pipelineId: entityId,
        stageId: entityId,
      }),
    )
    .mutation(({ ctx, input }) => {
      const service = new LeadsService(ctx)
      return service.create(input)
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(['new', 'contacted', 'qualified', 'unqualified', 'converted']).optional(),
        score: z.number().int().min(0).max(100).optional(),
        stageId: entityId.optional(),
        ownerId: z.string().uuid().optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const { id, ...data } = input
      const service = new LeadsService(ctx)
      return service.update(id, data)
    }),

  moveToStage: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        stageId: entityId,
      }),
    )
    .mutation(({ ctx, input }) => {
      const service = new LeadsService(ctx)
      return service.moveToStage(input.id, input.stageId)
    }),

  bulkUpdateStatus: protectedProcedure
    .input(
      z.object({
        ids: z.array(z.string().uuid()).min(1).max(100),
        status: z.enum(['new', 'contacted', 'qualified', 'unqualified', 'converted']),
      }),
    )
    .mutation(({ ctx, input }) => {
      const service = new LeadsService(ctx)
      return service.bulkUpdateStatus(input.ids, input.status)
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => {
      const service = new LeadsService(ctx)
      return service.delete(input.id)
    }),
})
