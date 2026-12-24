import { ContactsService, requireCrmUserId } from '@phynd/services'
import { z } from 'zod'
import { protectedProcedure, router } from '../trpc'

// How the person wants to be addressed in Spanish; null = not asked yet.
const spanishFormality = z.enum(['tu', 'usted'])

const paginationInput = z
  .object({
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    ownerId: z.string().uuid().optional(),
    /** Part of the name, email or company; searches every contact, not one page. */
    query: z.string().trim().max(255).optional(),
  })
  .optional()

export const contactsRouter = router({
  list: protectedProcedure.input(paginationInput).query(({ ctx, input }) => {
    const { ownerId, query, ...pagination } = input ?? {}
    const service = new ContactsService(ctx)
    return service.list(pagination, { ownerId, query })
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
      const service = new ContactsService(ctx)
      return service.list(input ?? undefined, { ownerId: requireCrmUserId(ctx.auth) })
    }),

  getById: protectedProcedure.input(z.object({ id: z.string().uuid() })).query(({ ctx, input }) => {
    const service = new ContactsService(ctx)
    return service.getDetail(input.id)
  }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        email: z.string().email().optional(),
        phone: z.string().max(50).optional(),
        company: z.string().max(255).optional(),
        externalJanuaId: z.string().optional(),
        preferredName: z.string().min(1).max(255).optional(),
        spanishFormality: spanishFormality.optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const service = new ContactsService(ctx)
      return service.create(input)
    }),

  bulkCreate: protectedProcedure
    .input(
      z
        .array(
          z.object({
            company: z.string().max(255).optional(),
            email: z.string().email().optional(),
            name: z.string().min(1).max(255),
            phone: z.string().max(50).optional(),
          }),
        )
        .min(1)
        .max(500),
    )
    .mutation(({ ctx, input }) => {
      const ownerId = requireCrmUserId(ctx.auth)
      const service = new ContactsService(ctx)
      return service.bulkCreate(input.map((row) => ({ ...row, ownerId })))
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(255).optional(),
        email: z.string().email().nullable().optional(),
        phone: z.string().max(50).nullable().optional(),
        company: z.string().max(255).nullable().optional(),
        status: z.enum(['active', 'inactive', 'archived']).optional(),
        preferredName: z.string().min(1).max(255).nullable().optional(),
        spanishFormality: spanishFormality.nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const { id, ...data } = input
      const service = new ContactsService(ctx)
      return service.update(id, data)
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => {
      const service = new ContactsService(ctx)
      return service.delete(input.id)
    }),
})
