import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core'
import { leads } from './leads'
import { users } from './users'
import { createId } from './utils'

export const LEAD_TRANSFER_STATUSES = ['pending', 'approved', 'declined', 'cancelled'] as const
export type LeadTransferStatus = (typeof LEAD_TRANSFER_STATUSES)[number]

/**
 * A request for a lead to change owner, from a staff member who may not
 * change it (a `sales_rep`), decided by one who may (`admin`, `manager`).
 * Approving sets `leads.owner_id` in the same transaction. Never deleted: the
 * rows are the record of who asked, who decided and when.
 */
export const leadTransferRequests = pgTable(
  'lead_transfer_requests',
  {
    id: text('id').primaryKey().$defaultFn(createId),
    leadId: text('lead_id')
      .notNull()
      .references(() => leads.id),
    /** The lead's owner when the request was made (null: unassigned). */
    fromOwnerId: text('from_owner_id').references(() => users.id),
    /** Who the lead should go to. */
    toOwnerId: text('to_owner_id')
      .notNull()
      .references(() => users.id),
    requestedBy: text('requested_by')
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    status: varchar('status', { length: 20 })
      .$type<LeadTransferStatus>()
      .notNull()
      .default('pending'),
    /** Who approved or declined it; for a cancellation, the requester. */
    decidedBy: text('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Why it was declined, as the decider wrote it. */
    decisionReason: text('decision_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One pending request per lead.
    uniqueIndex('lead_transfer_requests_one_pending_per_lead')
      .on(table.leadId)
      .where(sql`${table.status} = 'pending'`),
    index('lead_transfer_requests_status_created_idx').on(table.status, table.createdAt),
    check(
      'lead_transfer_requests_status_check',
      sql`${table.status} in ('pending', 'approved', 'declined', 'cancelled')`,
    ),
    check(
      'lead_transfer_requests_decided_check',
      sql`(${table.status} = 'pending') = (${table.decidedAt} is null)`,
    ),
  ],
)
