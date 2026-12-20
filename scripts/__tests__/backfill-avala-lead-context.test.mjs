import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  AVALA_SERVICE_ACTOR,
  isTestLead,
  missingAttribution,
  nextBusinessDayDueAt,
  parseArgs,
  planEvent,
  planLead,
  runBackfill,
} from '../backfill-avala-lead-context.mjs'

// Synthetic data only.
function capture(eventId, avalaLeadId, lead = {}, extra = {}) {
  return {
    id: `we-${eventId}`,
    created_at: new Date('2026-06-01T12:00:00.000Z'),
    payload: {
      schema_version: '1',
      event_id: eventId,
      event_type: 'avala.lead.captured',
      source: 'avala',
      payload: {
        lead: { id: avalaLeadId, email: 'lead.uno@example.org', source: 'marketing_contact', ...lead },
        attribution: { sourcePage: '/contacto' },
      },
      ...extra,
    },
  }
}

/**
 * A `postgres`-shaped fake over in-memory tables. It answers the script's
 * queries by their text and records every write.
 */
function fakeSql({ events, leads, conversions, notes = [], readOnly = true }) {
  const writes = []
  const tx = (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim()
    if (text.startsWith('set local')) return Promise.resolve([])
    if (text.startsWith('show transaction_read_only'))
      return Promise.resolve([{ transaction_read_only: readOnly ? 'on' : 'off' }])
    if (text.startsWith('select id, payload, created_at from webhook_events'))
      return Promise.resolve(events)
    if (text.includes("metadata ->> 'event_id'") || text.includes("metadata ->> 'avala_lead_id'")) {
      const key = text.includes("'event_id'") ? 'event_id' : 'avala_lead_id'
      const conversion = conversions.find((c) => c.metadata[key] === values[0])
      const lead = conversion && leads.find((l) => l.id === conversion.lead_id)
      return Promise.resolve(lead ? [{ ...lead }] : [])
    }
    if (text.startsWith('select 1 from notes'))
      return Promise.resolve(
        notes.filter((n) => n.entity_id === values[0] && n.author_id === values[1]).map(() => ({ 1: 1 })),
      )
    if (text.startsWith('insert into notes')) {
      if (readOnly) throw new Error('write in a read-only transaction')
      const [id, content, entityId, authorId] = values
      notes.push({ id, content, entity_id: entityId, author_id: authorId })
      writes.push({ table: 'notes', entityId, content })
      return Promise.resolve([])
    }
    if (text.startsWith('update leads')) {
      if (readOnly) throw new Error('write in a read-only transaction')
      const [patch, id] = values
      const lead = leads.find((l) => l.id === id)
      lead.attribution = { ...(lead.attribution ?? {}), ...patch }
      writes.push({ table: 'leads', id, patch })
      return Promise.resolve([])
    }
    throw new Error(`unexpected query: ${text}`)
  }
  tx.json = (value) => value
  const sql = {
    begin: async (modeOrWork, maybeWork) => {
      const work = typeof modeOrWork === 'function' ? modeOrWork : maybeWork
      readOnly = typeof modeOrWork === 'string'
      return work(tx)
    },
  }
  return { sql, writes, notes, leads }
}

function fixture() {
  return {
    events: [
      capture('ev-1', 'avala-1', { message: 'Queremos una demostración.', leadType: 'ORGANIZATION' }),
      capture('ev-2', 'avala-2'),
      capture('ev-3', 'avala-3'),
      capture('ev-4', 'avala-4', {}, { redacted: true }),
      capture('ev-5', 'avala-5'),
    ],
    leads: [
      { id: 'lead-1', attribution: null, deleted_at: null },
      { id: 'lead-2', attribution: { landing_page: '/otra' }, deleted_at: null },
      { id: 'lead-3', attribution: null, deleted_at: new Date() },
    ],
    conversions: [
      { lead_id: 'lead-1', metadata: { event_id: 'ev-1', avala_lead_id: 'avala-1' } },
      // matched by the Avala lead id only
      { lead_id: 'lead-2', metadata: { avala_lead_id: 'avala-2' } },
      { lead_id: 'lead-3', metadata: { event_id: 'ev-3' } },
    ],
  }
}

test('dry-run reads only and reports counts', async () => {
  const { sql, writes } = fakeSql(fixture())
  const report = await runBackfill(sql, { apply: false })
  assert.equal(writes.length, 0)
  assert.deepEqual(report, {
    mode: 'dry-run',
    capture_events: 5,
    skipped_redacted: 1,
    skipped_no_lead: 1,
    skipped_lead_deleted: 1,
    leads_matched: 2,
    notes_to_write: 2,
    notes_with_message: 1,
    notes_already_present: 0,
    // lead-2 already has the only key its capture carries
    attributions_to_fill: 1,
    notes_written: 0,
    attributions_written: 0,
  })
})

test('the report never carries messages, emails or ids', async () => {
  const { sql } = fakeSql(fixture())
  const text = JSON.stringify(await runBackfill(sql, { apply: false }))
  for (const secret of ['Queremos', 'example.org', 'lead-1', 'avala-1', 'ev-1']) {
    assert.equal(text.includes(secret), false, secret)
  }
})

test('apply writes one note per lead and only the missing attribution keys', async () => {
  const state = fakeSql(fixture())
  const report = await runBackfill(state.sql, { apply: true })
  assert.equal(report.notes_written, 2)
  assert.equal(report.attributions_written, 1)

  const note = state.writes.find((w) => w.table === 'notes' && w.entityId === 'lead-1')
  assert.ok(note.content.startsWith('Queremos una demostración.\n\n— vía formulario de Avala'))
  assert.ok(note.content.includes('— tipo de lead: ORGANIZATION'))
  assert.equal(state.notes.every((n) => n.author_id === AVALA_SERVICE_ACTOR), true)

  assert.deepEqual(state.leads[0].attribution, { landing_page: '/contacto', lead_type: 'ORGANIZATION' })
  // an existing key is never changed
  assert.deepEqual(state.leads[1].attribution, { landing_page: '/otra' })
})

test('a second run writes nothing', async () => {
  const state = fakeSql(fixture())
  await runBackfill(state.sql, { apply: true })
  const before = state.writes.length
  const again = await runBackfill(state.sql, { apply: true })
  assert.equal(state.writes.length, before)
  assert.equal(again.notes_already_present, 2)
  assert.equal(again.notes_written, 0)
  assert.equal(again.attributions_written, 0)
})

test('missingAttribution keeps existing keys and returns null when nothing is missing', () => {
  assert.deepEqual(missingAttribution({ a: '1' }, { a: '2', b: '3' }), { b: '3' })
  assert.equal(missingAttribution({ a: '1' }, { a: '2' }), null)
  assert.equal(missingAttribution(null, null), null)
})

test('planEvent skips redacted records and deleted leads', () => {
  assert.equal(planEvent({ redacted: true }, { id: 'x' }).status, 'redacted')
  assert.equal(planEvent({}, null).status, 'no_lead')
  assert.equal(planEvent({}, { id: 'x', deleted_at: new Date() }).status, 'lead_deleted')
})

test('parseArgs: dry-run by default, rejects unknown arguments', () => {
  assert.equal(parseArgs([]).apply, false)
  assert.equal(parseArgs(['--apply']).apply, true)
  assert.throws(() => parseArgs(['--force']))
  assert.throws(() => parseArgs(['--database-env', 'not a name']))
})

// --owners-and-tasks --------------------------------------------------------

const OPEN_LEAD = {
  id: 'lead-x',
  source: 'marketing_contact',
  owner_id: null,
  contact_owner_id: null,
  name: 'Persona Ficticia',
  email: 'persona@empresa-ficticia.mx',
  has_activity: false,
}

/** The tables this pass reads and writes, behind a `postgres`-shaped fake. */
function ownersSql(leads, { users = ['user-1'], tasks = [] } = {}) {
  const state = { leads: leads.map((lead) => ({ ...OPEN_LEAD, ...lead })), tasks: [...tasks] }
  let readOnly = true
  const tx = async (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim()
    if (text.startsWith('set local')) return []
    if (text.startsWith('show transaction_read_only'))
      return [{ transaction_read_only: readOnly ? 'on' : 'off' }]
    if (text.startsWith('select id, payload')) return []
    if (text.startsWith('select id from users'))
      return users.includes(values[0]) ? [{ id: values[0] }] : []
    if (text.startsWith('select l.id, l.source'))
      return state.leads.map((lead) => ({
        ...lead,
        has_activity: lead.has_activity || state.tasks.some((task) => task.leadId === lead.id),
      }))
    if (readOnly) throw new Error('write in a read-only transaction')
    if (text.startsWith('update leads')) {
      const lead = state.leads.find((row) => row.id === values[1] && !row.owner_id)
      if (!lead) return []
      lead.owner_id = values[0]
      return [{ id: lead.id }]
    }
    if (text.startsWith('update activities')) {
      const open = state.tasks.filter((task) => task.leadId === values[1] && !task.ownerId)
      for (const task of open) task.ownerId = values[0]
      return open
    }
    if (text.startsWith('insert into activities')) {
      const [, title, description, dueAt, leadId, ownerId] = values
      state.tasks.push({ title, description, dueAt, leadId, ownerId })
      return []
    }
    throw new Error(`unexpected query: ${text}`)
  }
  const sql = {
    begin: async (modeOrWork, maybeWork) => {
      readOnly = typeof modeOrWork === 'string'
      return (maybeWork ?? modeOrWork)(tx)
    },
  }
  return { sql, state }
}

// Friday 18 December 2026, 12:00 in Mexico City: the next business day is Monday.
const NOW = new Date('2026-12-18T18:00:00.000Z')
const RUN = { ownersAndTasks: true, defaultOwner: 'user-1', now: NOW }

test('owners and tasks are written only when asked for', async () => {
  const { sql, state } = ownersSql([{ id: 'a' }])
  const report = await runBackfill(sql, { apply: true, defaultOwner: 'user-1', now: NOW })
  assert.equal(report.owners_and_tasks, undefined)
  assert.equal(state.leads[0].owner_id, null)
  assert.equal(state.tasks.length, 0)
})

test('the dry-run counts owners and tasks and writes nothing', async () => {
  const { sql, state } = ownersSql([
    { id: 'a' },
    { id: 'b', source: 'ec_waitlist' },
    { id: 'c', owner_id: 'user-2', has_activity: true },
    { id: 'd', source: 'provisioning_smoke' },
  ])
  const { owners_and_tasks: report } = await runBackfill(sql, { ...RUN, apply: false })
  assert.deepEqual(report, {
    default_owner_found: true,
    open_leads: 4,
    skipped_test: 1,
    owners_to_set: 2,
    tasks_to_open: 2,
    tasks_to_open_waitlist: 1,
    owners_written: 0,
    unowned_tasks_assigned: 0,
    tasks_written: 0,
  })
  assert.equal(state.tasks.length, 0)
})

test('apply assigns the contact owner first, then the default, and opens one task each', async () => {
  const { sql, state } = ownersSql([{ id: 'a' }, { id: 'b', contact_owner_id: 'user-2' }])
  const { owners_and_tasks: report } = await runBackfill(sql, { ...RUN, apply: true })
  assert.equal(report.owners_written, 2)
  assert.equal(report.tasks_written, 2)
  assert.deepEqual(
    state.leads.map((lead) => lead.owner_id),
    ['user-1', 'user-2'],
  )
  assert.equal(state.tasks[0].title, 'Primer contacto: Persona Ficticia')
  assert.equal(state.tasks[0].dueAt.toISOString(), '2026-12-21T15:00:00.000Z')
  assert.equal(state.tasks[1].ownerId, 'user-2')

  const again = (await runBackfill(sql, { ...RUN, apply: true })).owners_and_tasks
  assert.equal(again.owners_written + again.tasks_written, 0)
})

test('an existing unowned task follows the lead and no second one is opened', async () => {
  const { sql, state } = ownersSql([{ id: 'a' }], { tasks: [{ leadId: 'a', ownerId: null }] })
  const { owners_and_tasks: report } = await runBackfill(sql, { ...RUN, apply: true })
  assert.equal(report.unowned_tasks_assigned, 1)
  assert.equal(report.tasks_written, 0)
  assert.deepEqual(state.tasks, [{ leadId: 'a', ownerId: 'user-1' }])
})

test('apply refuses to write without a default owner that exists', async () => {
  for (const defaultOwner of [undefined, 'user-gone']) {
    const { sql, state } = ownersSql([{ id: 'a' }])
    await assert.rejects(runBackfill(sql, { ...RUN, apply: true, defaultOwner }), /no CRM user/)
    assert.equal(state.leads[0].owner_id, null)
    const dry = await runBackfill(sql, { ...RUN, apply: false, defaultOwner })
    assert.equal(dry.owners_and_tasks.default_owner_found, false)
  }
})

test('a waitlist task says it is not a sale; names never reach the report', async () => {
  assert.match(
    planLead({ ...OPEN_LEAD, source: 'ec_waitlist' }, 'user-1').task.description,
    /no es un prospecto de venta/,
  )
  const { sql } = ownersSql([{ id: 'a' }])
  const text = JSON.stringify(await runBackfill(sql, { ...RUN, apply: true }))
  assert.equal(/Ficticia|ficticia/.test(text), false)
})

test('test traffic is recognised by source, address or label', () => {
  for (const lead of [
    { source: 'synthetic-probe' },
    { email: 'E2E-1@empresa-ficticia.mx' },
    { email: 'a@mail.example.com' },
    { email: 'a@correo.invalid' },
    { name: '[prueba] Ana' },
    { email: 'ana@empresa-ficticia.mx', tagged_test: true },
  ])
    assert.equal(isTestLead(lead), true, JSON.stringify(lead))
  for (const lead of [{}, { email: 'ana@miexample.com' }, { email: 'e2elena@empresa-ficticia.mx' }])
    assert.equal(isTestLead(lead), false, JSON.stringify(lead))
})

test('the due date is 09:00 in Mexico City on the next business day', () => {
  // 23:30 on a Thursday in Mexico City is already Friday in UTC.
  assert.equal(
    nextBusinessDayDueAt(new Date('2026-12-18T05:30:00.000Z')).toISOString(),
    '2026-12-18T15:00:00.000Z',
  )
})
