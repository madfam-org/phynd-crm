/**
 * A yes to Avala's news by email, on a real Postgres: from the signed event to
 * the campaign send gate, and to the deletion of the lead it came with.
 *
 * Real: the Avala receiver, the unsubscribe link, the services, the send gate,
 * SQL and migrations. Replaced: the rate limiter and the cache (Redis). No
 * email leaves: `fetch` refuses. All data is synthetic.
 *
 * Runs only when PHYND_AVALA_CONSENT_IT_DATABASE_URL is set (a Postgres URL
 * whose user may create databases): the E2E workflow sets it. It drops and
 * re-creates the database `phynd_crm_avala_consent_it`.
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { type Database, getDb } from '@phynd/db'
import {
  campaigns,
  consentAudit,
  consentRecords,
  contacts,
  leads,
  pipelineStages,
  pipelines,
  suppressionEntries,
  webhookEvents,
} from '@phynd/db/schema'
import {
  ConsentService,
  checkCampaignSendEligibility,
  createServiceContext,
  loadConsentCoverage,
} from '@phynd/services'
import { buildUnsubscribeUrl } from '@phynd/services/email/unsubscribe-token'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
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

import { GET as unsubscribe } from '@/app/api/unsubscribe/route'
import { recordAvalaNewsConsent } from '@/lib/webhooks/avala-news-consent'
import { POST } from '../route'

const IT_DATABASE_URL = process.env.PHYND_AVALA_CONSENT_IT_DATABASE_URL?.trim() ?? ''
const ENABLED = IT_DATABASE_URL !== ''
// The CI step sets this, so it can never pass by skipping.
if (process.env.PHYND_AVALA_CONSENT_IT_REQUIRED === 'true' && !ENABLED) {
  throw new Error('PHYND_AVALA_CONSENT_IT_REQUIRED is set but the database URL is missing')
}

const DB_NAME = 'phynd_crm_avala_consent_it'
const REPO_ROOT = fileURLToPath(new URL('../../../../../../../../', import.meta.url))
const SECRET = 'DUMMY_WEBHOOK_SECRET_DO_NOT_USE'
const PERSON = 'persona-01@synthetic.internal'
const WORDS = 'Quiero recibir novedades de AVALA por correo. Puedo darme de baja cuando quiera.'
const CAPTURED_AT = '2026-12-30T18:00:00.000Z'
const YES = { commercialContact: true, text: WORDS, capturedAt: CAPTURED_AT }

let db: Database
/** Campaign ids by SKU key; '' is a campaign without one. */
const campaignIds = new Map<string, string>()

/** Delivers one `avala.lead.captured` event and returns the receiver's status word. */
function deliver(id: string, consent: unknown): Promise<string> {
  return send('captured', id, {
    lead: { id, email: PERSON, name: 'Persona Sintética 01', source: 'marketing_contact' },
    attribution: { sourcePage: '/contacto', intent: 'sales-request' },
    consent,
  })
}

/** Delivers `avala.lead.deleted` as Avala sends it: the lead id, no address. */
function deleteInAvala(id: string, version = 'v1'): Promise<string> {
  return send('deleted', id, { lead: { id, deleted: true } }, version)
}

/** Posts one signed event of a lead to the receiver. */
async function send(
  what: 'captured' | 'deleted',
  id: string,
  payload: Record<string, unknown>,
  version = 'v1',
): Promise<string> {
  const body = JSON.stringify({
    schema_version: '1',
    event_id: `avala:lead.${what}:lead:${id}:${version}`,
    event_type: `avala.lead.${what}`,
    source: 'avala',
    occurred_at: '2026-12-30T18:00:05.000Z',
    aggregate: { type: 'lead', id },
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

function serviceContext() {
  return createServiceContext(db, noCache, {
    userId: 'service:it',
    tenantId: 'madfam',
    roles: ['service'],
    scopes: [],
    accessToken: '',
  })
}

const AVALA_SKU = 'avala__issuer'
const OTHER_SKU = 'dhanam__essentials'

/** What the send gate says about the person for a campaign of that SKU. */
async function gate(sku = AVALA_SKU): Promise<{ eligible: boolean; reasons: string[] }> {
  const [contact] = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.email, PERSON), isNull(contacts.deletedAt)))
  const { eligible, reasons } = await checkCampaignSendEligibility(serviceContext(), {
    campaignId: campaignIds.get(sku) ?? '',
    contactId: contact?.id ?? '',
  })
  return { eligible, reasons }
}

const ALLOWED = { eligible: true, reasons: [] }
const NO_CONSENT = { eligible: false, reasons: ['marketing_consent_missing'] }
const WITHDRAWN = { eligible: false, reasons: ['channel_consent_revoked'] }

/** An answer given to another product, through the consent service. */
function answer(action: 'grant' | 'revoke' | 'request_double_opt_in') {
  return new ConsentService(serviceContext()).capture({
    identifier: PERSON,
    channel: 'email',
    action,
    source: 'synthetic',
  })
}

function generalRecord() {
  return new ConsentService(serviceContext()).getConsent(PERSON, 'email')
}

const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString()

describe.skipIf(!ENABLED)("a yes to Avala's news on Postgres", () => {
  beforeAll(async () => {
    const url = new URL(IT_DATABASE_URL)
    url.pathname = `/${DB_NAME}`
    process.env.DATABASE_URL = url.toString()
    process.env.DATABASE_URL_CONSENT_ADMIN = IT_DATABASE_URL
    const admin = getDb('consent_admin')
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
    for (const sku of [AVALA_SKU, OTHER_SKU, '']) {
      const [campaign] = await db
        .insert(campaigns)
        .values({ name: 'Novedades', channel: 'email', skuKey: sku || null })
        .returning()
      campaignIds.set(sku, campaign?.id ?? '')
    }
  }, 120_000)

  afterAll(async () => {
    await getDb('consent_admin').execute(sql.raw(`drop database if exists ${DB_NAME} with (force)`))
  })

  beforeEach(async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('outbound request refused in tests')
    })
    vi.stubEnv('PHYND_CRM_EVENTS_SECRET', SECRET)
    vi.stubEnv('LEADS_NOTIFY_EMAIL', '')
    vi.stubEnv('NAUTA_LEADS_NOTIFY_EMAIL', '')
    vi.stubEnv('PHYND_CRM_LEAD_ACK_ENABLED', '')
    await db.execute(
      sql`truncate contacts, leads, consent_records, consent_audit, suppression_entries, webhook_events cascade`,
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("a yes with its words: recorded with words, date and source, and the gate allows Avala's campaign", async () => {
    expect(await deliver('lead-1', YES)).toBe('processed')

    const [contact] = await db.select().from(contacts)
    const records = await db.select().from(consentRecords)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      identifier: PERSON,
      channel: 'email',
      product: 'avala',
      reference: 'lead-1',
      status: 'granted',
      deletedAt: null,
      source: 'avala_form',
      evidence: WORDS,
      contactId: contact?.id,
      metadata: { captured_at: CAPTURED_AT, source_page: '/contacto', form: 'marketing_contact' },
    })
    const audit = await db.select().from(consentAudit)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      action: 'grant',
      previousStatus: null,
      newStatus: 'granted',
      evidence: WORDS,
      actor: 'service:avala',
    })
    expect(await gate()).toEqual(ALLOWED)
  })

  it("the yes opens no other product's campaign, nor one without a SKU", async () => {
    await deliver('lead-1', YES)
    expect(await gate(OTHER_SKU)).toEqual(NO_CONSENT)
    expect(await gate('')).toEqual(NO_CONSENT)
    // What the consent API answers to the products that ask it.
    const asked = await new ConsentService(serviceContext()).checkPermission(PERSON, 'email')
    expect(asked).toMatchObject({ consentStatus: null, permitted: false })
  })

  it('an earlier general yes stays exactly as it was, for every product', async () => {
    const { record: earlier } = await answer('grant')
    await deliver('lead-1', YES)
    expect(await generalRecord()).toMatchObject({
      id: earlier.id,
      status: 'granted',
      source: 'synthetic',
      grantedAt: earlier.grantedAt,
      updatedAt: earlier.updatedAt,
    })
    for (const sku of [AVALA_SKU, OTHER_SKU, '']) expect(await gate(sku)).toEqual(ALLOWED)
  })

  it("another product's double opt-in still works before and after the yes", async () => {
    const pending = await answer('request_double_opt_in')
    await deliver('lead-1', YES)
    expect(await gate()).toEqual(ALLOWED)
    expect((await gate(OTHER_SKU)).reasons).toEqual(['channel_consent_pending_double_opt_in'])

    const again = await answer('request_double_opt_in')
    expect(again.record.id).toBe(pending.record.id)
    await new ConsentService(serviceContext()).confirmDoubleOptIn(again.doubleOptIn?.token ?? '')
    expect(await gate(OTHER_SKU)).toEqual(ALLOWED)
  })

  it('a withdrawal covers the yes to Avala too, and a newer yes reopens Avala alone', async () => {
    await deliver('lead-1', YES)
    await answer('revoke')
    expect(await gate()).toEqual(WITHDRAWN)
    expect(await gate(OTHER_SKU)).toEqual(WITHDRAWN)
    const withdrawals = await db
      .select()
      .from(consentAudit)
      .where(eq(consentAudit.action, 'revoke'))
    expect(withdrawals).toHaveLength(2)

    await deliver('lead-2', { ...YES, capturedAt: minutesFromNow(1) })
    expect(await gate()).toEqual(ALLOWED)
    expect(await gate(OTHER_SKU)).toEqual(WITHDRAWN)
  })

  it("the audience numbers count the yes for Avala's campaigns only, once per person", async () => {
    const one = { granted: 1, pendingDoubleOptIn: 0, revoked: 0 }
    await answer('revoke')
    await deliver('lead-1', { ...YES, capturedAt: minutesFromNow(1) })
    expect(await loadConsentCoverage(serviceContext(), 'avala')).toMatchObject({
      consent: one,
      grantedNotSuppressed: 1,
    })
    for (const product of ['dhanam', null]) {
      expect(await loadConsentCoverage(serviceContext(), product)).toMatchObject({
        consent: { granted: 0, pendingDoubleOptIn: 0, revoked: 1 },
        grantedNotSuppressed: 0,
      })
    }

    await answer('grant')
    expect((await loadConsentCoverage(serviceContext(), 'avala')).consent).toEqual(one)
  })

  it.each([
    ['a yes without text', { commercialContact: true, capturedAt: CAPTURED_AT }],
    ['a yes with null text', { ...YES, text: null }],
    ['a no', { ...YES, commercialContact: false, text: null }],
  ])('%s: the lead is stored, no consent is, and the gate blocks', async (_case, consent) => {
    expect(await deliver('lead-1', consent)).toBe('processed')
    expect(await db.select().from(leads)).toHaveLength(1)
    expect(await db.select().from(consentRecords)).toHaveLength(0)
    expect(await gate()).toEqual(NO_CONSENT)
  })

  it('a later no, or a yes without text, leaves an earlier yes exactly as it was', async () => {
    await deliver('lead-1', YES)
    const before = await db.select().from(consentRecords)

    await deliver('lead-2', { ...YES, commercialContact: false, text: null })
    await deliver('lead-3', { commercialContact: true })

    expect(await db.select().from(consentRecords)).toEqual(before)
    expect(await db.select().from(consentAudit)).toHaveLength(1)
    expect(await gate()).toEqual(ALLOWED)
  })

  it('a repeat of the same event records the yes once', async () => {
    await deliver('lead-1', YES)
    expect(await deliver('lead-1', YES)).toBe('duplicate')
    expect(await db.select().from(consentAudit)).toHaveLength(1)

    // The first delivery failed after the consent was stored: Avala sends it again.
    await db.delete(webhookEvents)
    expect(await deliver('lead-1', YES)).toBe('processed')
    expect(await db.select().from(consentRecords)).toHaveLength(1)
    expect(await db.select().from(consentAudit)).toHaveLength(1)
  })

  it('a contact who had unsubscribed stays blocked after a new yes', async () => {
    await deliver('lead-1', YES)
    const [lead] = await db.select().from(leads)
    const res = await unsubscribe(new NextRequest(buildUnsubscribeUrl(lead?.id ?? '')))
    expect(res.status).toBe(200)
    const suppressed = await db.select().from(suppressionEntries)
    expect(suppressed).toHaveLength(1)

    await deliver('lead-2', { ...YES, capturedAt: minutesFromNow(1) })

    expect(await db.select().from(suppressionEntries)).toEqual(suppressed)
    const [unsubscribed] = await db
      .select()
      .from(leads)
      .where(eq(leads.id, lead?.id ?? ''))
    expect(unsubscribed?.unsubscribed).toBe(true)
    const verdict = await gate()
    expect(verdict.eligible).toBe(false)
    expect(verdict.reasons).toEqual(expect.arrayContaining(['suppressed', 'lead_unsubscribed']))
  })

  it('a yes given before a withdrawal and delivered after it does not reopen it', async () => {
    await answer('revoke')
    const [record] = await db.select().from(consentRecords)
    const before = new Date((record?.revokedAt?.getTime() ?? 0) - 60_000).toISOString()

    await deliver('lead-1', { ...YES, capturedAt: before })

    expect(await db.select().from(consentRecords)).toEqual([record])
    expect(await gate()).toEqual(WITHDRAWN)
  })
  describe('when Avala deletes the lead the yes came with', () => {
    it('the yes ends, also when the person writes again without ticking the box', async () => {
      await deliver('lead-1', YES)
      expect(await deleteInAvala('lead-1')).toBe('processed')

      await deliver('lead-2', { ...YES, commercialContact: false, text: null })
      expect(await gate()).toEqual(NO_CONSENT)
      expect((await loadConsentCoverage(serviceContext(), 'avala')).consent.granted).toBe(0)

      // A new yes is a new yes.
      await deliver('lead-3', YES)
      expect(await gate()).toEqual(ALLOWED)
    })

    it('the record is blocked with its proof, and only its raw event is emptied', async () => {
      await deliver('lead-1', YES)
      await deleteInAvala('lead-1')

      const [record] = await db.select().from(consentRecords)
      expect(record).toMatchObject({ identifier: PERSON, evidence: WORDS, status: 'granted' })
      expect(record?.deletedAt).toBeInstanceOf(Date)
      const service = new ConsentService(serviceContext())
      const avala = { product: 'avala', reference: 'lead-1' }
      expect(await service.getConsent(PERSON, 'email', avala)).toBeNull()
      expect(await service.listForContact(record?.contactId ?? '')).toEqual([])

      const audit = await db.select().from(consentAudit).orderBy(consentAudit.createdAt)
      expect(audit.map(({ action, newStatus }) => [action, newStatus])).toEqual([
        ['grant', 'granted'],
        ['delete', 'deleted'],
      ])
      expect(audit[1]).toMatchObject({ source: 'avala_lead_deleted', actor: 'service:avala' })
      const events = JSON.stringify(await db.select().from(webhookEvents))
      expect(events).not.toContain(PERSON)
      expect(events).not.toContain(WORDS)
    })

    it.each([
      ['the latest', 'lead-2', 'lead-1'],
      ['the earliest', 'lead-1', 'lead-2'],
    ])('a yes with another lead stays when %s is deleted', async (_case, deleted, kept) => {
      await deliver('lead-1', YES)
      await deliver('lead-2', YES)
      await deleteInAvala(deleted)
      expect(await gate()).toEqual(ALLOWED)
      const service = new ConsentService(serviceContext())
      const record = await service.getConsentForProduct(PERSON, 'email', 'avala')
      expect(record).toMatchObject({ reference: kept, evidence: WORDS })

      await deleteInAvala(kept)
      expect(await db.select().from(contacts).where(isNull(contacts.deletedAt))).toHaveLength(0)
      await deliver('lead-3', { commercialContact: false, text: null })
      expect(await gate()).toEqual(NO_CONSENT)
    })

    it('a yes from another source stays', async () => {
      const { record } = await answer('grant')
      await deliver('lead-1', YES)
      await deleteInAvala('lead-1')
      await deliver('lead-2', { commercialContact: false, text: null })
      expect(await generalRecord()).toMatchObject({ id: record.id, updatedAt: record.updatedAt })
      for (const sku of [AVALA_SKU, OTHER_SKU]) expect(await gate(sku)).toEqual(ALLOWED)
    })

    it('a recorded withdrawal stays, and still refuses an older yes', async () => {
      await deliver('lead-1', YES)
      await answer('revoke')
      const before = await db.select().from(consentRecords).orderBy(consentRecords.product)
      expect(before.map(({ status }) => status)).toEqual(['revoked', 'revoked'])

      await deleteInAvala('lead-1')
      const after = await db.select().from(consentRecords).orderBy(consentRecords.product)
      expect(after).toEqual(before)

      await deliver('lead-2', { ...YES, capturedAt: minutesFromNow(-1) })
      expect(await gate()).toEqual(WITHDRAWN)

      // Also once another product's newer yes has replaced the general withdrawal.
      await answer('grant')
      await deliver('lead-3', { ...YES, capturedAt: minutesFromNow(-1) })
      expect(await db.select().from(consentRecords)).toHaveLength(2)
    })

    it('a suppression and an unsubscribe stay', async () => {
      await deliver('lead-1', YES)
      const [lead] = await db.select().from(leads)
      await unsubscribe(new NextRequest(buildUnsubscribeUrl(lead?.id ?? '')))
      const suppressed = await db.select().from(suppressionEntries)
      expect(suppressed).toHaveLength(1)

      await deleteInAvala('lead-1')
      expect(await db.select().from(suppressionEntries)).toEqual(suppressed)
      const [deleted] = await db.select().from(leads)
      expect(deleted).toMatchObject({ unsubscribed: true, deletedAt: expect.any(Date) })

      await deliver('lead-2', { ...YES, capturedAt: minutesFromNow(1) })
      expect((await gate()).reasons).toEqual(['suppressed'])
    })

    it('a deletion that arrives before its capture leaves no yes and no personal data', async () => {
      await deleteInAvala('lead-1')
      expect(await deliver('lead-1', YES)).toBe('processed')
      expect(await deliver('lead-1', YES)).toBe('duplicate')

      expect(await db.select().from(consentRecords)).toHaveLength(0)
      expect(await db.select().from(leads)).toHaveLength(0)
      const events = JSON.stringify(await db.select().from(webhookEvents))
      expect(events).not.toContain(PERSON)
      expect(events).not.toContain(WORDS)

      await deliver('lead-2', { commercialContact: false, text: null })
      expect(await gate()).toEqual(NO_CONSENT)
    })

    it('a second deletion changes nothing', async () => {
      await deliver('lead-1', YES)
      await deleteInAvala('lead-1')
      const stored = () =>
        Promise.all([
          db.select().from(consentRecords),
          db.select().from(consentAudit),
          db.select().from(leads),
          db.select().from(contacts),
        ])
      const before = await stored()

      expect(await deleteInAvala('lead-1')).toBe('duplicate')
      expect(await deleteInAvala('lead-1', 'v2')).toBe('processed')
      expect(await stored()).toEqual(before)
    })

    it('ends a yes whose capture failed before its lead was stored', async () => {
      const [contact] = await db
        .insert(contacts)
        .values({ name: 'Persona Sintética 01', email: PERSON })
        .returning()
      await recordAvalaNewsConsent(serviceContext(), {
        payload: { lead: { id: 'lead-1' }, consent: YES },
        email: PERSON,
        contactId: contact?.id ?? '',
        eventId: 'avala:lead.captured:lead:lead-1:v1',
      })
      expect(await gate()).toEqual(ALLOWED)

      await deleteInAvala('lead-1')
      expect(await gate()).toEqual(NO_CONSENT)
    })
  })
})
