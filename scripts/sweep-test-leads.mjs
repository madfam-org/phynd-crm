#!/usr/bin/env node
/**
 * One-off sweep of test and smoke leads (owner-run, dry-run default).
 *
 * Finds live leads that are test traffic by what they carry (G5 of
 * docs/LEAD_INTAKE_GAPS_AND_ENRICHMENT_2026-11-16.md), never by a list of
 * people:
 *   - source: a source only synthetic traffic uses (`provisioning_smoke`, the
 *     `synthetic-probe` lead);
 *   - address: the contact's email is at a reserved domain (`*.invalid`,
 *     `*.test`, `*.example`, `*.localhost`, `example.com|net|org`) or is an
 *     end-to-end address (`e2e@`, `e2e-…@`, `e2e+…@`);
 *   - label: the contact's name carries `[e2e]`, `[test]` or `[prueba]`.
 *
 * What it writes, and only with a write flag:
 *   --tag      the tag `test` on each of those leads (created when missing).
 *              Nothing else changes; removing the tag undoes it.
 *   --archive  the same tag, plus: the lead is soft-deleted (`deleted_at`), so
 *              it leaves every list, and its pending activities are cancelled.
 *              The synthetic probe's lead is tagged and never archived: the
 *              revenue-loop probe reuses that row.
 *
 * Contacts, notes, conversions and stored webhook records are never touched.
 * A second run writes nothing.
 *
 * Output: counts only, never names, emails or ids.
 *
 * Safety: the dry-run runs in a `BEGIN READ ONLY` transaction; a write runs in
 * ONE transaction (all or nothing).
 *
 * Usage (local / port-forward):
 *   DATABASE_URL=postgresql://... node scripts/sweep-test-leads.mjs [--json]
 *   DATABASE_URL=... node scripts/sweep-test-leads.mjs --tag
 *   DATABASE_URL=... node scripts/sweep-test-leads.mjs --archive
 *
 * Usage (in-cluster, piped from a checkout; see the break-glass rules in AGENTS.md):
 *   kubectl -n phynd-crm exec -i deploy/phynd-crm-worker -- \
 *     node --input-type=module - [--tag|--archive] < scripts/sweep-test-leads.mjs
 *
 * Options:
 *   --json                  print the machine-readable report only
 *   --database-env <NAME>   read the URL from env NAME (e.g. DATABASE_URL_TABLACO)
 */

import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const IDENT = /^[a-z_][a-z0-9_]*$/

export const TEST_TAG = 'test'
const PROBE_SOURCE = 'synthetic-probe'
const TEST_SOURCES = ['provisioning_smoke', PROBE_SOURCE]
const TEST_EMAIL =
  /(^e2e([-+._][^@]*)?@)|(@([^@]+[.])?(example[.](com|net|org)|invalid|test|example|localhost)$)/
const TEST_NAME = /\[(e2e|test|prueba)\]/i

/** Why a lead is test traffic (`source`, `address`, `label`), or null. */
export function testReason({ source, email, name }) {
  if (TEST_SOURCES.includes((source ?? '').trim().toLowerCase())) return 'source'
  if (TEST_EMAIL.test((email ?? '').trim().toLowerCase())) return 'address'
  if (TEST_NAME.test(name ?? '')) return 'label'
  return null
}

export function emptyReport(mode) {
  return {
    mode,
    live_leads: 0,
    test_leads: 0,
    by_source: 0,
    by_address: 0,
    by_label: 0,
    already_tagged: 0,
    to_tag: 0,
    to_archive: 0,
    tagged: 0,
    archived: 0,
    activities_cancelled: 0,
  }
}

async function ensureTag(tx) {
  const [existing] = await tx`
    select id from tags where lower(name) = ${TEST_TAG} order by created_at limit 1`
  if (existing) return existing.id
  const [created] = await tx`
    insert into tags (id, name) values (${randomUUID()}, ${TEST_TAG}) returning id`
  return created.id
}

/** `mode`: `dry-run`, `tag` or `archive`. */
export async function runSweep(sql, { mode }) {
  const write = mode !== 'dry-run'
  const report = emptyReport(mode)
  const work = async (tx) => {
    await tx`set local statement_timeout = '120s'`
    if (!write) {
      const [{ transaction_read_only: ro }] = await tx`show transaction_read_only`
      if (ro !== 'on') throw new Error('transaction is not read-only; aborting')
    }
    const leads = await tx`
      select l.id, l.source, c.email, c.name,
             exists (select 1 from taggables g join tags t on t.id = g.tag_id
                     where g.entity_type = 'lead' and g.entity_id = l.id
                       and lower(t.name) = ${TEST_TAG}) as tagged
      from leads l left join contacts c on c.id = l.contact_id
      where l.deleted_at is null
      order by l.created_at, l.id`
    const tagId = write ? await ensureTag(tx) : null
    for (const lead of leads) {
      report.live_leads++
      const reason = testReason(lead)
      if (!reason) continue
      report.test_leads++
      report[`by_${reason}`]++
      if (lead.tagged) report.already_tagged++
      else report.to_tag++
      const archivable = lead.source !== PROBE_SOURCE
      if (archivable) report.to_archive++
      if (!write) continue

      if (!lead.tagged) {
        await tx`
          insert into taggables (tag_id, entity_type, entity_id)
          values (${tagId}, 'lead', ${lead.id}) on conflict do nothing`
        report.tagged++
      }
      if (mode === 'archive' && archivable) {
        await tx`
          update leads set deleted_at = now(), updated_at = now()
          where id = ${lead.id} and deleted_at is null`
        report.archived++
        const cancelled = await tx`
          update activities set status = 'cancelled', updated_at = now()
          where entity_type = 'lead' and entity_id = ${lead.id} and status = 'pending'
          returning id`
        report.activities_cancelled += cancelled.length
      }
    }
  }
  if (write) await sql.begin(work)
  else await sql.begin('read only', work)
  return report
}

export function parseArgs(argv) {
  const args = { json: false, mode: 'dry-run', databaseEnv: 'DATABASE_URL' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') args.json = true
    else if (a === '--tag' || a === '--archive') {
      if (args.mode !== 'dry-run') throw new Error('use --tag or --archive, not both')
      args.mode = a.slice(2)
    } else if (a === '--database-env') args.databaseEnv = argv[++i] ?? ''
    else if (a === '-') continue
    else throw new Error(`unknown argument: ${a}`)
  }
  if (!IDENT.test(args.databaseEnv.toLowerCase()))
    throw new Error('--database-env must be an env var name')
  return args
}

/** Same resolution as scripts/link-janua-users.mjs (see resolve-postgres.test.mjs). */
export function resolvePostgresPath({ cwd = process.cwd(), scriptUrl = import.meta.url } = {}) {
  const bases = [path.join(cwd, 'node_modules/@phynd/db'), path.join(cwd, 'packages/db')]
  try {
    bases.push(path.join(path.dirname(fileURLToPath(scriptUrl)), '../packages/db'))
  } catch {
    // piped on stdin: no script file to resolve from
  }
  bases.push(cwd)
  for (const base of bases) {
    try {
      const real = realpathSync(base)
      return createRequire(path.join(real, 'package.json')).resolve('postgres')
    } catch {
      // try the next location
    }
  }
  throw new Error(
    `cannot resolve the \`postgres\` package from ${cwd}; run from the repo root (after pnpm install) or the worker /app`,
  )
}

function printHuman(report) {
  const lines = [
    `mode: ${report.mode}${report.mode === 'dry-run' ? ' (no writes)' : ''}`,
    `live leads: ${report.live_leads}`,
    `test leads: ${report.test_leads} (${report.by_source} by source, ${report.by_address} by address, ${report.by_label} by label)`,
    `tag: ${report.to_tag} to tag, ${report.already_tagged} already tagged`,
    `archive: ${report.to_archive} would be archived by --archive`,
  ]
  if (report.mode !== 'dry-run') {
    lines.push(
      `written: ${report.tagged} tagged, ${report.archived} archived, ${report.activities_cancelled} activities cancelled`,
    )
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const url = process.env[args.databaseEnv]
  if (!url) {
    process.stderr.write(`${args.databaseEnv} is required\n`)
    process.exit(2)
  }
  const resolved = resolvePostgresPath()
  const postgres = createRequire(resolved)(resolved)
  const sql = postgres(url, { max: 1, connect_timeout: 10, idle_timeout: 5, onnotice: () => {} })
  try {
    const report = await runSweep(sql, { mode: args.mode })
    if (args.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    else printHuman(report)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

const invokedPath = process.argv[1]
const isMain =
  !invokedPath ||
  invokedPath === '-' ||
  import.meta.url === pathToFileURL(path.resolve(invokedPath)).href
if (isMain) {
  main().catch((err) => {
    process.stderr.write(
      `sweep-test-leads failed: ${err instanceof Error ? err.message : String(err)}\n`,
    )
    process.exit(1)
  })
}
