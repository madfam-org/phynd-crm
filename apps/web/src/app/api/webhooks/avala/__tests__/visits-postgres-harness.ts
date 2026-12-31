/**
 * Shared by the tests of Avala's visits on a real Postgres. They send signed
 * events to the receiver and read what it stored. All data is synthetic.
 *
 * They run only when PHYND_VISIT_LIMIT_IT_DATABASE_URL is set (a Postgres URL
 * whose user may create databases): the E2E workflow sets it. Each test file
 * drops and re-creates its own database.
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { type Database, getDb } from '@phynd/db'
import {
  contacts,
  pipelineStages,
  pipelines,
  visitorPageViews,
  visitorSessions,
} from '@phynd/db/schema'
import { createServiceContext } from '@phynd/services'
import { eq, isNull, sql } from 'drizzle-orm'
import { expect, vi } from 'vitest'
import { POST } from '../route'

const IT_DATABASE_URL = process.env.PHYND_VISIT_LIMIT_IT_DATABASE_URL?.trim() ?? ''
export const ENABLED = IT_DATABASE_URL !== ''
// The CI step sets this, so it can never pass by skipping.
if (process.env.PHYND_VISIT_LIMIT_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_VISIT_LIMIT_IT_REQUIRED is set but the database URL is missing')
}

export const REPO_ROOT = fileURLToPath(new URL('../../../../../../../../', import.meta.url))
const SECRET = 'DUMMY_WEBHOOK_SECRET_DO_NOT_USE'
export const ANA = 'persona-01@synthetic.internal'
export const LUIS = 'persona-02@synthetic.internal'
export const BROWSER = 'browser-one'
export const FORM_AT = new Date('2026-12-30T18:00:00.000Z')

let db: Database
let events = 0

/** `FORM_AT` moved by whole days and seconds. */
export function at(days: number, seconds = 0): Date {
  return new Date(FORM_AT.getTime() + (days * 86_400 + seconds) * 1000)
}

/** Posts one signed Avala event to the receiver. */
export async function send(
  type: string,
  occurredAt: Date,
  payload: Record<string, unknown>,
  eventId = `avala:${type}:${++events}:v1`,
): Promise<string> {
  const body = JSON.stringify({
    schema_version: '1',
    event_id: eventId,
    event_type: `avala.${type}`,
    source: 'avala',
    occurred_at: occurredAt.toISOString(),
    payload,
  })
  const ts = Math.floor(Date.now() / 1000)
  const hmac = crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex')
  const res = await POST(
    new Request('http://localhost/api/webhooks/avala', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-madfam-signature': `t=${ts},v1=${hmac}` },
      body,
    }),
  )
  expect(res.status).toBe(200)
  return ((await res.json()) as { status: string }).status
}

export const visit = (url: string, when: Date, sessionId = BROWSER) =>
  send('visitor.page_viewed', when, { sessionId, url, title: 'page_view' })

export const search = (query: string, when: Date) =>
  send('search.performed', when, { sessionId: BROWSER, query, searchType: 'EC_STANDARDS' })

/** Avala's interest form, as `createLead` sends it, with the browser's identifier. */
export const form = (
  id: string,
  email: string,
  when = FORM_AT,
  sessionId: string | null = BROWSER,
) =>
  send(
    'lead.captured',
    when,
    {
      lead: { id, email, name: 'Persona Sintética', source: 'ec_waitlist', ecCode: 'EC0000' },
      attribution: { sourcePage: '/ec/EC0000', intent: 'waitlist', sessionId },
    },
    `avala:lead.captured:lead:${id}:v1`,
  )

export function serviceContext() {
  return createServiceContext(db, {} as never, {
    userId: 'service:it',
    tenantId: 'madfam',
    roles: ['service'],
    scopes: [],
    accessToken: '',
  })
}

/** The pages joined to a person, oldest first. */
export async function joinedPages(email: string): Promise<string[]> {
  const rows = await db
    .select({ url: visitorPageViews.url })
    .from(visitorPageViews)
    .innerJoin(visitorSessions, eq(visitorSessions.id, visitorPageViews.sessionId))
    .innerJoin(contacts, eq(contacts.id, visitorSessions.contactId))
    .where(eq(contacts.email, email))
    .orderBy(visitorPageViews.viewedAt)
  return rows.map((row) => path(row.url))
}

/** The pages that carry no name, oldest first. */
export async function namelessPages(): Promise<string[]> {
  const rows = await db
    .select({ url: visitorPageViews.url })
    .from(visitorPageViews)
    .innerJoin(visitorSessions, eq(visitorSessions.id, visitorPageViews.sessionId))
    .where(isNull(visitorSessions.contactId))
    .orderBy(visitorPageViews.viewedAt)
  return rows.map((row) => path(row.url))
}

export const path = (url: string) => url.replace('https://avala.studio', '')

export async function contactOf(email: string) {
  const [contact] = await db.select().from(contacts).where(eq(contacts.email, email))
  if (!contact) throw new Error(`no contact ${email}`)
  return contact
}

/** Creates the file's database with every migration, and one pipeline for the leads. */
export async function startDatabase(name: string): Promise<Database> {
  const url = new URL(IT_DATABASE_URL)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  process.env.DATABASE_URL_VISIT_LIMIT_ADMIN = IT_DATABASE_URL
  const admin = getDb('visit_limit_admin')
  await admin.execute(sql.raw(`drop database if exists ${name} with (force)`))
  await admin.execute(sql.raw(`create database ${name}`))
  execFileSync('node', ['scripts/db-migrate.mjs', '--apply'], {
    cwd: REPO_ROOT,
    env: process.env,
    stdio: 'pipe',
  })
  db = getDb()
  const [pipeline] = await db
    .insert(pipelines)
    .values({ name: 'Ventas', isDefault: true })
    .returning()
  await db
    .insert(pipelineStages)
    .values({ pipelineId: pipeline?.id ?? '', name: 'Nuevo', position: 0 })
  return db
}

export async function dropDatabase(name: string) {
  await getDb('visit_limit_admin').execute(sql.raw(`drop database if exists ${name} with (force)`))
}

/** Before each test: no rows, no email leaves, and only the settings a test sets. */
export async function startEmpty() {
  vi.stubGlobal('fetch', async () => {
    throw new Error('outbound request refused in tests')
  })
  vi.stubEnv('PHYND_CRM_EVENTS_SECRET', SECRET)
  vi.stubEnv('LEADS_NOTIFY_EMAIL', '')
  vi.stubEnv('PHYND_CRM_LEAD_ACK_ENABLED', '')
  vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', '')
  await db.execute(
    sql`truncate contacts, leads, conversions, visitor_sessions, visitor_page_views, lead_scoring_rules, webhook_events cascade`,
  )
}
