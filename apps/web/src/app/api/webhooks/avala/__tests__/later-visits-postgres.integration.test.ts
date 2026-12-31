/**
 * The visits a person makes after an Avala form or sign-in, their refusal and
 * the terms of what is stored, on a real Postgres.
 *
 * Real: the Avala receiver, the services, SQL and migrations. Replaced: the rate
 * limiter and the cache (Redis). See `visits-postgres-harness.ts`.
 */
import type { Database } from '@phynd/db'
import {
  contacts,
  conversions,
  visitorPageViews,
  visitorSessions,
  webhookEvents,
} from '@phynd/db/schema'
import {
  VisitErasureService,
  VisitTermsService,
  VisitorTrackingService,
  withTransaction,
} from '@phynd/services'
import { eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/webhooks/rate-limiter', () => ({
  checkRateLimit: async () => ({ allowed: true, remaining: 99 }),
}))
vi.mock('@/lib/federation/clients', () => ({
  getCacheManager: () => ({
    get: async () => null,
    set: async () => undefined,
    invalidate: async () => undefined,
    invalidatePattern: async () => undefined,
    getStale: async () => null,
  }),
}))
vi.mock('@phynd/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import {
  ANA,
  BROWSER,
  ENABLED,
  FORM_AT,
  LUIS,
  at,
  contactOf,
  dropDatabase,
  form,
  joinedPages,
  namelessPages,
  search,
  send,
  serviceContext,
  startDatabase,
  startEmpty,
  visit,
} from './visits-postgres-harness'

const DB_NAME = 'phynd_crm_later_visits_it'
let db: Database

const signIn = (email: string, when: Date, more: Record<string, unknown> = {}) =>
  send('user.login', when, {
    user: { id: `user-${email}`, email, firstName: 'Persona', lastName: 'Sintética' },
    sessionId: BROWSER,
    mayJoinVisits: true,
    ...more,
  })
const rowsOf = async (email: string) =>
  db
    .select()
    .from(visitorSessions)
    .where(eq(visitorSessions.contactId, (await contactOf(email)).id))
    .orderBy(visitorSessions.createdAt)
const refuse = async (email: string) =>
  new VisitErasureService(serviceContext()).refuseForContact((await contactOf(email)).id)
/** Everything stored, as text, to look for what should not be there. */
const everything = async () =>
  JSON.stringify([
    await db.select().from(visitorSessions),
    await db.select().from(visitorPageViews),
    await db.select().from(conversions),
    await db.select().from(webhookEvents),
  ])

describe.skipIf(!ENABLED)('visits after a form or sign-in, refusal and terms, on Postgres', () => {
  beforeAll(async () => {
    db = await startDatabase(DB_NAME)
  }, 120_000)
  afterAll(() => dropDatabase(DB_NAME))
  beforeEach(startEmpty)
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  describe('where the later visits of Avala join', () => {
    beforeEach(() => {
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'otro, Avala')
    })

    it('joins those of the 90 days after the form, to the second, and no more', async () => {
      await visit('/antes', at(-1))
      await form('lead-1', ANA)
      await visit('/despues', at(4))
      await search('soldadura', at(5))
      await visit('/en-el-limite', at(90))
      await visit('/un-segundo-tarde', at(90, 1))

      expect(await joinedPages(ANA)).toEqual([
        '/antes',
        '/despues',
        '/explorar?searchType=EC_STANDARDS&q=soldadura',
        '/en-el-limite',
      ])
      expect(await namelessPages()).toEqual(['/un-segundo-tarde'])
      const [row] = await rowsOf(ANA)
      // `ended_at` stays at the form: what came later can be told apart.
      expect(row).toMatchObject({ pageViewCount: 4, startedAt: at(-1), endedAt: FORM_AT })
      expect(row?.followUntil).toEqual(at(90))
      expect(JSON.stringify(row)).not.toContain(BROWSER)
    })

    it('starts the 90 days again with each form or sign-in', async () => {
      await form('lead-1', ANA)
      await signIn(ANA, at(80))
      await visit('/dia-100', at(100))
      await signIn(ANA, at(160))
      await visit('/dia-240', at(240))
      await visit('/dia-251', at(251))
      expect(await joinedPages(ANA)).toEqual(['/dia-100', '/dia-240'])
      expect(await namelessPages()).toEqual(['/dia-251'])
      // One row per form, and one for all the sign-ins on a browser.
      expect(await rowsOf(ANA)).toHaveLength(2)
    })

    it('gives a shared computer to the last person who said who they are', async () => {
      await form('lead-1', ANA)
      await visit('/de-ana', at(1))
      await form('lead-2', LUIS, at(2))
      await visit('/de-luis', at(3))
      // Ana's form is delivered again, late: it takes nothing back.
      await db.delete(webhookEvents)
      await form('lead-1', ANA)
      await visit('/de-luis-tambien', at(4))

      expect(await joinedPages(ANA)).toEqual(['/de-ana'])
      expect(await joinedPages(LUIS)).toEqual(['/de-luis', '/de-luis-tambien'])
      expect(await namelessPages()).toEqual([])
    })

    it('an older form that arrives after a newer one takes only its earlier visits', async () => {
      await visit('/antes', at(-1))
      await visit('/entre', at(1))
      await form('lead-2', LUIS, at(2))
      // Late, and outside the days before Luis's form: only Ana's reaches it.
      await visit('/muy-antes', at(-89))
      await form('lead-1', ANA)
      await visit('/despues', at(3))
      expect(await joinedPages(LUIS)).toEqual(['/antes', '/entre', '/despues'])
      expect(await joinedPages(ANA)).toEqual(['/muy-antes'])
    })

    it('signing out ends it', async () => {
      await signIn(ANA, at(0))
      await visit('/dentro', at(0, 60))
      await send('user.logout', at(0, 120), { sessionId: BROWSER })
      await visit('/fuera', at(0, 180))
      expect(await joinedPages(ANA)).toEqual(['/dentro'])
      expect(await namelessPages()).toEqual(['/fuera'])
    })

    it('joins a page left after its form or after signing out, by when it was opened', async () => {
      await form('lead-1', ANA)
      await visit('/formulario', at(0, -120))
      await visit('/hace-91-dias', at(-91))
      await send('user.logout', at(1), { sessionId: BROWSER })
      await visit('/abierta-antes-de-salir', at(1, -30))
      await visit('/abierta-al-salir', at(1, 1))
      expect(await joinedPages(ANA)).toEqual(['/formulario', '/abierta-antes-de-salir'])
      expect(await namelessPages()).toEqual(['/hace-91-dias', '/abierta-al-salir'])
    })

    it('a sign-out that arrives after the next sign-in ends nothing', async () => {
      await signIn(ANA, at(0))
      await signIn(ANA, at(2))
      await send('user.logout', at(1), { sessionId: BROWSER })
      await visit('/dentro', at(3))
      expect(await joinedPages(ANA)).toEqual(['/dentro'])
    })

    it('never gives the next person a late page of the one before', async () => {
      await signIn(ANA, at(0))
      await send('user.logout', at(1), { sessionId: BROWSER })
      await form('lead-2', LUIS, at(3))
      await visit('/de-ana', at(0, 60))
      await visit('/entre-los-dos', at(2))
      // Neither his next form nor his next sign-in brings it.
      await form('lead-3', LUIS, at(4))
      await signIn(LUIS, at(5))
      expect(await joinedPages(LUIS)).toEqual(['/entre-los-dos'])
      // He never signed out: a late page of his time is not hers either.
      await signIn(ANA, at(6))
      await visit('/de-luis', at(5, 60))
      await signIn(ANA, at(7))
      expect(await joinedPages(ANA)).toEqual([])
      expect(await namelessPages()).toEqual(['/de-ana', '/de-luis'])
    })

    it('joins nothing on a sign-in Avala does not vouch for', async () => {
      await visit('/antes', at(-1))
      await signIn(ANA, at(0), { mayJoinVisits: undefined })
      await signIn(ANA, at(0, 1), { mayJoinVisits: 'true' })
      await signIn(ANA, at(0, 2), { sessionId: undefined })
      await visit('/despues', at(1))
      expect(await joinedPages(ANA)).toEqual([])
      expect(await rowsOf(ANA)).toEqual([])
    })

    it('never joins the visits of a program', async () => {
      await send('visitor.page_viewed', at(-1), {
        sessionId: BROWSER,
        url: '/robot',
        device: 'PROGRAM',
      })
      await form('lead-1', ANA)
      await visit('/robot-otra-vez', at(1))
      expect(await joinedPages(ANA)).toEqual([])
      expect(await namelessPages()).toEqual(['/robot', '/robot-otra-vez'])
    })

    it('counts the later visits that arrive at the same moment', async () => {
      await form('lead-1', ANA)
      await Promise.all(Array.from({ length: 12 }, (_, n) => visit(`/junta-${n}`, at(1, n))))
      expect((await rowsOf(ANA))[0]?.pageViewCount).toBe(12)
      expect(await namelessPages()).toEqual([])
    })

    it('a form and the first visit of a new browser at the same moment wait for each other', async () => {
      await form('lead-0', ANA, at(-200), null)
      const contactId = (await contactOf(ANA)).id
      const work = {
        form: (ctx: ReturnType<typeof serviceContext>, externalSessionId: string) =>
          new VisitorTrackingService(ctx).attachVisits({
            externalSessionId,
            product: 'avala',
            contactId,
            convertedAt: FORM_AT,
            reference: externalSessionId,
            joinLater: true,
          }),
        visit: (ctx: ReturnType<typeof serviceContext>, externalSessionId: string) =>
          new VisitorTrackingService(ctx).recordVisit(
            { externalSessionId, product: 'avala', startedAt: at(0, 1) },
            [{ url: `https://avala.studio/${externalSessionId}`, viewedAt: at(0, 1) }],
          ),
      }
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
      for (const [first, second] of [
        ['form', 'visit'],
        ['visit', 'form'],
      ] as const) {
        const browser = `${first}-first`
        await Promise.all([
          db.transaction(async (tx) => {
            await work[first](withTransaction(serviceContext(), tx), browser)
            await wait(250)
          }),
          wait(80).then(async () => {
            await work[second](serviceContext(), browser)
          }),
        ])
      }
      expect((await joinedPages(ANA)).sort()).toEqual(['/form-first', '/visit-first'])
      expect(await namelessPages()).toEqual([])
    })

    it('leaves alone the visits of another product with the same browser id', async () => {
      await form('lead-1', ANA)
      await new VisitorTrackingService(serviceContext()).recordVisit(
        { externalSessionId: BROWSER, product: 'otro', startedAt: at(1) },
        [{ url: 'https://otro.test/', viewedAt: at(1) }],
      )
      expect(await joinedPages(ANA)).toEqual([])
    })

    it('turning it off stops it at once, and forgets nobody', async () => {
      await form('lead-1', ANA)
      await visit('/unida', at(1))
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', '')
      await visit('/sin-nombre', at(2))
      expect(await joinedPages(ANA)).toEqual(['/unida'])
      expect(await namelessPages()).toEqual(['/sin-nombre'])
    })
  })

  it('stores every visit of a new browser when they arrive at the same moment', async () => {
    for (let round = 0; round < 6; round++) {
      const browser = `browser-new-${round}`
      const all = Array.from({ length: 10 }, (_, n) => visit(`/junta-${n}`, at(1, n), browser))
      expect(await Promise.all(all)).toEqual(Array(10).fill('processed'))
      const rows = await db
        .select()
        .from(visitorSessions)
        .where(eq(visitorSessions.externalSessionId, browser))
      expect(rows.map((row) => row.pageViewCount)).toEqual([10])
    }
  })

  it('off, a sign-in joins nothing and a form of that time is never followed', async () => {
    await visit('/antes', at(-1))
    await signIn(LUIS, at(-1, 1))
    await form('lead-1', ANA)
    vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'avala')
    await visit('/despues', at(1))
    expect(await rowsOf(LUIS)).toEqual([])
    expect(await joinedPages(ANA)).toEqual(['/antes'])
    expect((await rowsOf(ANA))[0]).toMatchObject({ followUntil: FORM_AT })
  })

  it('off, a page opened before the form joins even if it arrives after it', async () => {
    // The only page of the visit: the form is the first thing the CRM hears of the browser.
    await form('lead-1', ANA)
    await visit('/formulario', at(0, -120))
    await visit('/gracias', at(0, 1))
    await visit('/hace-91-dias', at(-91))
    expect(await joinedPages(ANA)).toEqual(['/formulario'])
    expect(await namelessPages()).toEqual(['/hace-91-dias', '/gracias'])

    // The next person takes what came after her form, never a late page of before it.
    await form('lead-2', LUIS, at(2))
    await visit('/tarde-de-ana', at(0, -60))
    await visit('/formulario-de-luis', at(2, -60))
    await form('lead-3', LUIS, at(3))
    expect(await joinedPages(LUIS)).toEqual(['/gracias', '/formulario-de-luis'])
    expect(await namelessPages()).toEqual(['/hace-91-dias', '/tarde-de-ana'])
  })

  it('off, a day later the browser is forgotten and no late page joins', async () => {
    await form('lead-1', ANA)
    const terms = new VisitTermsService(serviceContext())
    expect(await terms.forgetBrowsers(at(0, 86_000))).toBe(0)
    expect(await terms.forgetBrowsers(at(1, 60))).toBe(1)
    await visit('/formulario', at(0, -120))
    expect(await joinedPages(ANA)).toEqual([])
    expect((await rowsOf(ANA))[0]).toMatchObject({ followsBrowser: null, followUntil: null })
  })

  describe('what a visit keeps', () => {
    const page = (more: Record<string, unknown>, when = at(-1)) =>
      send('visitor.page_viewed', when, { sessionId: BROWSER, url: '/precios', ...more })

    it('the time, device, browser, system, language and country, and passes them on', async () => {
      await page({
        seconds: 41.6,
        device: 'PHONE',
        browser: 'Safari',
        system: 'iOS',
        language: 'es-MX',
        country: 'mx',
        referrer: 'https://www.google.com/search?q=dc3',
      })
      const details = {
        deviceType: 'phone',
        browser: 'Safari',
        os: 'iOS',
        language: 'es-MX',
        ipCountry: 'MX',
        referrer: 'https://www.google.com',
        duration: 42,
      }
      const [browser] = await db.select().from(visitorSessions)
      expect(browser).toMatchObject({ ...details, ipCity: null, fingerprint: null })
      await form('lead-1', ANA)
      expect((await rowsOf(ANA))[0]).toMatchObject(details)
    })

    it("nothing for a value it cannot read, nor Avala's own label or pages as referrer", async () => {
      await page({
        seconds: -5,
        device: 7,
        language: 'español de México',
        country: 'México',
        referrer: 'landing',
      })
      await page({ seconds: 1e9, referrer: 'https://app.avala.studio/entrar' }, at(-1, 1))
      const [browser] = await db.select().from(visitorSessions)
      expect(browser).toMatchObject({
        deviceType: null,
        language: null,
        ipCountry: null,
        referrer: null,
        duration: null,
      })
    })

    it('replaces a label stored before with the first site it learns', async () => {
      await page({ referrer: 'https://uno.test/a' })
      await db.update(visitorSessions).set({ referrer: 'landing' })
      await page({ referrer: 'https://dos.test/b' }, at(0))
      await page({ referrer: 'https://tres.test/c' }, at(1))
      const [browser] = await db.select().from(visitorSessions)
      expect(browser?.referrer).toBe('https://dos.test')
    })
  })

  describe('refusal', () => {
    beforeEach(() => {
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'avala')
    })

    it('of a person: deletes what was joined, before and after the limit, and joins no more', async () => {
      await visit('/antes', at(-1))
      await search('palabras-privadas', at(-1, 1))
      await form('lead-1', ANA)
      await visit('/despues', at(1))
      await visit('/de-luis', at(1), 'browser-two')
      await form('lead-2', LUIS, at(2), 'browser-two')
      const contactId = (await contactOf(ANA)).id
      const [old] = await db
        .insert(visitorSessions)
        .values({
          externalSessionId: 'browser-old',
          product: 'avala',
          contactId,
          identified: true,
          startedAt: at(-300),
          pageViewCount: 1,
        })
        .returning()
      await db
        .insert(visitorPageViews)
        .values({ sessionId: old?.id ?? '', url: 'https://avala.studio/vieja', viewedAt: at(-300) })
      await db.insert(conversions).values({
        type: 'visitor_to_lead',
        contactId,
        visitorSessionId: old?.id,
      })

      expect(await refuse(ANA)).toEqual({ visitsDeleted: 4, copiesEmptied: 3 })

      expect(await rowsOf(ANA)).toEqual([])
      const left = await everything()
      for (const gone of ['browser-old', '/antes', '/despues', 'palabras-privadas']) {
        expect(left).not.toContain(gone)
      }
      // Her browser's id is only on its own row, which has no name and no visit:
      // no stored copy of a form or a visit says it any more.
      const copies = JSON.stringify([
        await db.select().from(webhookEvents),
        await db.select().from(conversions),
      ])
      expect(copies).not.toContain(BROWSER)
      // Her forms, and what is somebody else's, stay.
      expect(
        await db.select().from(conversions).where(eq(conversions.contactId, contactId)),
      ).toEqual([
        expect.objectContaining({ visitorSessionId: null }),
        expect.objectContaining({ visitorSessionId: null }),
      ])
      expect(left).toContain(ANA)
      expect(await joinedPages(LUIS)).toEqual(['/de-luis'])
      expect(left).toContain('browser-two')

      await visit('/otra', at(3))
      await form('lead-3', ANA, at(4))
      await signIn(ANA, at(5))
      expect(await rowsOf(ANA)).toEqual([])
      expect(await namelessPages()).toEqual(['/otra'])
      // The same person again, on a new contact.
      await db
        .update(contacts)
        .set({ deletedAt: at(5) })
        .where(eq(contacts.id, contactId))
      await form('lead-4', ANA.toUpperCase(), at(6))
      const named = await db
        .select()
        .from(visitorSessions)
        .where(isNotNull(visitorSessions.contactId))
      expect(named.map((row) => row.contactId)).toEqual([(await contactOf(LUIS)).id])
      expect(await namelessPages()).toEqual(['/otra'])
      expect(await refuse(ANA)).toMatchObject({ visitsDeleted: 0 })
    })

    it('of a person covers every contact with their email', async () => {
      await visit('/antes', at(-1))
      await form('lead-1', ANA)
      const first = (await contactOf(ANA)).id
      // Avala matches the email as it is written: other capitals make a second contact.
      const [other] = await db
        .insert(contacts)
        .values({ name: 'Persona Sintética', email: ANA.toUpperCase() })
        .returning()
      expect(
        await new VisitErasureService(serviceContext()).refuseForContact(other?.id ?? ''),
      ).toMatchObject({ visitsDeleted: 1 })
      await visit('/despues', at(1))
      expect(await rowsOf(ANA)).toEqual([])
      expect(await namelessPages()).toEqual(['/despues'])
      const refused = await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(isNotNull(contacts.visitJoinRefusedAt))
      expect(refused.map((row) => row.id).sort()).toEqual([first, other?.id ?? ''].sort())
    })

    it('of a person who is not there is an error', async () => {
      await expect(
        new VisitErasureService(serviceContext()).refuseForContact('nadie'),
      ).rejects.toThrow('not found')
    })

    it('of a person and a form at the same moment wait for each other', async () => {
      await form('lead-1', ANA)
      const contactId = (await contactOf(ANA)).id
      const pause = () => new Promise((done) => setTimeout(done, 250))
      /** Does `work` and stays open a moment before it is saved. */
      const slowly = (work: (ctx: ReturnType<typeof serviceContext>) => Promise<unknown>) =>
        db.transaction(async (tx) => {
          await work(withTransaction(serviceContext(), tx))
          await pause()
        })

      // The refusal began first: the form that arrives meanwhile joins nothing.
      await visit('/una', at(1))
      const refusing = slowly((ctx) => new VisitErasureService(ctx).refuseForContact(contactId))
      await Promise.all([
        refusing,
        new Promise((done) => setTimeout(done, 80)).then(() => form('lead-2', ANA, at(2))),
      ])
      expect(await rowsOf(ANA)).toEqual([])

      // The form began first: the refusal waits, and deletes what it joined.
      await db.update(contacts).set({ visitJoinRefusedAt: null })
      await visit('/otra', at(3))
      const joining = slowly((ctx) =>
        new VisitorTrackingService(ctx).attachVisits({
          externalSessionId: BROWSER,
          product: 'avala',
          contactId,
          convertedAt: at(4),
          reference: 'lead-3',
        }),
      )
      await Promise.all([
        joining,
        new Promise((done) => setTimeout(done, 80)).then(() => refuse(ANA)),
      ])
      expect(await rowsOf(ANA)).toEqual([])
    })

    it('of measurement in a browser: deletes its nameless visits, keeps the joined ones', async () => {
      await visit('/muy-antigua', at(-91))
      await visit('/unida', at(-1))
      await form('lead-1', ANA)
      await visit('/de-otro', at(1), 'browser-two')
      await send('visitor.measurement_refused', at(2), { sessionId: BROWSER })

      expect(await joinedPages(ANA)).toEqual(['/unida'])
      expect(await namelessPages()).toEqual(['/de-otro'])
      expect(await everything()).not.toContain('/muy-antigua')
      // Even if one more visit arrives, it is nobody's.
      await visit('/rezagada', at(3))
      expect(await joinedPages(ANA)).toEqual(['/unida'])
    })

    it('of measurement deletes what was on its way, before, beside or after it', async () => {
      const left = async () => {
        const [rows, copies, conversionRows] = await Promise.all([
          db.select().from(visitorSessions),
          db.select().from(webhookEvents),
          db.select().from(conversions),
        ])
        expect(JSON.stringify(copies)).not.toContain('/en-camino')
        expect(JSON.stringify(conversionRows)).not.toContain(BROWSER)
        return rows
      }
      const press = () =>
        send('conversion.tracked', at(0, 2), { sessionId: BROWSER, eventName: 'boton' })
      const refuses = () => send('visitor.measurement_refused', at(0, 1), { sessionId: BROWSER })

      // After it.
      await refuses()
      expect(await visit('/en-camino', at(0))).toBe('processed')
      await press()
      expect(await left()).toEqual([])

      // Beside it: the refusal has deleted, and its copy is not stored yet.
      await startEmpty()
      await db.execute(sql`create function slow_refusal() returns trigger language plpgsql as
        $$ begin perform pg_sleep(0.4); return new; end $$`)
      await db.execute(sql`create trigger slow_refusal before insert on webhook_events
        for each row when (new.event_type = 'avala.visitor.measurement_refused')
        execute function slow_refusal()`)
      try {
        const refusal = refuses()
        await new Promise((done) => setTimeout(done, 150))
        await Promise.all([visit('/en-camino', at(0)), press()])
        await refusal
        expect(await left()).toEqual([])
      } finally {
        await db.execute(sql`drop trigger slow_refusal on webhook_events`)
        await db.execute(sql`drop function slow_refusal`)
      }

      // All at once, several times.
      for (let round = 0; round < 8; round++) {
        await startEmpty()
        await Promise.all([
          visit('/en-camino', at(0)),
          visit('/en-camino-2', at(0, 1)),
          refuses(),
          press(),
          visit('/en-camino-3', at(0, 2)),
        ])
        expect(await left()).toEqual([])
      }
      // Ten rounds on a real database: more than the default five seconds on a busy machine.
    }, 30_000)

    it('of measurement leaves other browsers alone', async () => {
      await send('visitor.measurement_refused', at(0), { sessionId: 'browser-two' })
      await visit('/de-otro', at(0, 1))
      expect(await namelessPages()).toEqual(['/de-otro'])
    })

    it('of measurement keeps the visits joined before the limit, which carry the browser id', async () => {
      await form('lead-1', ANA, FORM_AT, null)
      const [older] = await db
        .insert(visitorSessions)
        .values({
          externalSessionId: BROWSER,
          product: 'avala',
          contactId: (await contactOf(ANA)).id,
          identified: true,
          startedAt: at(-1),
        })
        .returning()
      await db.insert(visitorPageViews).values({
        sessionId: older?.id ?? '',
        url: 'https://avala.studio/antigua',
        viewedAt: at(-1),
      })
      await visit('/sin-nombre', at(1))
      await send('visitor.measurement_refused', at(2), { sessionId: BROWSER })
      expect(await joinedPages(ANA)).toEqual(['/antigua'])
      expect(await namelessPages()).toEqual([])
    })
  })

  describe('terms', () => {
    const NOW = at(800)
    const terms = () => new VisitTermsService(serviceContext())
    const attachedOn = (days: number) =>
      db
        .update(visitorSessions)
        .set({ attachedAt: at(days), createdAt: at(days) })
        .where(isNotNull(visitorSessions.contactId))
    const NOTHING = {
      namelessVisits: 0,
      joinedVisits: 0,
      searchedWords: 0,
      emptyRows: 0,
      endedFollows: 0,
    }
    /** Months of 2 years back from `NOW`, in days from the form. */
    const months = (count: number, seconds = 0) => {
      const date = new Date(NOW)
      date.setUTCMonth(date.getUTCMonth() - count)
      return new Date(date.getTime() + seconds * 1000)
    }
    const daysAgo = (days: number, seconds = 0) => at(800 - days, seconds)

    it('nameless visits go at 90 days, and the row when it is left with none', async () => {
      await visit('/pasada', daysAgo(90, -1))
      await visit('/vigente', daysAgo(90))
      await visit('/sola', daysAgo(200), 'browser-two')
      const expected = { ...NOTHING, namelessVisits: 2, emptyRows: 1 }
      // Before anything is deleted, the row still holds its visit.
      expect(await terms().report(NOW)).toEqual({ ...expected, emptyRows: 0 })
      expect(await namelessPages()).toHaveLength(3)
      expect(await terms().apply(NOW)).toEqual(expected)
      expect(await namelessPages()).toEqual(['/vigente'])
      const rows = await db.select().from(visitorSessions)
      expect(rows.map((row) => row.pageViewCount)).toEqual([1])
      expect(await terms().apply(NOW)).toEqual(NOTHING)
    })

    it('joined visits go 24 months after they were joined, not after they were made', async () => {
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'avala')
      const formAt = months(24, -1)
      await visit('/hecha-antes', new Date(formAt.getTime() - 80 * 86_400_000))
      await form('lead-1', ANA, formAt)
      await visit('/hecha-despues', new Date(formAt.getTime() + 1000))
      await db
        .update(visitorSessions)
        .set({ attachedAt: formAt })
        .where(isNotNull(visitorSessions.contactId))

      expect(await terms().apply(new Date(NOW.getTime() - 2000))).toMatchObject({ joinedVisits: 0 })
      expect(await terms().apply(NOW)).toMatchObject({ joinedVisits: 1, emptyRows: 0 })
      expect(await joinedPages(ANA)).toEqual(['/hecha-despues'])
      expect((await rowsOf(ANA))[0]?.pageViewCount).toBe(1)
      // The last one goes with its row; the lead's conversion stays.
      expect(await terms().apply(new Date(NOW.getTime() + 2000))).toMatchObject({
        joinedVisits: 1,
        emptyRows: 1,
      })
      expect(await rowsOf(ANA)).toEqual([])
      const kept = await db.select().from(conversions).where(isNull(conversions.visitorSessionId))
      expect(kept).toHaveLength(1)
    })

    it('the words searched go at 12 months, and the visit stays', async () => {
      await search('soldadura & acero', at(-1))
      await visit('/ec/EC0000', at(-1, 1))
      await form('lead-1', ANA)
      await attachedOn(0)
      expect(await terms().apply(at(364))).toMatchObject({ searchedWords: 0 })
      expect(await terms().report(at(366))).toMatchObject({ searchedWords: 1 })
      expect(await terms().apply(at(366))).toMatchObject({ searchedWords: 1, joinedVisits: 0 })
      expect(await joinedPages(ANA)).toEqual(['/explorar?searchType=EC_STANDARDS&q=', '/ec/EC0000'])
      expect(await terms().apply(at(366))).toMatchObject({ searchedWords: 0 })
    })

    it('a row joined before the limit counts from the day it was stored', async () => {
      await form('lead-1', ANA)
      await db.delete(visitorSessions).where(isNull(visitorSessions.contactId))
      await db
        .update(visitorSessions)
        .set({ attachedAt: null, createdAt: at(0) })
        .where(isNotNull(visitorSessions.contactId))
      const [row] = await rowsOf(ANA)
      await db
        .insert(visitorPageViews)
        .values({ sessionId: row?.id ?? '', url: 'https://avala.studio/vieja', viewedAt: at(-300) })
      expect(await terms().report(at(700))).toMatchObject({ joinedVisits: 0 })
      expect(await terms().report(at(800))).toMatchObject({ joinedVisits: 1 })
    })

    it('forgets which browser a row followed once its days are over', async () => {
      vi.stubEnv('PHYND_CRM_LATER_VISITS_PRODUCTS', 'avala')
      await form('lead-1', ANA)
      expect(await terms().apply(at(89))).toMatchObject({ endedFollows: 0 })
      expect(await terms().apply(at(90, 3600))).toMatchObject({ endedFollows: 0 })
      expect(await terms().apply(at(92))).toMatchObject({ endedFollows: 1 })
      expect((await rowsOf(ANA))[0]).toMatchObject({ followsBrowser: null })
    })
  })
})
