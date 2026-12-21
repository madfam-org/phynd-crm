/**
 * Lead transfer requests on a real Postgres: what only the database can prove.
 *
 * - One pending request per lead (the partial unique index), whoever asks.
 * - Approving marks the request and moves the lead in one commit; when the
 *   lead moved since the request, nothing changes and the request stays
 *   pending.
 * - An approval and a decline racing on one request: exactly one wins.
 * - A sales_rep cannot change an owner directly.
 *
 * Runs only when PHYND_LEAD_TRANSFER_IT_DATABASE_URL is set (a Postgres URL
 * whose user may create databases): the E2E workflow sets it. Setup drops and
 * re-creates the database `phynd_crm_lead_transfer_it` on that server and
 * migrates it with scripts/db-migrate.mjs (the deploy migrator), so the
 * migration under test is the one that ships. All data is invented.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { type Database, getDb } from '@phynd/db'
import { leadTransferRequests, leads, pipelineStages, pipelines, users } from '@phynd/db/schema'
import type { CacheManagerLike } from '@phynd/federation'
import type { AuthContext } from '@phynd/types/auth'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../context'
import { ConflictError, ForbiddenError } from '../errors'
import { LeadTransfersService } from '../leads/lead-transfers.service'
import { LeadsService } from '../leads/leads.service'

const IT_DATABASE_URL = process.env.PHYND_LEAD_TRANSFER_IT_DATABASE_URL?.trim() ?? ''
const ENABLED = IT_DATABASE_URL !== ''
// The CI step sets this, so it can never pass by skipping.
if (process.env.PHYND_LEAD_TRANSFER_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_LEAD_TRANSFER_IT_REQUIRED is set but the database URL is missing')
}

const TENANT = 'lead_transfer_it'
const DB_NAME = 'phynd_crm_lead_transfer_it'
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

const MANAGER = '10000000-0000-4000-8000-000000000001'
const REP = '10000000-0000-4000-8000-000000000002'
const OTHER_REP = '10000000-0000-4000-8000-000000000003'

const noCache: CacheManagerLike = {
  get: async () => null,
  set: async () => undefined,
  invalidate: async () => undefined,
  invalidatePattern: async () => undefined,
  getStale: async () => null,
}

let db: Database
let stageId = ''
let pipelineId = ''

function as(crmUserId: string, role: string): ServiceContext {
  const auth: AuthContext = {
    userId: `sub-${crmUserId}`,
    januaSub: `sub-${crmUserId}`,
    crmUserId,
    tenantId: TENANT,
    roles: [role],
    scopes: [],
    accessToken: '',
  }
  return { db, cache: noCache, auth, tenantId: TENANT }
}

const manager = () => new LeadTransfersService(as(MANAGER, 'manager'))
const rep = () => new LeadTransfersService(as(REP, 'sales_rep'))
const otherRep = () => new LeadTransfersService(as(OTHER_REP, 'sales_rep'))

async function newLead(ownerId: string | null): Promise<string> {
  const [row] = await db
    .insert(leads)
    .values({ pipelineId, stageId, source: 'it', ownerId })
    .returning({ id: leads.id })
  if (!row) throw new Error('lead not created')
  return row.id
}

async function ownerOf(leadId: string) {
  const [row] = await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, leadId))
  return row?.ownerId ?? null
}

async function requestRow(id: string) {
  const [row] = await db.select().from(leadTransferRequests).where(eq(leadTransferRequests.id, id))
  return row
}

async function dropDatabase(admin: Database) {
  const existing = (await admin.execute(
    sql`select 1 from pg_database where datname = ${DB_NAME}`,
  )) as unknown as unknown[]
  if (existing.length > 0) await admin.execute(sql.raw(`drop database ${DB_NAME} with (force)`))
}

describe.skipIf(!ENABLED)('lead transfer requests on Postgres', () => {
  beforeAll(async () => {
    const tenantUrl = new URL(IT_DATABASE_URL)
    tenantUrl.pathname = `/${DB_NAME}`
    process.env.DATABASE_URL = IT_DATABASE_URL
    process.env[`DATABASE_URL_${TENANT.toUpperCase()}`] = tenantUrl.toString()

    const admin = getDb('madfam')
    await dropDatabase(admin)
    await admin.execute(sql.raw(`create database ${DB_NAME}`))
    execFileSync(
      'node',
      [
        'scripts/db-migrate.mjs',
        '--apply',
        '--database-env',
        `DATABASE_URL_${TENANT.toUpperCase()}`,
      ],
      { cwd: REPO_ROOT, env: process.env, stdio: 'pipe' },
    )

    db = getDb(TENANT)
    await db.insert(users).values([
      { id: MANAGER, email: 'gerente@lead-transfer-it.test', name: 'Gerente', role: 'manager' },
      { id: REP, email: 'ventas@lead-transfer-it.test', name: 'Ventas', role: 'sales_rep' },
      { id: OTHER_REP, email: 'otra@lead-transfer-it.test', name: 'Otra', role: 'sales_rep' },
    ])
    const [pipeline] = await db
      .insert(pipelines)
      .values({ name: 'Ventas', isDefault: true })
      .returning()
    pipelineId = pipeline?.id ?? ''
    const [stage] = await db
      .insert(pipelineStages)
      .values({ pipelineId, name: 'Nuevo', position: 0 })
      .returning()
    stageId = stage?.id ?? ''
  }, 120_000)

  afterAll(async () => {
    const admin = getDb('madfam')
    await (db as unknown as { $client?: { end(): Promise<void> } })?.$client?.end()
    await dropDatabase(admin)
    await (admin as unknown as { $client?: { end(): Promise<void> } })?.$client?.end()
  }, 60_000)

  it('keeps one pending request per lead, whoever asks', async () => {
    const leadId = await newLead(MANAGER)
    await rep().request({ leadId, reason: 'Conozco a la empresa' })

    await expect(rep().request({ leadId, reason: 'Otra vez' })).rejects.toThrow(ConflictError)
    await expect(otherRep().request({ leadId, reason: 'Yo también' })).rejects.toThrow(
      ConflictError,
    )
    // The index itself, not only the service.
    await expect(
      db.insert(leadTransferRequests).values({
        leadId,
        fromOwnerId: MANAGER,
        toOwnerId: OTHER_REP,
        requestedBy: OTHER_REP,
        reason: 'Directo',
      }),
    ).rejects.toThrow()

    const pending = await db
      .select()
      .from(leadTransferRequests)
      .where(
        sql`${leadTransferRequests.leadId} = ${leadId} and ${leadTransferRequests.status} = 'pending'`,
      )
    expect(pending).toHaveLength(1)
  })

  it('allows a new request once the previous one is decided', async () => {
    const leadId = await newLead(MANAGER)
    const first = await rep().request({ leadId, reason: 'Primera' })
    await manager().decline(first.id, 'Todavía no')

    const second = await rep().request({ leadId, reason: 'Segunda' })
    expect(second.status).toBe('pending')
    expect((await requestRow(first.id))?.status).toBe('declined')
  })

  it('approving marks the request and moves the lead in one commit', async () => {
    const leadId = await newLead(MANAGER)
    const request = await rep().request({ leadId, reason: 'Conozco a la empresa' })

    await manager().approve(request.id)

    const row = await requestRow(request.id)
    expect(row).toMatchObject({ status: 'approved', decidedBy: MANAGER })
    expect(row?.decidedAt).toBeInstanceOf(Date)
    expect(await ownerOf(leadId)).toBe(REP)
    // The requester heard of it.
    const told = (await db.execute(
      sql`select count(*)::int as n from notifications where user_id = ${REP} and entity_id = ${leadId}`,
    )) as unknown as { n: number }[]
    expect(told[0]?.n).toBe(1)
  })

  it('changes nothing when the lead moved since the request', async () => {
    const leadId = await newLead(null)
    const request = await rep().request({ leadId, reason: 'Nadie lo atiende' })
    // Meanwhile the manager gives the lead to someone else directly.
    await new LeadsService(as(MANAGER, 'manager')).update(leadId, { ownerId: OTHER_REP })

    await expect(manager().approve(request.id)).rejects.toThrow(ConflictError)

    expect(await ownerOf(leadId)).toBe(OTHER_REP)
    expect(await requestRow(request.id)).toMatchObject({
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
    })
    // Declining it is still possible.
    await manager().decline(request.id, 'Ya tiene responsable')
    expect((await requestRow(request.id))?.status).toBe('declined')
  })

  it('lets exactly one of an approval and a decline win', async () => {
    const leadId = await newLead(MANAGER)
    const request = await rep().request({ leadId, reason: 'Carrera' })

    const results = await Promise.allSettled([
      manager().approve(request.id),
      new LeadTransfersService(as(MANAGER, 'manager')).decline(request.id, 'No'),
    ])

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(loser.reason).toBeInstanceOf(ConflictError)
    const row = await requestRow(request.id)
    expect(await ownerOf(leadId)).toBe(row?.status === 'approved' ? REP : MANAGER)
  })

  it('refuses a direct owner change from a sales_rep and leaves the owner', async () => {
    const leadId = await newLead(MANAGER)
    await expect(
      new LeadsService(as(REP, 'sales_rep')).update(leadId, { ownerId: REP }),
    ).rejects.toThrow(ForbiddenError)
    expect(await ownerOf(leadId)).toBe(MANAGER)
  })

  it('refuses a decided request without a decision time (check constraint)', async () => {
    const leadId = await newLead(MANAGER)
    await expect(
      db.insert(leadTransferRequests).values({
        leadId,
        fromOwnerId: MANAGER,
        toOwnerId: REP,
        requestedBy: REP,
        reason: 'Sin fecha',
        status: 'approved',
      }),
    ).rejects.toThrow()
  })
})
