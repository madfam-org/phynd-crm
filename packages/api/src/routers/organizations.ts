import { OrganizationsService } from '@phynd/services'
import { z } from 'zod'
import { protectedProcedure, router } from '../trpc'

export const organizationsRouter = router({
  /** Companies and institutions of the contacts, latest activity first. */
  list: protectedProcedure
    .input(
      z
        .object({
          query: z.string().trim().max(255).optional(),
          page: z.number().int().min(1).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => new OrganizationsService(ctx).list(input)),

  /** One of them, by `contacts.company_key`: its people, requests, plan changes, and the days and time of their visits. */
  getById: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(({ ctx, input }) => new OrganizationsService(ctx).getById(input.id)),
})
