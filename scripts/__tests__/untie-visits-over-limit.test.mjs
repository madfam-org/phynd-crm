/**
 * What the script accepts. What it writes is tested on a real Postgres by
 * apps/web/src/app/api/webhooks/avala/__tests__/visit-limit-postgres.integration.test.ts.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { RefusedError, parseArgs, runUntie } from '../untie-visits-over-limit.mjs'

test('parseArgs: dry-run by default; --apply only with the approved number', () => {
  assert.deepEqual(parseArgs([]), {
    json: false,
    apply: false,
    expectVisits: null,
    databaseEnv: 'DATABASE_URL',
  })
  assert.equal(parseArgs(['-', '--apply', '--expect-visits', '0']).expectVisits, 0)
  assert.throws(() => parseArgs(['--apply']), /--expect-visits/)
  for (const value of ['', '-1', '2.5', 'all'])
    assert.throws(() => parseArgs(['--apply', '--expect-visits', value]), /whole number/)
  assert.throws(() => parseArgs(['--force']), /unknown argument/)
  assert.throws(() => parseArgs(['--database-env', 'X; drop']), /env var name/)
})

/** A `postgres`-shaped fake whose moves never happen. */
function fakeSql({ readOnly = 'on' } = {}) {
  const writes = []
  const record = {
    id: 'r1',
    product: 'avala',
    browser_id: 'b1',
    last_form: new Date(0),
    visits: 2,
    outside: ['v1'],
  }
  const tx = async (strings) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim()
    if (text.startsWith('set local')) return []
    if (text.startsWith('show')) return [{ transaction_read_only: readOnly }]
    if (text.startsWith('with records')) return [record]
    if (text.startsWith('select id from visitor_sessions')) return [{ id: 'nameless' }]
    writes.push(text)
    return []
  }
  return {
    writes,
    sql: { begin: async (modeOrWork, work) => (work ?? modeOrWork)(tx) },
  }
}

test('a dry-run on a transaction that can write stops before reading', async () => {
  const { sql, writes } = fakeSql({ readOnly: 'off' })
  await assert.rejects(runUntie(sql, { apply: false }), /not read-only/)
  assert.deepEqual(writes, [])
})

test('--apply writes nothing when the number is another, and rolls back a result it did not plan', async () => {
  const other = fakeSql()
  await assert.rejects(runUntie(other.sql, { apply: true, expectVisits: 7 }), RefusedError)
  assert.deepEqual(other.writes, [])
  await assert.rejects(
    runUntie(fakeSql().sql, { apply: true, expectVisits: 1 }),
    /not the one planned; everything was rolled back/,
  )
})
