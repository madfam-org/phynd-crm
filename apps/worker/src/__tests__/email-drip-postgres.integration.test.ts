/**
 * Who the follow-up email series writes to, on a real Postgres: never a person
 * who withdrew, a deleted lead or a test entry, whatever was queued before.
 *
 * Real: the job processor, services, SQL, migrations, the email service and
 * its provider SDK. Replaced: the HTTP call to the email provider (an
 * in-memory outbox) and the job queue. All data is synthetic.
 *
 * Runs only when PHYND_EMAIL_DRIP_IT_DATABASE_URL is set (a Postgres URL
 * whose user may create databases); it drops and re-creates the database
 * `phynd_crm_email_drip_it`.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { type Database, getDb } from '@phynd/db'
import {
  consentRecords,
  contacts,
  leads,
  pipelineStages,
  pipelines,
  suppressionEntries,
} from '@phynd/db/schema'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const queue = vi.hoisted(() => ({ jobs: [] as unknown[] }))
vi.mock('bullmq', () => ({
  Queue: class {
    async add(_job: string, data: unknown) {
      queue.jobs.push(data)
    }
    async close() {}
  },
}))
vi.mock('../queues', () => ({ createRedisConnection: () => ({}) }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { processEmailDrip } from '../processors/email-drip'

const IT_DATABASE_URL = process.env.PHYND_EMAIL_DRIP_IT_DATABASE_URL?.trim() ?? ''
const ENABLED = IT_DATABASE_URL !== ''
if (process.env.PHYND_EMAIL_DRIP_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_EMAIL_DRIP_IT_REQUIRED is set but the database URL is missing')
}

const DB_NAME = 'phynd_crm_email_drip_it'
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PERSON = 'lead-01@synthetic.internal'

let db: Database
let stage = { pipelineId: '', stageId: '' }
let outbox: string[] = []

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input)
  if (url !== 'https://api.resend.com/emails') throw new Error('outbound request refused in tests')
  outbox.push(String(JSON.parse(String(init?.body)).to))
  return Response.json({ id: `message_synthetic_${outbox.length}` })
}

async function seedLead(email = PERSON): Promise<{ leadId: string; contactId: string }> {
  const [contact] = await db
    .insert(contacts)
    .values({ name: 'Persona Sintética 01', email })
    .returning()
  const [lead] = await db
    .insert(leads)
    .values({ ...stage, contactId: contact?.id, source: 'tezca_interest:feature_synthetic' })
    .returning()
  if (!contact || !lead) throw new Error('lead not created')
  return { leadId: lead.id, contactId: contact.id }
}

async function step(leadId: string, number: number): Promise<void> {
  await processEmailDrip({ id: 'job_synthetic', data: { leadId, step: number } } as never)
}

const SENT = { sent: 1, nextQueued: 1 }
const SILENT = { sent: 0, nextQueued: 0 }

const CASES: Array<{ id: string; expected: object; run: () => Promise<void> }> = [
  {
    id: 'drip/eligible lead gets the step it was queued for',
    expected: SENT,
    run: async () => step((await seedLead()).leadId, 0),
  },
  {
    id: 'drip/unsubscribed lead',
    expected: SILENT,
    run: async () => {
      const { leadId } = await seedLead()
      await db.update(leads).set({ unsubscribed: true }).where(eq(leads.id, leadId))
      await step(leadId, 1)
    },
  },
  {
    id: 'drip/suppressed address',
    expected: SILENT,
    run: async () => {
      const { leadId } = await seedLead()
      await db.insert(suppressionEntries).values({
        identifier: PERSON,
        channel: 'email',
        reason: 'unsubscribe',
        source: 'synthetic',
      })
      await step(leadId, 1)
    },
  },
  {
    id: 'drip/email consent revoked',
    expected: SILENT,
    run: async () => {
      const { leadId } = await seedLead()
      await db.insert(consentRecords).values({
        identifier: PERSON,
        channel: 'email',
        status: 'revoked',
        source: 'synthetic',
      })
      await step(leadId, 1)
    },
  },
  {
    id: 'drip/lead deleted after it was queued',
    expected: SILENT,
    run: async () => {
      const { leadId } = await seedLead()
      await db.update(leads).set({ deletedAt: new Date() }).where(eq(leads.id, leadId))
      await step(leadId, 1)
    },
  },
  {
    id: 'drip/contact deleted after it was queued',
    expected: SILENT,
    run: async () => {
      const { leadId, contactId } = await seedLead()
      await db.update(contacts).set({ deletedAt: new Date() }).where(eq(contacts.id, contactId))
      await step(leadId, 1)
    },
  },
  {
    id: 'drip/test entry',
    expected: SILENT,
    run: async () => step((await seedLead('person@example.test')).leadId, 0),
  },
]

describe.skipIf(!ENABLED)('email series recipients on Postgres', () => {
  beforeAll(async () => {
    const url = new URL(IT_DATABASE_URL)
    url.pathname = `/${DB_NAME}`
    process.env.DATABASE_URL = url.toString()
    process.env.DATABASE_URL_DRIP_ADMIN = IT_DATABASE_URL
    const admin = getDb('drip_admin')
    await admin.execute(sql.raw(`drop database if exists ${DB_NAME} with (force)`))
    await admin.execute(sql.raw(`create database ${DB_NAME}`))
    execFileSync('node', ['scripts/db-migrate.mjs', '--apply'], {
      cwd: REPO_ROOT,
      env: process.env,
      stdio: 'pipe',
    })
    db = getDb()
    const [pipeline] = await db.insert(pipelines).values({ name: 'Ventas' }).returning()
    const pipelineId = pipeline?.id ?? ''
    const [first] = await db
      .insert(pipelineStages)
      .values({ pipelineId, name: 'Nuevo', position: 0 })
      .returning()
    stage = { pipelineId, stageId: first?.id ?? '' }
  }, 600_000)

  afterAll(async () => {
    await getDb('drip_admin').execute(sql.raw(`drop database if exists ${DB_NAME} with (force)`))
  })

  beforeEach(async () => {
    vi.stubGlobal('fetch', fakeFetch)
    vi.stubEnv('RESEND_API_KEY', 'DUMMY_TEST_KEY_DO_NOT_USE')
    vi.stubEnv('EMAIL_ALLOWLIST_DOMAINS', '')
    outbox = []
    queue.jobs.length = 0
    await db.execute(
      sql`truncate contacts, leads, consent_records, suppression_entries, campaign_email_events cascade`,
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  for (const { id, expected, run } of CASES) {
    it(id, async () => {
      await run()
      const observed = { sent: outbox.length, nextQueued: queue.jobs.length }
      expect(observed).toEqual(expected)
    })
  }
})
