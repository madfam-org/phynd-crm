#!/usr/bin/env node
/**
 * Unties from a person the visits joined before the 90-day limit existed that
 * fall outside it (owner-run).
 *
 * DECIDED 2026-12-31: those visits stay tied. Do not run this with `--apply`.
 * It is kept for its report and as the record of what it would have done.
 *
 * Since migration 0026 a form joins only the visits of the 90 days before it
 * (`VisitorTrackingService.attachVisits`). The records joined earlier
 * (`contact_id` set, `attached_at` null) can also hold older and later visits.
 * For each of those records this script:
 *
 *   - moves the visits outside the limit to the browser's own record, which has
 *     no name, as happens to new visits. The limit is measured from the forms
 *     that person sent, as in scripts/count-visits-joined-over-limit.sql;
 *   - sets the record's start, end and number of visits from what it keeps;
 *   - replaces the browser's id, on every one of those records, with a hash of
 *     the record's own id: a hash of the browser's id could be recomputed.
 *
 * It deletes no visit. A record with no form of that person keeps its visits
 * (there is no date to measure from) and only loses the browser's id. The raw
 * form copies in `webhook_events` are not touched and still hold that id.
 *
 * It cannot be undone from the CRM: which visits were untied is not written
 * down, since that list would tie them again. Only a database backup has it.
 *
 * Output: counts only — never names, pages or ids.
 *
 * Safety:
 *   - dry-run is the default and runs in a `BEGIN READ ONLY` transaction;
 *   - `--apply` needs `--expect-visits <n>`, the number of visits the owner
 *     approved, and writes nothing (exit 3) when the database holds another;
 *   - `--apply` writes everything in ONE transaction, reads the result back and
 *     rolls back if a visit is missing or one outside the limit is still tied.
 *   A second run finds nothing to do.
 *
 * Usage (local / port-forward):
 *   DATABASE_URL=postgresql://... node scripts/untie-visits-over-limit.mjs [--json]
 *   DATABASE_URL=... node scripts/untie-visits-over-limit.mjs --apply --expect-visits <n>
 *
 * Usage (in-cluster, piped from a checkout; see the break-glass rules in AGENTS.md):
 *   kubectl -n phynd-crm exec -i deploy/phynd-crm-worker -- \
 *     node --input-type=module - [--apply --expect-visits <n>] < scripts/untie-visits-over-limit.mjs
 *
 * Options:
 *   --apply                 write (default: dry-run)
 *   --expect-visits <n>     visits to untie, as approved; required with --apply
 *   --json                  print the machine-readable report only
 *   --database-env <NAME>   read the URL from env NAME (e.g. DATABASE_URL_TABLACO)
 */

import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const IDENT = /^[a-z_][a-z0-9_]*$/

/** Same as `VISIT_JOIN_DAYS`; the integration test compares the two outcomes. */
const JOIN_DAYS = 90
/** What `attachVisits` puts before the id of the records it creates. */
const ATTACHED_PREFIX = 'attached:'

/** The database is not as approved, or not as expected afterwards: nothing is written. */
export class RefusedError extends Error {}

export function emptyReport(mode) {
  return {
    mode,
    records: 0,
    visits: 0,
    visits_to_keep: 0,
    visits_without_a_form_kept: 0,
    visits_to_untie: 0,
    records_that_lose_visits: 0,
    browser_ids_to_replace: 0,
    visits_untied: 0,
    browser_records_created: 0,
    browser_ids_replaced: 0,
  }
}

/** The records joined before the limit, each with its last form and the visits outside it. */
async function readRecords(tx) {
  return tx`
    with records as (
      select id, contact_id, product, external_session_id
      from visitor_sessions
      where contact_id is not null and attached_at is null
    ),
    forms as (
      select r.id as record_id, c.converted_at as sent_at
      from records r
      join conversions c on c.visitor_session_id = r.id and c.contact_id = r.contact_id
      where c.type = 'visitor_to_lead'
    )
    select r.id, r.product, r.external_session_id as browser_id,
           (select max(f.sent_at) from forms f where f.record_id = r.id) as last_form,
           (select count(*)::int from visitor_page_views v where v.session_id = r.id) as visits,
           array(
             select v.id from visitor_page_views v
             where v.session_id = r.id
               and exists (select 1 from forms f where f.record_id = r.id)
               and not exists (
                 select 1 from forms f
                 where f.record_id = r.id
                   and v.viewed_at between f.sent_at - make_interval(days => ${JOIN_DAYS})
                                       and f.sent_at)
           ) as outside
    from records r
    order by r.id`
}

function fillPlan(report, records) {
  for (const record of records) {
    report.records++
    report.visits += record.visits
    report.visits_to_untie += record.outside.length
    if (!record.last_form) report.visits_without_a_form_kept += record.visits
    if (record.outside.length > 0) report.records_that_lose_visits++
    if (!record.browser_id.startsWith(ATTACHED_PREFIX)) report.browser_ids_to_replace++
  }
  report.visits_to_keep = report.visits - report.visits_to_untie
  return report
}

/** Moves one record's visits outside the limit to the browser's nameless record. */
async function untie(tx, record, report) {
  const created = await tx`
    insert into visitor_sessions (id, product, external_session_id, started_at)
    select ${randomUUID()}, ${record.product}, ${record.browser_id}, min(viewed_at)
    from visitor_page_views where id = any(${record.outside})
    on conflict (product, external_session_id) where contact_id is null do nothing
    returning id`
  report.browser_records_created += created.length
  const [browser] = await tx`
    select id from visitor_sessions
    where product = ${record.product} and external_session_id = ${record.browser_id}
      and contact_id is null
    for update`
  if (!browser) throw new RefusedError('a browser record could not be read back')

  const moved = await tx`
    update visitor_page_views set session_id = ${browser.id}
    where session_id = ${record.id} and id = any(${record.outside}) returning id`
  report.visits_untied += moved.length

  await tx`
    update visitor_sessions s
    set page_view_count = v.total, started_at = least(s.started_at, v.first_at), updated_at = now()
    from (select count(*)::int as total, min(viewed_at) as first_at
          from visitor_page_views where session_id = ${browser.id}) v
    where s.id = ${browser.id}`
  await tx`
    update visitor_sessions s
    set page_view_count = v.total, started_at = coalesce(v.first_at, ${record.last_form}),
        ended_at = ${record.last_form}, updated_at = now()
    from (select count(*)::int as total, min(viewed_at) as first_at
          from visitor_page_views where session_id = ${record.id}) v
    where s.id = ${record.id}`
}

async function replaceBrowserId(tx, record, report) {
  const hash = createHash('sha256').update(`${record.product}:record:${record.id}`).digest('hex')
  const replaced = await tx`
    update visitor_sessions
    set external_session_id = ${`${ATTACHED_PREFIX}${hash}`}, updated_at = now()
    where id = ${record.id} returning id`
  report.browser_ids_replaced += replaced.length
}

/** Writes the plan, then reads the records again: anything but the plan is refused. */
async function writePlan(tx, records, report) {
  for (const record of records) {
    if (record.outside.length > 0) await untie(tx, record, report)
    if (!record.browser_id.startsWith(ATTACHED_PREFIX)) await replaceBrowserId(tx, record, report)
  }
  const after = fillPlan(emptyReport('check'), await readRecords(tx))
  const asPlanned =
    report.visits_untied === report.visits_to_untie &&
    after.records === report.records &&
    after.visits === report.visits_to_keep &&
    after.visits_to_untie === 0 &&
    after.browser_ids_to_replace === 0
  if (!asPlanned) {
    throw new RefusedError('the result is not the one planned; everything was rolled back')
  }
}

export async function runUntie(sql, { apply, expectVisits }) {
  const report = emptyReport(apply ? 'apply' : 'dry-run')
  const work = async (tx) => {
    await tx`set local statement_timeout = '60s'`
    await tx`set local lock_timeout = '10s'`
    if (!apply) {
      const [{ transaction_read_only: ro }] = await tx`show transaction_read_only`
      if (ro !== 'on') throw new Error('transaction is not read-only; aborting')
    }
    const records = await readRecords(tx)
    fillPlan(report, records)
    if (!apply) return
    if (report.visits_to_untie !== expectVisits) {
      throw new RefusedError(
        `${report.visits_to_untie} visits to untie, ${expectVisits} approved; nothing was written`,
      )
    }
    await writePlan(tx, records, report)
  }
  if (apply) await sql.begin(work)
  else await sql.begin('read only', work)
  return report
}

export function parseArgs(argv) {
  const args = { json: false, apply: false, expectVisits: null, databaseEnv: 'DATABASE_URL' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') args.json = true
    else if (a === '--apply') args.apply = true
    else if (a === '--expect-visits') {
      const value = argv[++i] ?? ''
      if (!/^\d+$/.test(value)) throw new Error('--expect-visits must be a whole number')
      args.expectVisits = Number(value)
    } else if (a === '--database-env') args.databaseEnv = argv[++i] ?? ''
    else if (a === '-') continue
    else throw new Error(`unknown argument: ${a}`)
  }
  if (!IDENT.test(args.databaseEnv.toLowerCase()))
    throw new Error('--database-env must be an env var name')
  if (args.apply && args.expectVisits === null)
    throw new Error('--apply needs --expect-visits <n>, the number of visits approved')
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
    `records joined before the limit: ${report.records}, with ${report.visits} visits`,
    `visits to untie: ${report.visits_to_untie}, from ${report.records_that_lose_visits} records`,
    `visits to keep: ${report.visits_to_keep} (${report.visits_without_a_form_kept} with no form to measure from)`,
    `browser ids to replace: ${report.browser_ids_to_replace}`,
  ]
  if (report.mode === 'apply') {
    lines.push(
      `written: ${report.visits_untied} visits untied, ${report.browser_records_created} browser records created, ${report.browser_ids_replaced} browser ids replaced`,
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
    const report = await runUntie(sql, args)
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
    const refused = err instanceof RefusedError
    process.stderr.write(
      `untie-visits-over-limit ${refused ? 'REFUSED' : 'failed'}: ${err instanceof Error ? err.message : String(err)}\n`,
    )
    process.exit(refused ? 3 : 1)
  })
}
