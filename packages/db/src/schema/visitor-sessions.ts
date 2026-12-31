import { sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core'
import { contacts } from './contacts'
import { createId } from './utils'

/** Product of a visit whose sender did not say which product it was on. */
export const UNKNOWN_VISIT_PRODUCT = 'unknown'

/**
 * Two kinds of row, never mixed:
 * - a browser on one product (`contact_id` null): every visit is stored here,
 *   under the random id the product gave that browser, and carries no name;
 * - the visits joined to a person by one form or sign-in (`attached_at` set),
 *   on the product it belongs to: those of the days before it and, where the
 *   product's later visits join too, those made until `follow_until`.
 *   `ended_at` is the moment of the form or sign-in, so a visit after it is a
 *   later one. See `VisitorTrackingService.attachVisits`.
 *
 * A row with a contact and no `attached_at` was joined before that limit
 * existed: it can hold visits of any date. Nothing adds to it any more.
 */
export const visitorSessions = pgTable(
  'visitor_sessions',
  {
    id: text('id').primaryKey().$defaultFn(createId),
    externalSessionId: varchar('external_session_id', { length: 255 }).notNull(),
    product: varchar('product', { length: 50 }).notNull().default(UNKNOWN_VISIT_PRODUCT),
    fingerprint: varchar('fingerprint', { length: 255 }),
    contactId: text('contact_id').references(() => contacts.id),
    identified: boolean('identified').notNull().default(false),
    attachedAt: timestamp('attached_at', { withTimezone: true }),
    // Set only while the visits a browser reports join this row: a hash of its
    // product and random id, never the id itself, and the moments between which
    // a visit was made to join it, whenever it arrives.
    followsBrowser: varchar('follows_browser', { length: 64 }),
    followFrom: timestamp('follow_from', { withTimezone: true }),
    followUntil: timestamp('follow_until', { withTimezone: true }),
    ipCity: varchar('ip_city', { length: 100 }),
    ipCountry: varchar('ip_country', { length: 100 }),
    deviceType: varchar('device_type', { length: 50 }),
    browser: varchar('browser', { length: 100 }),
    os: varchar('os', { length: 100 }),
    language: varchar('language', { length: 35 }),
    referrer: text('referrer'),
    utmSource: varchar('utm_source', { length: 255 }),
    utmMedium: varchar('utm_medium', { length: 255 }),
    utmCampaign: varchar('utm_campaign', { length: 255 }),
    utmTerm: varchar('utm_term', { length: 255 }),
    utmContent: varchar('utm_content', { length: 255 }),
    pageViewCount: integer('page_view_count').notNull().default(0),
    duration: integer('duration'),
    metadata: jsonb('metadata'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('visitor_sessions_contact_id_idx').on(table.contactId),
    uniqueIndex('visitor_sessions_browser_uniq')
      .on(table.product, table.externalSessionId)
      .where(sql`contact_id IS NULL`),
    uniqueIndex('visitor_sessions_attached_uniq')
      .on(table.externalSessionId)
      .where(sql`attached_at IS NOT NULL`),
    uniqueIndex('visitor_sessions_follows_uniq')
      .on(table.followsBrowser)
      .where(sql`follows_browser IS NOT NULL`),
  ],
)
