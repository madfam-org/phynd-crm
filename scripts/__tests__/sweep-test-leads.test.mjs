import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseArgs, runSweep, testReason } from '../sweep-test-leads.mjs'

// Synthetic data only.
const REAL = { source: 'marketing_contact', email: 'ana@empresa-ficticia.mx', name: 'Ana Ficticia' }
const FIXTURE = [
  { id: 'real', ...REAL },
  { id: 'smoke', source: 'provisioning_smoke', email: 'humo@empresa-ficticia.mx', name: 'Humo' },
  { id: 'e2e', source: 'nauta', email: 'e2e-42@empresa-ficticia.mx', name: 'Prueba' },
  { id: 'label', source: 'nauta', email: 'otra@empresa-ficticia.mx', name: '[e2e] Otra' },
  { id: 'probe', source: 'synthetic-probe', email: 'sonda@empresa-ficticia.mx', name: 'Sonda' },
]

/** A `postgres`-shaped fake over in-memory tables. */
function fakeSql() {
  const state = {
    leads: FIXTURE.map((lead) => ({ ...lead, deleted: false })),
    tags: [],
    tagged: new Set(),
    tasks: [
      { leadId: 'smoke', status: 'pending' },
      { leadId: 'real', status: 'pending' },
    ],
  }
  let readOnly = true
  const tx = async (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim()
    if (text.startsWith('set local')) return []
    if (text.startsWith('show')) return [{ transaction_read_only: readOnly ? 'on' : 'off' }]
    if (text.startsWith('select l.id'))
      return state.leads
        .filter((lead) => !lead.deleted)
        .map((lead) => ({ ...lead, tagged: state.tagged.has(lead.id) }))
    if (text.startsWith('select id from tags')) return state.tags
    if (readOnly) throw new Error('write in a read-only transaction')
    if (text.startsWith('insert into tags')) {
      state.tags.push({ id: values[0] })
      return state.tags
    }
    if (text.startsWith('insert into taggables')) {
      state.tagged.add(values[1])
      return []
    }
    if (text.startsWith('update leads')) {
      state.leads.find((lead) => lead.id === values[0]).deleted = true
      return []
    }
    if (text.startsWith('update activities')) {
      const open = state.tasks.filter((t) => t.leadId === values[0] && t.status === 'pending')
      for (const task of open) task.status = 'cancelled'
      return open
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

test('the dry-run counts by reason and writes nothing', async () => {
  const { sql, state } = fakeSql()
  assert.deepEqual(await runSweep(sql, { mode: 'dry-run' }), {
    mode: 'dry-run',
    live_leads: 5,
    test_leads: 4,
    by_source: 2,
    by_address: 1,
    by_label: 1,
    already_tagged: 0,
    to_tag: 4,
    to_archive: 3,
    tagged: 0,
    archived: 0,
    activities_cancelled: 0,
  })
  assert.equal(state.tagged.size, 0)
})

test('--tag marks test leads only, once, and archives nothing', async () => {
  const { sql, state } = fakeSql()
  assert.equal((await runSweep(sql, { mode: 'tag' })).tagged, 4)
  assert.deepEqual([...state.tagged].sort(), ['e2e', 'label', 'probe', 'smoke'])
  assert.equal(state.leads.some((lead) => lead.deleted), false)
  const again = await runSweep(sql, { mode: 'tag' })
  assert.equal(again.tagged, 0)
  assert.equal(again.already_tagged, 4)
  assert.equal(state.tags.length, 1)
})

test('--archive also removes them from the lists, except the probe lead', async () => {
  const { sql, state } = fakeSql()
  const report = await runSweep(sql, { mode: 'archive' })
  assert.equal(report.archived, 3)
  assert.equal(report.activities_cancelled, 1)
  assert.deepEqual(
    state.leads.filter((lead) => !lead.deleted).map((lead) => lead.id),
    ['real', 'probe'],
  )
  assert.equal(state.tasks.find((t) => t.leadId === 'real').status, 'pending')
  const again = await runSweep(sql, { mode: 'archive' })
  assert.equal(again.archived + again.tagged, 0)
})

test('the report never carries a name, an address or an id', async () => {
  const text = JSON.stringify(await runSweep(fakeSql().sql, { mode: 'archive' }))
  assert.equal(/ficticia|Humo|smoke"|e2e/i.test(text), false)
})

test('a person is never taken for a test', () => {
  for (const lead of [
    REAL,
    {},
    { email: 'ana@miexample.com' },
    { email: 'e2elena@empresa-ficticia.mx' },
    { email: 'ana@testigos-ficticios.mx', name: 'Testa Ficticia' },
    { source: 'ec_waitlist', email: 'ana@empresa-ficticia.mx' },
  ])
    assert.equal(testReason(lead), null, JSON.stringify(lead))
})

test('parseArgs: dry-run by default, one write mode at a time', () => {
  assert.equal(parseArgs([]).mode, 'dry-run')
  assert.equal(parseArgs(['--archive']).mode, 'archive')
  assert.throws(() => parseArgs(['--tag', '--archive']))
  assert.throws(() => parseArgs(['--apply']))
})
