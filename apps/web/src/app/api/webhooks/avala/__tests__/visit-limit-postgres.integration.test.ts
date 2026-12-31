/**
 * What an Avala form may join to the person who sent it, on a real Postgres:
 * the visits of the 90 days before it, on Avala, and none made after it.
 *
 * Real: the Avala receiver, the services, the lead score, SQL, migrations, the
 * owner's count query and scripts/untie-visits-over-limit.mjs. Replaced: the rate limiter and the cache (Redis). No
 * email leaves: `fetch` refuses. All data is synthetic.
 *
 * Runs only when PHYND_VISIT_LIMIT_IT_DATABASE_URL is set (a Postgres URL whose
 * user may create databases): the E2E workflow sets it. It drops and re-creates
 * the database `phynd_crm_visit_limit_it`.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type Database, getDb } from '@phynd/db'
import {
  contacts,
  conversions,
  leadScoringRules,
  leads,
  pipelineStages,
  pipelines,
  visitorPageViews,
  visitorSessions,
  webhookEvents,
} from '@phynd/db/schema'
import {
  ConversionsService,
  LeadScoringService,
  VisitorTrackingService,
  createServiceContext,
} from '@phynd/services'
import { eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/webhooks/rate-limiter', () => ({
  checkRateLimit: async () => ({ allowed: true, remaining: 99 }),
}))
const noCache = {
  get: async () => null,
  set: async () => undefined,
  invalidate: async () => undefined,
  invalidatePattern: async () => undefined,
  getStale: async () => null,
}
vi.mock('@/lib/federation/clients', () => ({ getCacheManager: () => noCache }))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { POST } from '../route'

const IT_DATABASE_URL = process.env.PHYND_VISIT_LIMIT_IT_DATABASE_URL?.trim() ?? ''
const ENABLED = IT_DATABASE_URL !== ''
// The CI step sets this, so it can never pass by skipping.
if (process.env.PHYND_VISIT_LIMIT_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_VISIT_LIMIT_IT_REQUIRED is set but the database URL is missing')
}

const DB_NAME = 'phynd_crm_visit_limit_it'
const REPO_ROOT = fileURLToPath(new URL('../../../../../../../../', import.meta.url))
const SECRET = 'DUMMY_WEBHOOK_SECRET_DO_NOT_USE'
const ANA = 'persona-01@synthetic.internal'
const LUIS = 'persona-02@synthetic.internal'
const BROWSER = 'browser-one'
const FORM_AT = new Date('2026-12-30T18:00:00.000Z')

let db: Database
let events = 0

/** `FORM_AT` moved by whole days and seconds. */
function at(days: number, seconds = 0): Date {
  return new Date(FORM_AT.getTime() + (days * 86_400 + seconds) * 1000)
}

/** Posts one signed Avala event to the receiver. */
async function send(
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

const visit = (url: string, when: Date, sessionId = BROWSER) =>
  send('visitor.page_viewed', when, { sessionId, url, title: 'page_view' })

const search = (query: string, when: Date) =>
  send('search.performed', when, { sessionId: BROWSER, query, searchType: 'EC_STANDARDS' })

/** Avala's interest form, as `createLead` sends it, with the browser's identifier. */
const form = (id: string, email: string, when = FORM_AT, sessionId: string | null = BROWSER) =>
  send(
    'lead.captured',
    when,
    {
      lead: { id, email, name: 'Persona Sintética', source: 'ec_waitlist', ecCode: 'EC0000' },
      attribution: { sourcePage: '/ec/EC0000', intent: 'waitlist', sessionId },
    },
    `avala:lead.captured:lead:${id}:v1`,
  )

function serviceContext() {
  return createServiceContext(db, noCache, {
    userId: 'service:it',
    tenantId: 'madfam',
    roles: ['service'],
    scopes: [],
    accessToken: '',
  })
}

/** The pages joined to a person, oldest first. */
async function joinedPages(email: string): Promise<string[]> {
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
async function namelessPages(): Promise<string[]> {
  const rows = await db
    .select({ url: visitorPageViews.url })
    .from(visitorPageViews)
    .innerJoin(visitorSessions, eq(visitorSessions.id, visitorPageViews.sessionId))
    .where(isNull(visitorSessions.contactId))
    .orderBy(visitorPageViews.viewedAt)
  return rows.map((row) => path(row.url))
}

const path = (url: string) => url.replace('https://avala.studio', '')

async function contactOf(email: string) {
  const [contact] = await db.select().from(contacts).where(eq(contacts.email, email))
  if (!contact) throw new Error(`no contact ${email}`)
  return contact
}

/** Total score of the person's lead with one rule: a visited page contains `value`. */
async function scoreFor(email: string, value: string): Promise<number | undefined> {
  await db.delete(leadScoringRules)
  await db.insert(leadScoringRules).values({
    name: 'page',
    category: 'behavior',
    condition: { field: 'page_url', operator: 'contains', value },
    points: 10,
  })
  const [lead] = await db
    .select()
    .from(leads)
    .where(eq(leads.contactId, (await contactOf(email)).id))
  const score = await new LeadScoringService(serviceContext()).computeScore(lead?.id ?? '')
  return score?.totalScore
}

/** A browser's row joined to Ana before the limit existed, as production may hold. */
async function rowJoinedBeforeTheLimit(pages: Array<[string, Date]>, formAt: Date | null) {
  const [ana] = await db
    .insert(contacts)
    .values({ name: 'Persona Sintética', email: ANA })
    .returning()
  const contactId = ana?.id ?? ''
  const [row] = await db
    .insert(visitorSessions)
    .values({
      externalSessionId: BROWSER,
      // As migration 0026 labels it.
      product: 'avala',
      contactId,
      identified: true,
      startedAt: at(-300),
    })
    .returning()
  const sessionId = row?.id ?? ''
  await db
    .insert(visitorPageViews)
    .values(pages.map(([url, viewedAt]) => ({ sessionId, url, viewedAt })))
  if (formAt) {
    await db.insert(conversions).values({
      type: 'visitor_to_lead',
      contactId,
      visitorSessionId: sessionId,
      convertedAt: formAt,
    })
  }
  return { contactId, sessionId }
}

describe.skipIf(!ENABLED)('the visits an Avala form joins to a person, on Postgres', () => {
  beforeAll(async () => {
    const url = new URL(IT_DATABASE_URL)
    url.pathname = `/${DB_NAME}`
    process.env.DATABASE_URL = url.toString()
    process.env.DATABASE_URL_VISIT_LIMIT_ADMIN = IT_DATABASE_URL
    const admin = getDb('visit_limit_admin')
    await admin.execute(sql.raw(`drop database if exists ${DB_NAME} with (force)`))
    await admin.execute(sql.raw(`create database ${DB_NAME}`))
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
  }, 120_000)

  afterAll(async () => {
    await getDb('visit_limit_admin').execute(
      sql.raw(`drop database if exists ${DB_NAME} with (force)`),
    )
  })

  beforeEach(async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('outbound request refused in tests')
    })
    vi.stubEnv('PHYND_CRM_EVENTS_SECRET', SECRET)
    vi.stubEnv('LEADS_NOTIFY_EMAIL', '')
    vi.stubEnv('PHYND_CRM_LEAD_ACK_ENABLED', '')
    await db.execute(
      sql`truncate contacts, leads, conversions, visitor_sessions, visitor_page_views, lead_scoring_rules, webhook_events cascade`,
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('joins the 90 days before the form, to the second, and leaves the rest without a name', async () => {
    await visit('/un-segundo-antes-del-limite', at(-90, -1))
    await visit('/en-el-limite', at(-90))
    await search('soldadura', at(-10))
    await visit('/ec/EC0000', at(0, -5))
    await form('lead-1', ANA)

    expect(await joinedPages(ANA)).toEqual([
      '/en-el-limite',
      '/explorar?searchType=EC_STANDARDS&q=soldadura',
      '/ec/EC0000',
    ])
    expect(await namelessPages()).toEqual(['/un-segundo-antes-del-limite'])

    const [joined] = await db
      .select()
      .from(visitorSessions)
      .where(isNotNull(visitorSessions.contactId))
    expect(joined).toMatchObject({
      product: 'avala',
      identified: true,
      pageViewCount: 3,
      startedAt: at(-90),
      endedAt: FORM_AT,
      referrer: '/ec/EC0000',
    })
    expect(joined?.attachedAt).toBeInstanceOf(Date)
  })

  it('ties no later visit to the person, nor leaves the identifier that would', async () => {
    await visit('/antes', at(-1))
    await form('lead-1', ANA)
    await visit('/despues', at(1))
    await search('despues', at(2))

    expect(await joinedPages(ANA)).toEqual(['/antes'])
    expect(await namelessPages()).toEqual([
      '/despues',
      '/explorar?searchType=EC_STANDARDS&q=despues',
    ])

    const { id: contactId } = await contactOf(ANA)
    const rows = await db
      .select()
      .from(visitorSessions)
      .where(eq(visitorSessions.contactId, contactId))
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(BROWSER)
    // The conversion leads to the joined visits, not to the browser's row.
    const [conversion] = await db.select().from(conversions)
    expect(conversion).toMatchObject({ contactId, visitorSessionId: rows[0]?.id })
    expect(JSON.stringify(conversion)).not.toContain(BROWSER)
  })

  it('goes by when things happened, whatever the order they arrive in', async () => {
    await visit('/antes', at(-1))
    // The form's delivery failed and is repeated after a later visit arrived.
    await visit('/posterior', at(0, 1))
    await form('lead-1', ANA)
    expect(await joinedPages(ANA)).toEqual(['/antes'])
    // An earlier visit that arrives after the form keeps no name either.
    await visit('/entregada-tarde', at(-1))
    expect(await joinedPages(ANA)).toEqual(['/antes'])
    expect(await namelessPages()).toEqual(['/entregada-tarde', '/posterior'])
  })

  it('joins only the product of the form, even when another one gave the browser the same id', async () => {
    const service = new VisitorTrackingService(serviceContext())
    for (const product of ['tezca', undefined]) {
      const row = await service.upsertFromWebhook({
        externalSessionId: BROWSER,
        product,
        startedAt: at(-2),
      })
      await service.recordPageView({
        sessionId: row?.id ?? '',
        url: `https://${product ?? 'sin-producto'}.test/`,
        viewedAt: at(-2),
      })
    }
    await visit('/avala', at(-1))
    await form('lead-1', ANA)

    expect(await joinedPages(ANA)).toEqual(['/avala'])
    expect(await namelessPages()).toHaveLength(2)
  })

  it('a form without the identifier joins nothing', async () => {
    await visit('/antes', at(-1))
    await form('lead-1', ANA, FORM_AT, null)
    expect(await joinedPages(ANA)).toEqual([])
    const [conversion] = await db.select().from(conversions)
    expect(conversion).toMatchObject({ visitorSessionId: null })
  })

  it('each form joins its own 90 days, and a visit goes to one person only', async () => {
    await visit('/primera', at(-1))
    await form('lead-1', ANA)
    await visit('/segunda', at(5))
    await form('lead-2', LUIS, at(6))
    await visit('/tercera', at(7))
    await form('lead-3', ANA, at(8))

    expect(await joinedPages(ANA)).toEqual(['/primera', '/tercera'])
    expect(await joinedPages(LUIS)).toEqual(['/segunda'])
    expect(await namelessPages()).toEqual([])
  })

  it('a second attempt at the same form joins nothing more', async () => {
    await visit('/antes', at(-1))
    await form('lead-1', ANA)
    // Avala sends it again because the first answer was lost or failed.
    await db.delete(webhookEvents).where(eq(webhookEvents.eventType, 'avala.lead.captured'))
    await visit('/entregada-tarde', at(0, -1))
    await form('lead-1', ANA)

    expect(await joinedPages(ANA)).toEqual(['/antes'])
    const joined = await db
      .select()
      .from(visitorSessions)
      .where(isNotNull(visitorSessions.contactId))
    expect(joined).toHaveLength(1)
  })

  it('the lead score reads the joined visits and no other', async () => {
    await visit('/muy-antigua', at(-91))
    await visit('/reciente', at(-1))
    await form('lead-1', ANA)
    await visit('/posterior', at(1))

    expect(await scoreFor(ANA, '/reciente')).toBe(10)
    expect(await scoreFor(ANA, '/muy-antigua')).toBe(0)
    expect(await scoreFor(ANA, '/posterior')).toBe(0)
  })

  it('staff who identify a browser, or record a visit or a conversion, meet the same limit', async () => {
    await visit('/muy-antigua', new Date(Date.now() - 91 * 86_400_000))
    await visit('/reciente', new Date(Date.now() - 86_400_000))
    const [browser] = await db.select().from(visitorSessions)
    const [ana] = await db
      .insert(contacts)
      .values({ name: 'Persona Sintética', email: ANA })
      .returning()
    const contactId = ana?.id ?? ''
    const visits = new VisitorTrackingService(serviceContext())
    const conversionsService = new ConversionsService(serviceContext())

    await expect(
      conversionsService.recordConversion({
        type: 'quote_accepted',
        contactId,
        visitorSessionId: browser?.id,
      }),
    ).rejects.toThrow('not joined')

    const joined = await visits.identifySession(browser?.id ?? '', contactId)
    expect(await joinedPages(ANA)).toEqual(['/reciente'])
    await conversionsService.recordConversion({
      type: 'quote_accepted',
      contactId,
      visitorSessionId: joined?.id,
    })
    await expect(
      visits.recordPageView({ sessionId: joined?.id ?? '', url: 'https://avala.studio/luego' }),
    ).rejects.toThrow('already joined')
    expect(await visits.identifySession(joined?.id ?? '', contactId)).toBeNull()
  })

  describe('the number of visits a row shows', () => {
    const numbers = async () =>
      (await db.select().from(visitorSessions).orderBy(visitorSessions.createdAt)).map((row) => ({
        named: row.contactId !== null,
        visits: row.pageViewCount,
      }))

    it('is the number it holds: visits, searches, and what a form leaves behind', async () => {
      await visit('/muy-antigua', at(-91))
      expect(await numbers()).toEqual([{ named: false, visits: 1 }])
      await visit('/una', at(-2))
      await search('soldadura', at(-1))
      expect(await numbers()).toEqual([{ named: false, visits: 3 }])

      await form('lead-1', ANA)
      expect(await numbers()).toEqual([
        { named: false, visits: 1 },
        { named: true, visits: 2 },
      ])
      await visit('/posterior', at(1))
      expect(await numbers()).toEqual([
        { named: false, visits: 2 },
        { named: true, visits: 2 },
      ])
    })

    it('counts every visit that arrives at the same moment', async () => {
      await visit('/primera', at(-2))
      await Promise.all(Array.from({ length: 12 }, (_, n) => visit(`/junta-${n}`, at(-1, n))))
      expect(await numbers()).toEqual([{ named: false, visits: 13 }])
    })

    it('counts several visits stored at once', async () => {
      const service = new VisitorTrackingService(serviceContext())
      const row = await service.upsertFromWebhook({ externalSessionId: BROWSER, startedAt: at(-1) })
      const pages = [{ url: 'https://a.test/' }, { url: 'https://b.test/' }]
      await service.recordPageViews(row?.id ?? '', pages)
      await service.recordPageViews(row?.id ?? '', pages)
      expect(await numbers()).toEqual([{ named: false, visits: 4 }])
    })

    it('the migration corrects it on the rows already stored, and changes nothing else', async () => {
      const { sessionId } = await rowJoinedBeforeTheLimit(
        [
          ['https://avala.studio/a', at(-3)],
          ['https://avala.studio/b', at(4)],
        ],
        FORM_AT,
      )
      await visit('/una', at(1), 'browser-two')
      await visit('/dos', at(2), 'browser-two')
      await db.update(visitorSessions).set({ pageViewCount: 1 })
      await db
        .insert(visitorSessions)
        .values({ externalSessionId: 'sin-visitas', startedAt: at(0), pageViewCount: 1 })
      const read = async () => ({
        sessions: await db.select().from(visitorSessions).orderBy(visitorSessions.id),
        pages: await db.select().from(visitorPageViews).orderBy(visitorPageViews.id),
      })
      const before = await read()

      const migration = readFileSync(
        `${REPO_ROOT}packages/db/src/migrations/0027_recount_visits.sql`,
        'utf8',
      )
      await db.execute(sql.raw(migration))

      const expected: Record<string, number> = { 'browser-two': 2, 'sin-visitas': 0 }
      expect(await read()).toEqual({
        pages: before.pages,
        sessions: before.sessions.map((row) => ({
          ...row,
          pageViewCount: row.id === sessionId ? 2 : expected[row.externalSessionId],
        })),
      })
    })
  })

  describe('rows joined before the limit existed', () => {
    const PAGES: Array<[string, Date]> = [
      ['https://avala.studio/muy-antigua', at(-200)],
      ['https://avala.studio/reciente', at(-3)],
      ['https://avala.studio/posterior', at(4)],
      ['https://otro.test/', at(-3)],
    ]

    it('stay as they are, collect nothing new, and are not read by the score', async () => {
      const { sessionId } = await rowJoinedBeforeTheLimit(PAGES, FORM_AT)
      const before = await db
        .select()
        .from(visitorSessions)
        .where(eq(visitorSessions.id, sessionId))

      await visit('/nueva', at(10))
      await form('lead-1', ANA, at(11))
      await visit('/ultima', at(12))

      expect(
        await db.select().from(visitorSessions).where(eq(visitorSessions.id, sessionId)),
      ).toEqual(before)
      const kept = await db
        .select()
        .from(visitorPageViews)
        .where(eq(visitorPageViews.sessionId, sessionId))
      expect(kept).toHaveLength(PAGES.length)
      expect(await namelessPages()).toEqual(['/ultima'])
      expect(await scoreFor(ANA, '/nueva')).toBe(10)
      expect(await scoreFor(ANA, '/muy-antigua')).toBe(0)
    })

    it("the owner's count query says how many visits are outside the limit", async () => {
      const { sessionId } = await rowJoinedBeforeTheLimit(PAGES, FORM_AT)
      await db.insert(leadScoringRules).values({
        name: 'page',
        category: 'behavior',
        condition: { field: 'page_url', operator: 'contains', value: 'x' },
        points: 1,
      })
      // Joined under the limit: not counted.
      await visit('/nueva', at(10))
      await form('lead-2', LUIS, at(11))

      expect(await count()).toEqual({
        1: 1,
        2: 0,
        3: 1,
        4: 1,
        5: 0,
        6: 4,
        7: 2,
        8: 1,
        9: 1,
        10: 0,
        11: 1,
        12: 1,
        13: 1,
      })

      // Without its form there is no date to measure from.
      await db.delete(conversions).where(eq(conversions.visitorSessionId, sessionId))
      expect(await count()).toMatchObject({ 3: 1, 6: 4, 7: 0, 8: 0, 9: 0, 10: 4, 12: 0 })
    })

    async function count(): Promise<Record<number, number>> {
      const query = readFileSync(`${REPO_ROOT}scripts/count-visits-joined-over-limit.sql`, 'utf8')
      const rows = (await db.execute(sql.raw(query))) as unknown as Array<{
        line: number
        how_many: string
      }>
      return Object.fromEntries(rows.map((row) => [row.line, Number(row.how_many)]))
    }

    describe('scripts/untie-visits-over-limit.mjs', () => {
      const AVALA_PAGES = PAGES.filter(([url]) => url.startsWith('https://avala.studio/'))

      function untie(...args: string[]) {
        const run = spawnSync('node', ['scripts/untie-visits-over-limit.mjs', '--json', ...args], {
          cwd: REPO_ROOT,
          env: process.env,
          encoding: 'utf8',
        })
        return {
          status: run.status,
          error: run.stderr,
          report: run.stdout ? (JSON.parse(run.stdout) as Record<string, unknown>) : null,
        }
      }

      const stored = async () => ({
        sessions: await db.select().from(visitorSessions).orderBy(visitorSessions.id),
        pages: await db.select().from(visitorPageViews).orderBy(visitorPageViews.id),
      })

      it('moves the visits outside the limit to the browser and deletes none', async () => {
        const { sessionId } = await rowJoinedBeforeTheLimit(AVALA_PAGES, FORM_AT)
        // The same browser came back after the limit, and somebody else sent a form.
        await visit('/nueva', at(10))
        await visit('/de-luis', at(1), 'browser-two')
        await form('lead-2', LUIS, at(2), 'browser-two')
        const luisBefore = (await stored()).sessions.filter((row) => row.attachedAt)

        const { status, report } = untie('--apply', '--expect-visits', '2')
        expect(status).toBe(0)
        expect(report).toEqual({
          mode: 'apply',
          records: 1,
          visits: 3,
          visits_to_keep: 1,
          visits_without_a_form_kept: 0,
          visits_to_untie: 2,
          records_that_lose_visits: 1,
          browser_ids_to_replace: 1,
          visits_untied: 2,
          browser_records_created: 0,
          browser_ids_replaced: 1,
        })

        expect(await joinedPages(ANA)).toEqual(['/reciente'])
        expect(await namelessPages()).toEqual(['/muy-antigua', '/posterior', '/nueva'])
        const { sessions, pages } = await stored()
        expect(pages).toHaveLength(5)
        expect(sessions.filter((row) => row.attachedAt)).toEqual(luisBefore)
        const joined = sessions.find((row) => row.id === sessionId)
        expect(joined).toMatchObject({
          pageViewCount: 1,
          startedAt: at(-3),
          endedAt: FORM_AT,
          attachedAt: null,
        })
        expect(JSON.stringify(joined)).not.toContain(BROWSER)
        // Nor a hash that the browser's id alone would give.
        for (const text of [BROWSER, `avala:${BROWSER}`]) {
          const hash = crypto.createHash('sha256').update(text).digest('hex')
          expect(joined?.externalSessionId).not.toContain(hash)
        }
        expect(sessions.find((row) => row.externalSessionId === BROWSER)).toMatchObject({
          contactId: null,
          identified: false,
          pageViewCount: 3,
          startedAt: at(-200),
        })
        expect(await count()).toMatchObject({ 1: 1, 3: 0, 6: 1, 7: 1, 8: 0, 9: 0, 12: 1 })
      })

      it('creates the browser record when there is none, and later forms use it', async () => {
        await rowJoinedBeforeTheLimit(AVALA_PAGES, FORM_AT)
        expect(untie('--apply', '--expect-visits', '2').report).toMatchObject({
          visits_untied: 2,
          browser_records_created: 1,
        })
        expect(await namelessPages()).toEqual(['/muy-antigua', '/posterior'])
        // The limit goes on applying: a new form joins only its own 90 days.
        await form('lead-2', LUIS, at(5))
        expect(await joinedPages(LUIS)).toEqual(['/posterior'])
        expect(await namelessPages()).toEqual(['/muy-antigua'])
      })

      it('keeps the visits of the 90 days before any form of the person', async () => {
        const { contactId, sessionId } = await rowJoinedBeforeTheLimit(
          [
            ['https://avala.studio/en-el-limite', at(-90)],
            ['https://avala.studio/un-segundo-antes', at(-90, -1)],
            ['https://avala.studio/entre-formularios', at(20)],
            ['https://avala.studio/segundo-formulario', at(150)],
          ],
          FORM_AT,
        )
        await db.insert(conversions).values([
          {
            type: 'visitor_to_lead',
            contactId,
            visitorSessionId: sessionId,
            convertedAt: at(200),
          },
          // Another person's form on the same browser gives Ana no visit.
          {
            type: 'visitor_to_lead',
            contactId: (
              await db
                .insert(contacts)
                .values({ name: 'Otra Persona Sintética', email: LUIS })
                .returning()
            )[0]?.id,
            visitorSessionId: sessionId,
            convertedAt: at(21),
          },
        ])

        expect(untie('--apply', '--expect-visits', '2').status).toBe(0)
        expect(await joinedPages(ANA)).toEqual(['/en-el-limite', '/segundo-formulario'])
        expect(await namelessPages()).toEqual(['/un-segundo-antes', '/entre-formularios'])
        const [joined] = await db
          .select()
          .from(visitorSessions)
          .where(eq(visitorSessions.id, sessionId))
        expect(joined).toMatchObject({ startedAt: at(-90), endedAt: at(200), pageViewCount: 2 })
      })

      it('writes nothing by default, nor when the number is not the approved one', async () => {
        await rowJoinedBeforeTheLimit(AVALA_PAGES, FORM_AT)
        const before = await stored()

        const dryRun = untie()
        expect(dryRun.report).toMatchObject({
          mode: 'dry-run',
          visits_to_untie: 2,
          browser_ids_to_replace: 1,
          visits_untied: 0,
          browser_ids_replaced: 0,
        })
        const refused = untie('--apply', '--expect-visits', '3')
        expect(refused.status).toBe(3)
        expect(refused.error).toContain('2 visits to untie, 3 approved; nothing was written')
        expect(untie('--apply').status).toBe(1)
        expect(await stored()).toEqual(before)
      })

      it('a second run finds nothing to do', async () => {
        await rowJoinedBeforeTheLimit(AVALA_PAGES, FORM_AT)
        untie('--apply', '--expect-visits', '2')
        const before = await stored()
        expect(untie('--apply', '--expect-visits', '0').report).toMatchObject({
          records: 1,
          visits_to_untie: 0,
          browser_ids_to_replace: 0,
          visits_untied: 0,
          browser_ids_replaced: 0,
        })
        expect(await stored()).toEqual(before)
      })

      it('without a form there is no date: the visits stay, the browser id does not', async () => {
        await rowJoinedBeforeTheLimit(AVALA_PAGES, null)
        const { report, error } = untie('--apply', '--expect-visits', '0')
        expect(report).toMatchObject({
          visits_without_a_form_kept: 3,
          visits_untied: 0,
          browser_ids_replaced: 1,
        })
        expect(await joinedPages(ANA)).toEqual(['/muy-antigua', '/reciente', '/posterior'])
        const { sessions } = await stored()
        expect(JSON.stringify(sessions)).not.toContain(BROWSER)
        // Counts only: nothing that says who, where or which.
        const output = `${JSON.stringify(report)}${error}`
        for (const secret of [BROWSER, sessions[0]?.id ?? '', 'avala.studio', ANA]) {
          expect(output).not.toContain(secret)
        }
      })
    })

    it('the migration labels as Avala only the rows whose every page is on Avala', async () => {
      const pages: Record<string, string[]> = {
        site: ['https://avala.studio/', 'https://avala.studio/contacto'],
        app: ['https://app.avala.studio/x'],
        mixed: ['https://avala.studio/', 'https://otro.test/'],
        lookalike: ['https://noavala.studio/', 'https://avala.studio.otro.test/'],
        empty: [],
      }
      for (const [name, urls] of Object.entries(pages)) {
        const [row] = await db
          .insert(visitorSessions)
          .values({ externalSessionId: name, startedAt: at(-1) })
          .returning()
        for (const url of urls) {
          await db.insert(visitorPageViews).values({ sessionId: row?.id ?? '', url })
        }
      }

      const migration = readFileSync(
        `${REPO_ROOT}packages/db/src/migrations/0026_visits_joined_under_limit.sql`,
        'utf8',
      )
      const label = migration
        .split('--> statement-breakpoint')
        .find((statement) => statement.includes('UPDATE "visitor_sessions"'))
      await db.execute(sql.raw(label ?? ''))

      const rows = await db.select().from(visitorSessions)
      expect(Object.fromEntries(rows.map((r) => [r.externalSessionId, r.product]))).toEqual({
        site: 'avala',
        app: 'avala',
        mixed: 'unknown',
        lookalike: 'unknown',
        empty: 'unknown',
      })
    })
  })
})
