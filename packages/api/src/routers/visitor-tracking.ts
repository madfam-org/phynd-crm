import { isFeatureEnabled } from '@phynd/config/features'
import { PersonVisitsService, VisitErasureService, VisitorTrackingService } from '@phynd/services'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { protectedProcedure, requireRole, router } from '../trpc'

const adminProcedure = protectedProcedure.use(requireRole('admin'))

function assertVisitorTracking() {
  if (!isFeatureEnabled('visitorTracking')) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Feature not enabled: visitorTracking',
    })
  }
}

export const visitorTrackingRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          identified: z.boolean().optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.list(input)
    }),

  getByContactId: protectedProcedure
    .input(z.object({ contactId: z.string().uuid() }))
    .query(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.getByContactId(input.contactId)
    }),

  /** What one person opened and for how long: the card on their page and on their lead's. */
  ofPerson: protectedProcedure
    .input(z.object({ contactId: z.string().uuid() }))
    .query(({ ctx, input }) => {
      assertVisitorTracking()
      return new PersonVisitsService(ctx).of(input.contactId)
    }),

  getAnonymous: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).optional() }).optional())
    .query(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.getAnonymous(input?.limit)
    }),

  identify: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().uuid(),
        contactId: z.string().uuid(),
      }),
    )
    .mutation(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.identifySession(input.sessionId, input.contactId)
    }),

  /**
   * The person asked not to have visits joined to them: deletes those that were,
   * for good, and joins none from then on. Works whether tracking is on or off.
   */
  refuseForContact: adminProcedure
    .input(z.object({ contactId: z.string().uuid() }))
    .mutation(({ ctx, input }) => new VisitErasureService(ctx).refuseForContact(input.contactId)),

  recordAssetInteraction: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().uuid(),
        assetId: z.string(),
        eventType: z.enum(['3d_load', '3d_interact', '3d_rotate', '3d_zoom']),
      }),
    )
    .mutation(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.recordPageView({
        sessionId: input.sessionId,
        url: `forj://asset/${input.assetId}/${input.eventType}`,
        title: `3D Asset: ${input.eventType}`,
      })
    }),

  recordPageView: protectedProcedure
    .input(
      z.object({
        sessionId: z.string().uuid(),
        url: z.string().url().max(2000),
        title: z.string().max(500).optional(),
        duration: z.number().int().min(0).optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.recordPageView(input)
    }),

  getPageViews: protectedProcedure
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(({ ctx, input }) => {
      assertVisitorTracking()
      const service = new VisitorTrackingService(ctx)
      return service.getPageViews(input.sessionId)
    }),

  metrics: protectedProcedure.query(({ ctx }) => {
    assertVisitorTracking()
    const service = new VisitorTrackingService(ctx)
    return service.getMetrics()
  }),
})
