/**
 * Organizations on a real Postgres: what only the database can prove.
 *
 * - Every spelling of one company is one organization, two companies never are,
 *   and an answer that names no company («n/a») makes none.
 * - A contact whose company is corrected moves, with nothing else to update.
 * - The page counts days as Mexico City does, adds only measured time, and
 *   leaves out deleted people, test traffic and other organizations.
 *
 * Runs only when PHYND_ORGANIZATIONS_IT_DATABASE_URL is set (a Postgres URL
 * whose user may create databases): the E2E workflow sets it. Setup drops and
 * re-creates the database `phynd_crm_organizations_it` on that server and
 * migrates it with scripts/db-migrate.mjs (the deploy migrator), so the
 * migration under test is the one that ships. All data is invented.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resetFeatureFlags, setFeatureFlags } from '@phynd/config/features'
import { type Database, getDb } from '@phynd/db'
import {
  contacts,
  conversions,
  leads,
  pipelineStages,
  pipelines,
  visitorPageViews,
  visitorSessions,
} from '@phynd/db/schema'
import type { CacheManagerLike } from '@phynd/federation'
import type { AuthContext } from '@phynd/types/auth'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../context'
import {
  ORGANIZATIONS_PAGE_SIZE,
  OrganizationsService,
} from '../organizations/organizations.service'

const IT_DATABASE_URL = process.env.PHYND_ORGANIZATIONS_IT_DATABASE_URL?.trim() ?? ''
const ENABLED = IT_DATABASE_URL !== ''
// The CI step sets this, so it can never pass by skipping.
if (process.env.PHYND_ORGANIZATIONS_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_ORGANIZATIONS_IT_REQUIRED is set but the database URL is missing')
}

const TENANT = 'organizations_it'
const DB_NAME = 'phynd_crm_organizations_it'
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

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

function serviceAs(roles: string[]): OrganizationsService {
  const auth: AuthContext = {
    userId: 'reader',
    januaSub: 'reader',
    crmUserId: '10000000-0000-4000-8000-000000000001',
    tenantId: TENANT,
    roles,
    scopes: [],
    accessToken: '',
  }
  const ctx: ServiceContext = { db, cache: noCache, auth, tenantId: TENANT }
  return new OrganizationsService(ctx)
}
const staff = () => serviceAs(['sales_rep'])

let people = 0
async function person(values: Partial<typeof contacts.$inferInsert> = {}) {
  people += 1
  const [row] = await db
    .insert(contacts)
    .values({ name: `Persona ${people}`, email: `persona${people}@ficticia.example.mx`, ...values })
    .returning()
  if (!row) throw new Error('contact not created')
  return row
}

async function request(contactId: string, values: Partial<typeof leads.$inferInsert> = {}) {
  await db.insert(leads).values({ contactId, pipelineId, stageId, source: 'web', ...values })
}

let sessions = 0
async function visit(contactId: string, pages: [viewedAt: string, seconds: number | null][]) {
  sessions += 1
  const [session] = await db
    .insert(visitorSessions)
    .values({
      externalSessionId: `visita-${sessions}`,
      product: 'avala',
      contactId,
      startedAt: new Date(pages[0]?.[0] ?? 0),
    })
    .returning({ id: visitorSessions.id })
  await db.insert(visitorPageViews).values(
    pages.map(([viewedAt, duration]) => ({
      sessionId: session?.id ?? '',
      url: 'https://ficticia.example.mx/',
      viewedAt: new Date(viewedAt),
      duration,
    })),
  )
}

async function billing(contactId: string, type: string, at: string, planId: string | null) {
  await db.insert(conversions).values({
    contactId,
    type,
    convertedAt: new Date(at),
    metadata: { plan_id: planId, subscription_id: 'sub-1' },
  })
}

async function keyOf(company: string): Promise<string | null> {
  const [row] = (await db.execute(
    sql`select normalized_company_key(${company}) as key`,
  )) as unknown as { key: string | null }[]
  return row?.key ?? null
}

async function dropDatabase(admin: Database) {
  const existing = (await admin.execute(
    sql`select 1 from pg_database where datname = ${DB_NAME}`,
  )) as unknown as unknown[]
  if (existing.length > 0) await admin.execute(sql.raw(`drop database ${DB_NAME} with (force)`))
}

describe.skipIf(!ENABLED)('organizations on Postgres', () => {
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

  beforeEach(async () => {
    for (const table of [conversions, visitorSessions, leads, contacts]) await db.delete(table)
  })

  describe('the company key', () => {
    it.each([
      [
        'Fundición Ñandú',
        ['FUNDICION NANDU', ' fundición  ñandú ', 'Fundición-Ñandú, S.A. de C.V.'],
      ],
      [
        'Taller Uno',
        ['Taller Uno SA de CV', 'TALLER UNO, S. DE R.L.', 'Taller Uno S.A.P.I. de C.V.'],
      ],
      ['Colegio Dos', ['Colegio Dos A.C.', '«Colegio Dos», S.C.', 'colegio dos…']],
      ['Acme', ['ACME, Inc.', 'Acme LLC', 'acme™ Ltd.']],
      ['東京工業', [' 東京工業 ']],
    ])('is one for every spelling of %s', async (name, spellings) => {
      const key = await keyOf(name)
      expect(key).toMatch(/^[0-9a-f]{32}$/)
      for (const spelling of spellings)
        expect([spelling, await keyOf(spelling)]).toEqual([spelling, key])
    })

    it.each([
      ['Taller Uno', 'Taller Dos'],
      ['Grupo Casa', 'Grupo Casas'],
      ['Visa', 'Vi'],
      ['Mecánica', 'Mecánica SC Norte'],
      ['3M', '3'],
    ])('is not the same for %s and %s', async (one, other) => {
      expect(await keyOf(one)).not.toBe(await keyOf(other))
    })

    it.each(['', '  ', '-', 'N/A', 'n.a.', 'Ninguna', 'No aplica', 'Independiente', 'x', '...'])(
      'is none for «%s», which names no company',
      async (answer) => {
        expect(await keyOf(answer)).toBeNull()
      },
    )

    it('follows a corrected company with nothing else to update', async () => {
      const contact = await person({ company: 'Taler Uno' })
      await db.update(contacts).set({ company: 'Taller Uno' }).where(eq(contacts.id, contact.id))
      const page = await staff().list()
      expect(page.items.map((item) => item.name)).toEqual(['Taller Uno'])
      expect(page.items[0]?.id).toBe(await keyOf('Taller Uno'))
    })
  })

  describe('the list', () => {
    it('counts people, customers and requests, latest activity first', async () => {
      const quiet = await person({ company: 'Callada' })
      const buyer = await person({ company: 'Activa, S.A. de C.V.', lifecycleStage: 'customer' })
      const colleague = await person({ company: 'Activa' })
      await person({ company: 'Activa' })
      await request(buyer.id, { createdAt: new Date('2026-11-02T18:00:00Z') })
      await request(colleague.id, { createdAt: new Date('2026-11-01T18:00:00Z') })
      await visit(colleague.id, [['2026-11-05T18:00:00Z', 30]])
      await person({ company: null })

      const page = await staff().list()
      expect(page).toMatchObject({ total: 2, page: 1, pageCount: 1 })
      expect(page.items).toEqual([
        {
          id: await keyOf('activa'),
          name: 'Activa',
          people: 3,
          customers: 1,
          requests: 2,
          lastActivityAt: new Date('2026-11-05T18:00:00Z'),
        },
        {
          id: quiet.companyKey,
          name: 'Callada',
          people: 1,
          customers: 0,
          requests: 0,
          lastActivityAt: null,
        },
      ])
    })

    it('leaves out deleted people and test traffic', async () => {
      await person({ company: 'Borrada', deletedAt: new Date() })
      await person({ company: 'Prueba Uno', email: 'e2e-1@ficticia.example.mx' })
      await person({ company: 'Prueba Dos', name: '[test] Persona' })
      const real = await person({ company: 'Real' })
      await request(real.id, { deletedAt: new Date() })
      await request(real.id, { source: 'synthetic-probe' })
      await request(real.id)

      const page = await staff().list()
      expect(page.items.map(({ name, requests }) => ({ name, requests }))).toEqual([
        { name: 'Real', requests: 1 },
      ])
    })

    it('searches any spelling, literally', async () => {
      await person({ company: 'Taller Uno SA' })
      await person({ company: 'Taller Uno' })
      await person({ company: 'Taller Uno' })
      await person({ company: 'Otra 100%' })

      const found = await staff().list({ query: 'uno sa' })
      // Found by the spelling of one of its people; all of them count.
      expect(found.items).toMatchObject([{ name: 'Taller Uno', people: 3 }])
      expect((await staff().list({ query: '%' })).items).toMatchObject([{ name: 'Otra 100%' }])
      expect(await staff().list({ query: 'nada parecido' })).toMatchObject({ items: [], total: 0 })
    })

    it('pages without losing or repeating one', async () => {
      const names = Array.from(
        { length: ORGANIZATIONS_PAGE_SIZE + 3 },
        (_, i) => `Empresa ${String(i).padStart(3, '0')}`,
      )
      await db.insert(contacts).values(names.map((name) => ({ name, company: name })))
      const first = await staff().list({ page: 1 })
      const last = await staff().list({ page: 99 })
      expect(first).toMatchObject({ total: names.length, page: 1, pageCount: 2 })
      expect(last.page).toBe(2)
      expect([...first.items, ...last.items].map((item) => item.name)).toEqual(names)
    })
  })

  describe('one organization', () => {
    it('is null when nobody live belongs to it', async () => {
      const gone = await person({ company: 'Borrada', deletedAt: new Date() })
      expect(await staff().getById(gone.companyKey ?? '')).toBeNull()
      expect(await staff().getById('no-such-key')).toBeNull()
    })

    it('joins what its people said and opened, and nobody else', async () => {
      const ana = await person({ name: 'Ana', company: 'Taller Uno', lifecycleStage: 'customer' })
      const beto = await person({
        name: 'Beto',
        company: 'TALLER UNO, S.A.',
        visitJoinRefusedAt: new Date('2026-11-01T00:00:00Z'),
      })
      await person({ name: 'Caro', company: 'Taller Uno' })
      const stranger = await person({ name: 'Extraña', company: 'Otra' })

      await request(ana.id, { createdAt: new Date('2026-10-01T18:00:00Z'), status: 'contacted' })
      await request(beto.id, { createdAt: new Date('2026-10-03T18:00:00Z') })
      await request(stranger.id)
      await visit(ana.id, [
        // One evening in Mexico City, two dates in UTC.
        ['2026-11-10T23:30:00Z', 60],
        ['2026-11-11T05:30:00Z', null],
        ['2026-11-12T18:00:00Z', 45],
      ])
      await visit(ana.id, [['2026-11-12T20:00:00Z', 15]])
      await visit(stranger.id, [['2026-11-20T18:00:00Z', 999]])
      await billing(ana.id, 'dhanam_subscription_created', '2026-11-13T18:00:00Z', 'taller-pro')
      await billing(ana.id, 'dhanam_payment_succeeded', '2026-11-13T18:00:01Z', 'pago-suelto')
      await billing(stranger.id, 'dhanam_subscription_created', '2026-11-13T18:00:00Z', 'otro')

      const found = await staff().getById(ana.companyKey ?? '')
      expect(found).toMatchObject({ name: 'Taller Uno', otherNames: ['TALLER UNO, S.A.'] })
      expect(found?.people).toMatchObject([
        {
          name: 'Ana',
          lifecycleStage: 'customer',
          health: 'ok',
          requests: 1,
          days: 2,
          seconds: 120,
          lastVisitAt: new Date('2026-11-12T20:00:00Z'),
          visitsRefused: false,
        },
        {
          name: 'Beto',
          requests: 1,
          days: 0,
          seconds: null,
          lastVisitAt: null,
          visitsRefused: true,
        },
        { name: 'Caro', requests: 0, days: 0, visitsRefused: false },
      ])
      expect(found?.requests).toMatchObject([
        { contactName: 'Beto', status: 'new', source: 'web' },
        { contactName: 'Ana', status: 'contacted' },
      ])
      expect(found?.plans).toMatchObject([
        { contactName: 'Ana', change: 'started', planId: 'taller-pro' },
      ])
      expect(found?.visits).toEqual({
        days: 2,
        pages: 4,
        timedPages: 3,
        seconds: 120,
        recent: [
          {
            day: '2026-11-12',
            contactId: ana.id,
            contactName: 'Ana',
            product: 'avala',
            pages: 2,
            seconds: 60,
          },
          {
            day: '2026-11-10',
            contactId: ana.id,
            contactName: 'Ana',
            product: 'avala',
            pages: 2,
            seconds: 60,
          },
        ],
      })
    })

    it('hides names, addresses and the company from an agent', async () => {
      setFeatureFlags({ piiMasking: true })
      try {
        const ana = await person({
          name: 'Ana Secreta',
          email: 'ana.secreta@ficticia.example.mx',
          company: 'Taller Reservado',
        })
        await person({ name: 'Beto Oculto', company: 'Taller Reservado, S.A.' })
        await request(ana.id)
        await visit(ana.id, [['2026-11-12T18:00:00Z', 45]])
        await billing(ana.id, 'dhanam_subscription_created', '2026-11-13T18:00:00Z', 'pro')

        const agent = serviceAs(['service'])
        const seen = JSON.stringify([await agent.list(), await agent.getById(ana.companyKey ?? '')])
        for (const secret of ['Secreta', 'ana.secreta', 'Oculto', 'Reservado']) {
          expect(seen).not.toContain(secret)
        }
        expect(seen).toContain('Ana ***')
      } finally {
        resetFeatureFlags()
      }
    })
  })
})
