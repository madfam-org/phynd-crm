import { contacts, leads, taggables, tags } from '@phynd/db/schema'
import { type SQL, and, eq, exists, inArray, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '../context'

// Which leads are test traffic (G5 of docs/LEAD_INTAKE_GAPS_AND_ENRICHMENT_2026-11-16.md).
// A rule on what the lead carries, never a list of people. The one-off sweep
// (`scripts/sweep-test-leads.mjs`) applies the same constants.

/** Sources that only ever carry synthetic traffic (smoke tests, probes). */
export const TEST_LEAD_SOURCES = ['provisioning_smoke', 'synthetic-probe'] as const

/**
 * Addresses no real person writes from: a reserved domain (RFC 2606 / 6761) or
 * an end-to-end local part (`e2e-…@`, `e2e+…@`). One pattern for JavaScript
 * and for Postgres (`~`), matched against the lower-case address.
 */
export const TEST_EMAIL_PATTERN =
  '(^e2e([-+._][^@]*)?@)|(@([^@]+[.])?(example[.](com|net|org)|invalid|test|example|localhost)$)'

/** Test runs label the name they submit: `[e2e]`, `[test]`, `[prueba]`. */
export const TEST_NAME_PATTERN = '\\[(e2e|test|prueba)\\]'

/** The tag that marks a lead as a test by hand or by the sweep. */
export const TEST_LEAD_TAG = 'test'

/** The same rule without a database (tags aside). */
export function isTestLead(input: {
  source?: string | null
  email?: string | null
  name?: string | null
}): boolean {
  const source = input.source?.trim().toLowerCase() ?? ''
  if ((TEST_LEAD_SOURCES as readonly string[]).includes(source)) return true
  if (new RegExp(TEST_EMAIL_PATTERN).test(input.email?.trim().toLowerCase() ?? '')) return true
  return new RegExp(TEST_NAME_PATTERN, 'i').test(input.name ?? '')
}

/** SQL: the contact is test traffic by rule. Never null, so `not` works on it. */
export function testContactCondition(): SQL {
  return sql`coalesce(${or(
    sql`lower(trim(${contacts.email})) ~ ${TEST_EMAIL_PATTERN}`,
    sql`${contacts.name} ~* ${TEST_NAME_PATTERN}`,
  )}, false)`
}

/**
 * SQL: the lead is test traffic by rule or carries the tag. For a query that
 * joins `contacts` (a left join is fine). Never null, so `not` works on it.
 */
export function testLeadCondition(db: ServiceContext['db']): SQL {
  const tagged = exists(
    db
      .select({ one: sql`1` })
      .from(taggables)
      .innerJoin(tags, eq(tags.id, taggables.tagId))
      .where(
        and(
          eq(taggables.entityType, 'lead'),
          eq(taggables.entityId, leads.id),
          sql`lower(${tags.name}) = ${TEST_LEAD_TAG}`,
        ),
      ),
  )
  return sql`coalesce(${or(
    inArray(sql`lower(${leads.source})`, [...TEST_LEAD_SOURCES]),
    sql`lower(trim(${contacts.email})) ~ ${TEST_EMAIL_PATTERN}`,
    sql`${contacts.name} ~* ${TEST_NAME_PATTERN}`,
    tagged,
  )}, false)`
}
