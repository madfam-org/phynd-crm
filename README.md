# Phynd CRM

A phygital CRM platform -- "Synthetic Single Pane of Glass" -- that federates real-time data from six MADFAM ecosystem platforms without duplicating it. Open-source core with a commercial SaaS tier.

Current codebase and production observations are tracked in
[`docs/CODEBASE_AND_PROD_EVIDENCE_2026-05-27.md`](docs/CODEBASE_AND_PROD_EVIDENCE_2026-05-27.md).

**Roadmap and remediation:** canonical sequencing lives in
[`docs/ROADMAP.md`](docs/ROADMAP.md) and the executable plan in
[`docs/MADFAM_TRUTH_LAYER_REMEDIATION.md`](docs/MADFAM_TRUTH_LAYER_REMEDIATION.md).

## Overview

Phynd owns CRM-native entities (contacts, leads, opportunities, pipelines) and virtualizes identity, billing, custom orders, fabrication status, and 3D asset data from external systems. Rather than copying data through ETL pipelines, Phynd queries each upstream platform on demand through a federation layer that handles caching, circuit breaking, retry logic, and partial failure tolerance.

## Role in the MADFAM monetization engine

Phynd CRM is the **consent and attribution** end of MADFAM's commercial pipeline. Other platforms in the ecosystem
discover demand, price it, take payment, and grant access. Phynd owns the two questions that bracket all of that:
*are we permitted to contact this person at all?* and *which outreach produced this paying customer?*

- **Consent** — system of record for marketing consent under Mexico's LFPDPPP, scoped per identifier and channel,
  with an audit trail on every transition. A yes whose words name one product opens only that product's campaigns.
- **Double opt-in** — a captured address is not a contactable address until the holder confirms it.
- **Suppression** — a cross-product suppression list that outranks any consent record. Suppression always wins.
- **One-click unsubscribe** — RFC-8058 unsubscribe support on outbound email.
- **Authorization** — outbound campaigns pass an explicit authorization step before any send.
- **Attribution** — a completed purchase is recorded back against the outreach and consent basis it came from,
  which is what makes acquisition measurable for the rest of the ecosystem.

Commercially this makes Phynd both a brake and a meter: it is the component entitled to say *no* to a send, and the
place where revenue is tied back to the outreach that caused it.

API-level detail for the consent and suppression surfaces lives in [`docs/CONSENT_API.md`](docs/CONSENT_API.md).

> **Boundary note.** This is a deliberately sanitized summary of the repository's *designed* role. It is not a
> statement about the live state of any deployment. The canonical end-to-end description of the monetization
> pipeline is private and lives in the `internal-devops` repository at `docs/monetization-engine.md`. Deployment
> topology, credential names, environment configuration, and incident detail are not reproduced here and should
> not be added to this repository.

_Last Updated: 2026-11-26_

## Architecture

```
                         +------------------+
                         |   apps/web       |
                         |  (Next.js 15)    |
                         +--------+---------+
                                  |
                          tRPC / API Routes
                                  |
                     +------------+------------+
                     |  packages/services      |
                     |  (business logic)       |
                     +------------+------------+
                                  |
              +-------------------+-------------------+
              |                                       |
   +----------+----------+             +--------------+--------------+
   |   packages/db       |             |   packages/federation       |
   |   (Drizzle + PG)    |             |   (data virtualization)     |
   +---------------------+             +--+-----+------+-------+--+-+
                                          |     |      |       |  |
                                       Janua  Janua   Dhanam Cotiza Pravara Forj
                                              Telemetry
```

All federation calls use `Promise.allSettled()` so that a failure in one provider does not block the rest of the page. The service layer is transport-agnostic: tRPC is the main application transport, and GraphQL Yoga at `/api/graphql` shares the same `FEDERATION_API_TOKEN` service-auth path for Selva agents.

## Tech Stack

| Layer          | Technology                                     |
| -------------- | ---------------------------------------------- |
| Monorepo       | Turborepo + pnpm workspaces                    |
| Frontend       | Next.js 15 (App Router), React 19, Tailwind 4  |
| UI Components  | shadcn/ui                                       |
| API            | tRPC v11, GraphQL Yoga endpoint                |
| ORM            | Drizzle ORM                                     |
| Database       | PostgreSQL 16                                   |
| Cache / Queue  | Redis 7 (ioredis) + BullMQ                     |
| Auth           | Auth.js v5 with Janua as OIDC provider; the session user id is the Janua `sub` ([`docs/IDENTITY.md`](docs/IDENTITY.md)) |
| Lint / Format  | Biome                                           |
| Testing        | Vitest (unit), Playwright (E2E)                 |
| Language       | TypeScript 5.7                                  |

## Project Structure

```
phynd-crm/
  apps/
    web/              Next.js frontend and API routes
    worker/           BullMQ background job processors
  packages/
    api/              tRPC routers
    config/           Zod env validation and feature flags
    db/               Drizzle schema and migrations
    federation/       Data virtualization layer (providers, cache, retry, circuit breaker)
    logging/          Structured logging (pino)
    services/         Transport-agnostic business logic
    types/            Shared TypeScript types
    ui/               Shared UI primitives
  tooling/            Shared tsconfig and Biome config
  docker/             Docker Compose for local Postgres and Redis
```

## Getting Started

### Prerequisites

- Node.js >= 22
- pnpm >= 9
- Docker (for PostgreSQL and Redis)

### Setup

```bash
git clone https://github.com/madfam-org/phynd-crm.git
cd phynd-crm
pnpm install

# Start infrastructure
docker compose -f docker/docker-compose.yml up -d

# Configure environment
cp .env.example .env
# Edit .env with your Janua OIDC credentials and any other values

# Database setup
pnpm db:generate
pnpm db:migrate
pnpm db:seed

# Start development
pnpm dev
```

The app will be available at `http://localhost:3000`.

### Development Commands

| Command            | Description                                 |
| ------------------ | ------------------------------------------- |
| `pnpm dev`         | Start all apps in development mode          |
| `pnpm build`       | Build all packages                          |
| `pnpm typecheck`   | Run TypeScript checks across the monorepo   |
| `pnpm lint`        | Run Biome linter                            |
| `pnpm format`      | Run Biome formatter                         |
| `pnpm test`        | Run Vitest unit tests                       |
| `pnpm test:e2e`    | Run Playwright end-to-end tests             |
| `pnpm db:generate` | Generate Drizzle migrations                 |
| `pnpm db:migrate`  | Apply database migrations                   |
| `pnpm db:seed`     | Seed the database with sample data          |
| `pnpm db:studio`   | Open Drizzle Studio for database inspection |
| `pnpm clean`       | Remove build artifacts                      |
| `pnpm verify:prod-auth` | Verify production OIDC URLs (no pod leaks; callback host matches base) |
| `pnpm verify:post-deploy` | Live deploy smoke: `/api/health` with retries (`--retries`, `--retry-delay-ms`); optional `--with-prod-auth`, `--with-selva-agent` |
| `pnpm verify:migrations` | Verify every journal migration has its SQL file (repo only, not a database) |
| `node scripts/db-migrate.mjs` | Deployed-database migration status; `--apply` applies pending ones ([runbook](docs/runbooks/apply-migrations.md)) |
| `pnpm db:migrate:tier` | Apply tier migrations when `DATABASE_URL` is set (`--check-only` for artifacts only) |
| `pnpm verify:pilot-readiness` | Bundle: prod auth + migrations + PP5 webhook lanes + Selva probe |
| `pnpm verify:pilot-go-live` | Full pre-flight before staging/prod pilot (see `docs/runbooks/PILOT_GO_LIVE.md`) |
| `pnpm pp5:pilot-ops` | Operator checklist: automated gates + manual Enclii steps (`--live` with `CRM_BASE_URL`) |
| `pnpm verify:janua-oidc` | Janua OIDC redirect URI checklist for Phase 0 Janua admin |
| `pnpm verify:selva-agent` | Selva service-token integration smoke test |

## Identity and access

The full model is in [`docs/IDENTITY.md`](docs/IDENTITY.md). In short:

- **The acting user id is the Janua `sub`.** Staff sign in through Auth.js v5
  with Janua as the OIDC provider (JWT sessions, no adapter). The `jwt`
  callback sets `session.user.id` to the Janua OIDC `sub` at sign-in and refuses
  a sign-in whose `sub` is missing or differs from `account.providerAccountId`.
  Auth.js's own `token.sub` is a fresh random UUID at every sign-in and is never
  used as an id. Sessions minted before 2026-09-30 carry no `januaSub` and are
  dropped once, so the user signs in again.
- **CRM users are linked, never auto-created.** A CRM `users` row has its own id
  (`users.id`) and links to a Janua subject through the unique column
  `users.external_janua_id`. Each request resolves the subject to the linked
  `users.id` once (`crmUserId`, cached 30 s per tenant and subject).
- **Admins link and unlink.** Settings → Users shows each user's link state with
  **Link Janua identity** / **Unlink Janua identity**. The admin-only tRPC
  procedures are `users.linkJanua({ id, januaSub })` and
  `users.unlinkJanua({ id })`; `users.create` also accepts `externalJanuaId`.
  Conflicts (user already linked, subject taken) return `CONFLICT`, reserved
  principal ids are refused, and every change writes an audit log line.
  `users.me` returns `{ januaSub, crmUserId, linked }` to any signed-in user.
- **Unlinked users get a typed 412.** Owner foreign-key writes and per-user reads
  (`listMine`, notifications, `activities.create`, `contacts.bulkCreate`) need a
  linked CRM user. For an unlinked Janua identity they fail with tRPC
  `PRECONDITION_FAILED` (HTTP 412) and `data.appCode = 'CRM_USER_NOT_LINKED'`;
  the web client shows the Spanish «no vinculada» message once and does not
  retry. Shared reads (lists, detail pages, search, analytics) keep working.
- Service, system, demo and dev principals (`service:selva`, `system`,
  `service:email-drip`, `demo-{sessionId}`, `dev-user`) keep their fixed ids.

### Operator scripts (dry-run first)

These scripts are owner-run, print counts and short ids only, and resolve the
`postgres` driver from the repo root or from the worker image. Run them locally
against a port-forward, or piped into the worker pod under the break-glass rules
in [`AGENTS.md`](AGENTS.md). Pass `--database-env DATABASE_URL_<TENANT>` for a
per-tenant database and `--json` for machine-readable output.

| Script | What it does | Writes? |
| --- | --- | --- |
| `scripts/audit-session-user-ids.mjs` | Per actor column, counts values that match no known Janua subject, CRM user, service principal or demo id (the per-login random ids written before 2026-09-30), with distinct counts and date ranges | Never: one `BEGIN READ ONLY` transaction, rolled back |
| `scripts/sweep-test-leads.mjs` | Finds test and smoke leads by rule (synthetic source, reserved or end-to-end address, `[e2e]`/`[test]`/`[prueba]` label); prints counts only. A second run writes nothing | Only with `--tag` (adds the tag `test`) or `--archive` (tag, soft-delete, pending activities cancelled), one transaction |
| `scripts/link-janua-users.mjs` | Lists CRM users with no `external_janua_id`; validates a `{ "<users.id>": "<janua sub>" }` mapping | Only with `--apply`, all-or-nothing |
| `scripts/backfill-avala-lead-context.mjs` | For leads stored from `avala.lead.captured` before the receiver kept the message and lead type: adds the Avala note on the lead and the attribution keys the lead lacks, read from the raw `webhook_events` record; prints counts only. Skips deleted leads and redacted records; a second run writes nothing. With `--owners-and-tasks` it also gives every open, non-test lead (any source, status `new`) an owner when it has none and one «Primer contacto» task when it has no activity | Only with `--apply`, one transaction |
| `scripts/count-visits-joined-over-limit.sql` | Counts the visits tied to a person before the 90-day, one-product limit existed: how many are over the limit, how many came after the form. Counts only, no names or ids; run with `psql` | Never: one `SELECT` |
| `scripts/untie-visits-over-limit.mjs` | For the visits tied to a person before the 90-day limit existed: moves those outside it (older, or made after the form) to the browser's own record, which has no name, and replaces the browser's id on the records that keep a name. Deletes no visit. Prints counts only; a second run writes nothing. Cannot be undone from the CRM. **Decided 2026-12-31: those visits stay tied, so do not run it with `--apply`** | Only with `--apply --expect-visits <n>` (the number approved; another number writes nothing, exit `3`), one transaction |
| `scripts/import-engagements.mjs` | Idempotent client import from a JSON manifest (contacts → opportunity → engagements → quotes → artifacts → events), every record keyed by `external_references` (provider `madfam-ops`); prints per-record create / link / update / unchanged | Only with `--apply`, all-or-nothing |

```bash
# 1. Read-only damage assessment
DATABASE_URL=postgresql://... node scripts/audit-session-user-ids.mjs

# 2. Dry-run: list unlinked users, then validate a mapping (no writes)
DATABASE_URL=postgresql://... node scripts/link-janua-users.mjs
DATABASE_URL=postgresql://... node scripts/link-janua-users.mjs --links links.json

# 3. Apply only after the dry-run reports every link as valid
DATABASE_URL=postgresql://... node scripts/link-janua-users.mjs --links links.json --apply

# In-cluster variant (piped from a checkout; read the dry-run before any --apply)
kubectl -n phynd-crm exec -i deploy/phynd-crm-worker -- \
  node --input-type=module - --links-json '{"<users.id>":"<janua sub>"}' \
  < scripts/link-janua-users.mjs
```

`link-janua-users.mjs` exits `3` when `--apply` was refused because a link was
invalid (nothing is written), `2` when the database URL is missing, and `1` on
any other error. Interpreting the audit output and the repair options (an owner
decision; no data fix ships with the code) are covered in
[`docs/IDENTITY.md`](docs/IDENTITY.md#damage-assessment-for-the-per-login-ids).

**Client import.** The manifest format is the JSON Schema
[`scripts/engagement-import/manifest.schema.json`](scripts/engagement-import/manifest.schema.json);
[`example.manifest.json`](scripts/engagement-import/example.manifest.json) is synthetic.
Real client manifests stay in the private operations repo. The manifest arrives on
stdin, so in-cluster runs copy the script into the pod first:

```bash
# Local / port-forward: dry-run, read it, then apply. A second --apply reports every record unchanged.
DATABASE_URL=postgresql://... node scripts/import-engagements.mjs --owner-email <crm user email> < manifest.json
DATABASE_URL=postgresql://... node scripts/import-engagements.mjs --owner-email <crm user email> --apply < manifest.json

# In-cluster (break-glass rules in AGENTS.md)
kubectl -n phynd-crm exec -i deploy/phynd-crm-worker -- \
  sh -c 'cat > /tmp/import-engagements.mjs' < scripts/import-engagements.mjs
kubectl -n phynd-crm exec -i deploy/phynd-crm-worker -- \
  node /tmp/import-engagements.mjs --owner-email <crm user email> [--apply] < manifest.json
```

Per engagement the manifest can also carry `contacts[]` (extra contacts and their
portal access), `items[]` (milestones, deliverables, actionables, decisions) and
`payments[]` (payment records without the evidence file). Contacts take
`preferred_name` and `spanish_formality` (`tu`/`usted`).

**A field the manifest omits is never written to an existing row**, whether it
was adopted with `crm_id` or created by an earlier run. Defaults apply only to
rows being created. The manifest can set values but never clear them: clear
them in the CRM.

It refuses (exit `3`, nothing written) on any blocker:

- an unknown or ambiguous owner;
- a missing pipeline stage;
- a new contact whose email another contact already has (set `crm_id` to adopt that contact);
- a reference to a deleted row;
- a quote status moving backwards (e.g. accepted to draft);
- a payment status moving backwards (recorded, then verified, then voided only);
- portal access for a contact without email;
- events while `engagement_events.visibility` (migration `0015`) is missing;
- items, engagement contacts or payments before migrations `0016`/`0017`.

Every event must state `visibility`. Payments refuse account, CLABE or card
numbers: at most the last 4 digits. Importing a payment does not touch the order
and writes no client event. Imported quotes, artifacts, client-visible items and
payments appear in the client portal; see the schema descriptions. Exit `4`
means the manifest is invalid.

## Federation Layer

Phynd uses a data virtualization pattern rather than ETL. Each external platform is represented by a class that implements the `FederationProvider` interface, exposing a uniform API for querying upstream data.

### Cache Strategy

- Redis-backed with tenant-namespaced keys: `phynd:{tenantId}:fed:{provider}:{id}`
- Per-provider TTLs tuned to each platform's data volatility
- Webhook-driven cache invalidation for real-time consistency

### Circuit Breaker

The federation layer wraps each provider with a circuit breaker to prevent cascading failures:

| State     | Behavior                                                  |
| --------- | --------------------------------------------------------- |
| CLOSED    | Normal operation; requests pass through to the provider   |
| OPEN      | Triggered after 5 failures in 60 seconds; all calls fail fast |
| HALF_OPEN | After 30 seconds, allows probe requests through           |
| CLOSED    | Restored after 3 consecutive successes in HALF_OPEN state |

### Retry Policy

Failed requests are retried with exponential backoff and jitter to avoid thundering-herd effects.

### Partial Failure Tolerance

All SPOG (Single Pane of Glass) queries use `Promise.allSettled()`. If one provider is down or slow, the remaining providers still return data and the UI renders a partial view with a degradation indicator.

## External Systems

Phynd federates data from six active platforms in the MADFAM ecosystem:

| Platform             | Role                          | Status              | Integration              |
| -------------------- | ----------------------------- | ------------------- | ------------------------ |
| **Janua**            | Identity and access (OIDC)    | Active              | OIDC provider, REST API, webhook cache invalidation |
| **Janua Telemetry**  | Visitor sessions / page views | Active              | REST API (TTL=60s), UTM tracking |
| **Dhanam**           | Billing and monetization      | Active              | REST SDK with idempotency keys |
| **Cotiza Studio**    | Custom orders / quotes        | Active              | REST + WebSocket for real-time updates |
| **PravaraMES**       | Fabrication order status      | Active              | REST (+ WebSocket future) |
| **Forj**             | 3D digital assets / storefront | Active              | REST API, 3D asset interactions |

## Current Implementation Status

The original PRD is still useful as strategy, but the codebase has moved beyond
the first MVP slice. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for phased targets
and [`docs/MADFAM_TRUTH_LAYER_REMEDIATION.md`](docs/MADFAM_TRUTH_LAYER_REMEDIATION.md)
for the full gap-closure plan (MADFAM tenant truth layer, SKU loop, Selva
copilot).

**Snapshot (2026-07-09, two-axis):** capability built (code) **~80–85%**;
truthful-in-prod / pilot-ready **~30–55%** by dimension. The earlier single
figures ("~25–35%" here, "~55–62%" in the roadmap) measured *different axes* and
read as a contradiction — prefer the two-axis view. The remaining distance is
dominated by ops execution and prod verification, not missing code. Evidence:
[`docs/CODEBASE_AND_PROD_EVIDENCE_2026-07-09.md`](docs/CODEBASE_AND_PROD_EVIDENCE_2026-07-09.md).

Evidence from `packages/config/src/features.ts`, `packages/api/src/router.ts`,
and the route inventory:

- 25 tRPC routers are exposed, including engagements and referrals.
- `/api/graphql` is implemented with GraphQL Yoga.
- Six federation providers are present and covered by contract tests: Janua,
  Janua Telemetry, Dhanam, Cotiza, Pravara, and Forj.
- Feature flags now total 14. Enabled by default: `bidirectionalSync`,
  `leadScoring`, `multiTenancy`, `forjEnabled`, `visitorTracking`,
  `funnelManagement`, `analytics`, and `referralManagement`.
- Tenant resolution accepts an explicit tenant ID, then `auth.tenantId`, then
  `DEFAULT_TENANT_ID`, which defaults to `madfam`. Host-derived tenant wiring
  for `crm.madfam.io` is planned in Phase 1 of the roadmap.

## Testing

Run unit tests across the monorepo:

```bash
pnpm test
```

Run Playwright end-to-end tests (requires the dev server and infrastructure to be running):

```bash
pnpm test:e2e
```

Run the operator-script regression tests (`node:test`, no database needed;
run `pnpm install` first, because the `postgres` resolution tests load the
driver from the repo root). CI runs them in the **Unit Tests** job:

```bash
pnpm test:pp5   # node --test scripts/__tests__/*.test.mjs
```

Identity coverage lives in
`apps/web/src/lib/auth/__tests__/janua-sign-in.test.ts` (full Auth.js sign-in
against a stub Janua issuer), `apps/web/src/lib/trpc/__tests__/`
(`crm-user-resolution`, `errors`), `packages/api/src/__tests__/crm-user-link.router.test.ts`,
`packages/services/src/__tests__/identity.test.ts` and `users.service.test.ts`,
and `scripts/__tests__/` (`audit-session-user-ids`, `link-janua-users`,
`resolve-postgres`).

Skipped E2E cases are deliberate: the redirect checks skip when
`AUTH_BYPASS=true`, the dashboard fixtures skip without it, and
`pipeline.test.ts` › "shows fallback when no default pipeline is configured"
always skips because the seeded E2E database always has a default pipeline.

## Environment Variables

Copy `.env.example` to `.env` and fill in the required values. The key groups are:

| Group                  | Variables                                            |
| ---------------------- | ---------------------------------------------------- |
| Database               | `DATABASE_URL`                                       |
| Redis                  | `REDIS_URL`                                          |
| Auth (Janua OIDC)      | `AUTH_SECRET`, `AUTH_JANUA_ISSUER`, `AUTH_JANUA_CLIENT_ID`, `AUTH_JANUA_CLIENT_SECRET`, `AUTH_BYPASS`, `AUTH_TRUST_HOST` |
| App / tenant           | `NEXT_PUBLIC_APP_URL`, `NEXTAUTH_URL`, `PORTAL_BASE_URL`, `NODE_ENV`, `DEFAULT_TENANT_ID` |
| Federation URLs        | `JANUA_API_URL`, `JANUA_TELEMETRY_API_URL`, `DHANAM_API_URL`, `COTIZA_API_URL`, `PRAVARA_BASE_URL`, `SELVA_API_URL`, `FORJ_API_URL` |
| Federation API Keys    | `PRAVARA_API_KEY`, `SELVA_API_KEY`, `FEDERATION_API_TOKEN` |
| Machine auth (Janua)   | `PHYND_CRM_MACHINE_TENANT_ID`, `PHYND_CRM_MACHINE_JANUA_ORG_ID`, `PHYND_CRM_MACHINE_AUDIENCE` — see [docs/MACHINE_AUTH.md](docs/MACHINE_AUTH.md) |
| System task owner      | `PHYND_CRM_DEFAULT_TASK_OWNER_ID` — CRM user (`users.id`, or `janua:<subject>` of a linked user) who owns system-created tasks on a contact without owner, and new inbound leads (Avala, Nauta, lead intake) with their first-contact task; unset = unassigned + warning |
| Creator-census hand-off | `PHYND_CRM_CENSUS_CONSUMER_ENABLED`, `PHYND_CRM_CENSUS_ORG_TENANTS`, `PHYND_CRM_CENSUS_REDIS_URL` — worker consumer of `madfam:census-events`, off by default, see [docs/CENSUS_HANDOFF.md](docs/CENSUS_HANDOFF.md) |
| Native MCP (read-only) | `PHYND_CRM_MCP_ENABLED`, `PHYND_CRM_MCP_READ_CLIENTS`, `PHYND_CRM_MCP_UNMASKED_CLIENTS` — off by default, see [docs/NATIVE_MCP.md](docs/NATIVE_MCP.md) |
| Production dispatch    | `PRAVARA_DISPATCH_URL`, `SELVA_DISPATCH_URL`, `PRAVARA_DISPATCH_SECRET`, `SELVA_DISPATCH_SECRET`, `PRODUCTION_DISPATCH_SCAN_LIMIT`, `PRODUCTION_DISPATCH_TIMEOUT_MS` |
| Webhook secrets        | `JANUA_WEBHOOK_SECRET`, `JANUA_TELEMETRY_WEBHOOK_SECRET`, `DHANAM_WEBHOOK_SECRET`, `COTIZA_WEBHOOK_SECRET`, `PRAVARA_WEBHOOK_SECRET`, `FORJ_WEBHOOK_SECRET`, `TEZCA_WEBHOOK_SECRET`, `FORTUNA_WEBHOOK_SECRET`, `CEQ_WEBHOOK_SECRET`, `COFORMA_WEBHOOK_SECRET`, `PHYND_CRM_EVENTS_SECRET`, `PHYND_CRM_LEAD_INTAKE_SECRET`, `PHYND_ENGAGEMENT_EVENTS_SECRET` |
| Payments / engagement  | `PHYNDCRM_OUTBOUND_SECRET`, `COTIZA_WEBHOOK_TIMEOUT`, `KARAFIEL_API_URL`, `KARAFIEL_API_KEY`, `KARAFIEL_WEBHOOK_SECRET` |
| Email / campaigns      | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_ALLOWLIST_DOMAINS`, `UNSUBSCRIBE_SECRET`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `INTERNAL_TEZCA_KEY`, `TEZCA_API_URL`, `TEZCA_PUBLIC_URL`, `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_REFRESH_TOKEN`, `REDDIT_USERNAME`, `REDDIT_PASSWORD`, `REDDIT_USER_AGENT`, `REDDIT_TARGET_SUBREDDITS` |
| Observability          | `LOG_LEVEL`, `SENTRY_DSN`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `WORKER_HEALTH_PORT` |

Core runtime variables are validated with Zod in `packages/config`; additional
worker, webhook, and campaign variables are read directly by their owning
modules and listed in `.env.example`.

## Fortuna AI Pipeline Integration

Phynd CRM is the campaign orchestration layer for the autonomous legal scouting pipeline:

```
fortuna-jobs  ──► madfam-crawler  ──► fortuna-nlp
                                           │ (confidence ≥ 0.85)
                                    POST /api/campaigns/trigger
                                           │
                                     RedditBotService
                                           ├── Tezca oracle query
                                           ├── LLM draft via OpenAI-compatible endpoint
                                           └── Campaign saved as status="draft"
                                           │
                                  /campaigns/drafts  (review UI)
                                           │
                               [Approve] → postRedditComment()
                                           │
                                  u/madfam-bot posts reply ✓
```

For Tulana-driven SKU launch campaigns, use
`docs/TULANA_SKU_CAMPAIGN_INPUTS_2026-05-29.md`. That contract keeps SKU
readiness in Tulana, orchestration in Selva, and campaign/contact state in
Phynd CRM.

### Key Files

| File | Purpose |
|---|---|
| `apps/web/src/app/api/campaigns/trigger/route.ts` | Inbound webhook — receives high-confidence signals from Fortuna |
| `packages/services/src/campaigns/reddit-bot.ts` | Orchestrates Tezca query + OpenAI draft + CRM staging |
| `packages/services/src/campaigns/reddit-poster.ts` | Reddit OAuth2 client — posts approved replies as `u/madfam-bot` |
| `apps/web/src/app/(dashboard)/campaigns/drafts/page.tsx` | Human-in-the-loop review UI |
| `apps/web/src/app/api/campaigns/drafts/action/route.ts` | Approve/Reject handler that triggers Reddit posting |

### Reddit Bot Setup

See the [walkthrough artifact](https://github.com/madfam-org/phynd-crm) for the one-time Reddit OAuth refresh token setup required to activate live posting.

## License

This project is licensed under the GNU Affero General Public License v3.0
(AGPL-3.0-only), per the MADFAM public-repo licensing policy (RFC 0024 P1.4).
See [LICENSE](./LICENSE) for the full text.

Copyright (c) 2026 Innovaciones MADFAM SAS de C.V.

Note: the marketing UI still contains legacy "MIT Licensed" copy that should be
updated to reflect the AGPL-3.0 core.


## Avala webhook receiver

PhyndCRM receives Avala visitor, lead, user, tenant, subscription, and payment lifecycle events at `POST /api/webhooks/avala`.

The receiver:

- verifies `x-madfam-signature` with `PHYND_CRM_EVENTS_SECRET`;
- rate-limits inbound requests;
- deduplicates by Avala `event_id` in `webhook_events`;
- maps `avala.lead.captured` into a contact, a lead, the earlier visits it may join (next point) and the `visitor_to_lead` conversion. The lead gets an owner (the contact's owner, else `PHYND_CRM_DEFAULT_TASK_OWNER_ID`, else none with a `DEFAULT_TASK_OWNER_UNAVAILABLE` warning; the owner gets an in-app notification), `leads.attribution` with the page, UTM parameters and `lead_type`, a note on the lead (author `service:avala`) with the prospect's message and context (page, Avala source, lead type, standard, intent, interests; a waitlist entry is marked as not a sales target), a «Primer contacto» task due the next business day, and one email to each `LEADS_NOTIFY_EMAIL` address (best effort). A yes to news by email is recorded as an email consent granted for Avala alone (`apps/web/src/lib/webhooks/avala-news-consent.ts`; it opens no other product's campaigns) only when `consent.commercialContact` is `true` and `consent.text` holds the words the person read; anything else records nothing and changes no earlier consent, suppression or unsubscribe. Leads stored before the receiver kept the message: `scripts/backfill-avala-lead-context.mjs` (owner-run, dry-run first);
- handles `avala.lead.deleted` (`payload.lead.id`, else `aggregate.id`): every CRM lead created from that Avala lead is soft-deleted with its Avala note and its pending first-contact task; the contact is soft-deleted too unless another live lead, an opportunity, quote, order, engagement or case, a linked Janua account or a customer stage keeps it; the yes to news that came with that lead ends (its record is blocked and kept only as proof), while a yes from another lead or source, a withdrawal, a suppression and an unsubscribe stay; the stored `avala.lead.captured` record keeps only its envelope and the Avala lead id. One transaction; a capture of a deleted lead is ignored and stored redacted;
- maps Avala search/page/conversion/user/tenant/billing events into CRM activity and conversion records;
- joins to the person only the Avala visits and searches of the 90 days before the form (`occurred_at` of the event). They move to a `visitor_sessions` row of that form, which does not keep the browser's id. Visits made after the form, older ones, and another product's stay on the browser's own row, which never carries a name; a new form joins its own 90 days. A form without `attribution.sessionId` (the person turned measurement off) joins nothing. The lead score reads only visits joined this way.

Avala producers must send the shared event envelope documented in Avala's `docs/architecture/PHYNDCRM_AVALA_INTEGRATION.md`.

## Lead-intake webhook

PhyndCRM receives new leads from Kalya bookings, from contact forms on the public site and from quote requests on the quoting platform (Cotiza) at `POST /api/webhooks/lead-intake`.

Request: `content-type: application/json` and `x-madfam-signature: t=<unix seconds>,v1=<hex>`, where `hex = HMAC-SHA256(PHYND_CRM_LEAD_INTAKE_SECRET, t + "." + rawBody)`: the same scheme as the Avala and nauta receivers, with a key used by this route only (there is no fallback to `PHYND_CRM_EVENTS_SECRET`). The key is used exactly as configured (no trimming). Bodies are limited to 64 KB.

```json
{
  "schema_version": "1",
  "event_id": "<uuid, stable per booking, per site lead or per quote>",
  "event_type": "kalya.booking.created | site.lead.captured | cotiza.quote.requested",
  "source": "kalya | madfam-site | cotiza",
  "occurred_at": "<ISO-8601>",
  "payload": {
    "lead": { "name": "", "email": "", "phone": "", "company": "", "message": "" },
    "context": { "page": "", "locale": "", "tenant": "", "plan_interest": "" },
    "attribution": { "utm_source": "", "utm_medium": "", "utm_campaign": "", "utm_content": "", "utm_term": "", "referrer": "" },
    "booking": { "id": "", "event_type_name": "", "starts_at": "<ISO-8601>", "timezone": "", "host_name": "" },
    "quote": { "id": "", "number": "", "total": "<decimal string, absent when unpriced>", "currency": "MXN", "item_count": 0 }
  }
}
```

Only `lead.name` and `lead.email` are expected on every lead; senders omit keys that have no value. `kalya.booking.created` comes from source `kalya`, `site.lead.captured` from source `madfam-site` and `cotiza.quote.requested` from source `cotiza`; any other pairing is a 400.

`quote` is read only on `cotiza.quote.requested`, where `quote.id` (a string of at most 100 characters) is required (422 otherwise). The other quote fields are dropped on their own when they do not fit: `number` at most 50 characters, `total` a plain decimal (`^\d+(\.\d+)?$`, at most 20 characters), `currency` three letters (stored upper-case), `item_count` an integer from 0 to 10000. A dropped field never loses the lead.

| Response | Meaning |
| --- | --- |
| `200 { "received": true }` | Stored. Also returned for a lead event without an email and for an event type the receiver does not know yet (both are recorded, nothing is created) |
| `200 { "received": true, "deduplicated": true }` | The `event_id` was already processed for that source; nothing is created or sent again. Safe to retry with the same `event_id` and a fresh signature |
| `400` | Not JSON, missing `event_id`/`event_type`, unknown `source`, or a source that does not match the event type |
| `401` | Missing, stale or wrong signature |
| `413` | Body larger than 64 KB (checked before the signature) |
| `422` | `schema_version` is not `"1"`, `lead.email` is not an address of at most 255 characters, or a `cotiza.quote.requested` has no usable `quote.id` |
| `429` | Rate limit (retry after 60 s) |
| `500` | Storing failed; nothing was kept, so a retry processes the event once |
| `503` | `PHYND_CRM_LEAD_INTAKE_SECRET` is not configured |

For a lead event the receiver:

- stores everything below and the `webhook_events` record (provider = the source, except `cotiza-lead-intake` for quote requests, so other routes' `cotiza` rows never count as a replay) in one transaction, serialized per `event_id` and per email address, so a retried or concurrent delivery creates nothing twice;
- reuses the contact with that email regardless of letter case, or creates it (in lower case); an existing contact is never modified. `name` and `company` are cut to 255 characters; a `phone` longer than 50 characters is not put on the contact but is quoted (up to 200 characters) in the note;
- creates a lead in the default pipeline's first stage with `source` set to the envelope source and the attribution in `leads.attribution` (UTM parameters, `referrer`, `landing_page` from `context.page`, `tenant` from `context.tenant`, the booking for a Kalya event, and `quote_id`/`quote_number`/`quote_total`/`quote_currency` for a quote request; known keys only, length-capped). Leads have no amount column, so the quote total is kept in the attribution only;
- writes a note on the contact with the prospect's message and where it came from (including the tenant, when sent, and for a quote request its number or id, total with currency or «sin precio aún», and item count);
- gives the lead an owner: the contact's owner, else `PHYND_CRM_DEFAULT_TASK_OWNER_ID` when it names a CRM user, else none with one `DEFAULT_TASK_OWNER_UNAVAILABLE` warning; an owner gets an in-app assignment notification;
- opens a «Primer contacto» task on the lead, due the next business day, with the lead's owner (unassigned when the lead has none; `activities.update` with `ownerId` assigns it);
- after the transaction commits, emails each address in `LEADS_NOTIFY_EMAIL` (comma-separated, one email per address; falls back to `NAUTA_LEADS_NOTIFY_EMAIL`). A notification problem never fails the request.

## Creator-census hand-off

An agency hands a curated pick from the creator census to its CRM; the census publishes `census.pick.handed_off` on the ecosystem bus (`madfam:census-events`) and the worker turns it into a contact, a lead with source `creator-census`, the agency's note and a follow-up task, in the CRM tenant the allowlist `PHYND_CRM_CENSUS_ORG_TENANTS` maps the agency's Janua organization to. An organization that is not listed is skipped and written nowhere; the default tenant is never a target. `census.optout.completed` removes the channel's identifiers from every tenant. Off unless `PHYND_CRM_CENSUS_CONSUMER_ENABLED=true`; the census does not publish the event yet. Contract, tenancy and opt-out rules: [docs/CENSUS_HANDOFF.md](docs/CENSUS_HANDOFF.md).

## Production domain truth

The only valid production domains for PhyndCRM are `https://phynd.app` for the product surface and `https://crm.madfam.io` for the MADFAM tenant slice. Any local, demo, staging, or preview URL in this repository is non-production and must not be used in campaign traffic.

Public repo sanitization and campaign-readiness requirements are tracked in `docs/PUBLIC_DOMAIN_AND_REPO_SANITIZATION_2026-06-01.md`.

## Related repositories / contracts

| Contract | Defined in | Phynd side |
| --- | --- | --- |
| Janua OIDC sign-in and token validation (issuer, JWKS, `kid`, audience) | [janua `docs/guides/ECOSYSTEM_INTEGRATION.md`](https://github.com/madfam-org/janua/blob/main/docs/guides/ECOSYSTEM_INTEGRATION.md) | `apps/web/src/lib/auth/config.ts`; [`docs/IDENTITY.md`](docs/IDENTITY.md) |
| Janua `sub` as the stable user id, linked to CRM users | this repo | [`docs/IDENTITY.md`](docs/IDENTITY.md) |
| Selva service-token read tools | this repo | [`docs/SELVA_CRM_AGENT_TOOLS.md`](docs/SELVA_CRM_AGENT_TOOLS.md) |
| Marketing consent API | this repo | [`docs/CONSENT_API.md`](docs/CONSENT_API.md) |
| Avala lifecycle events → `POST /api/webhooks/avala` | Avala's `docs/architecture/PHYNDCRM_AVALA_INTEGRATION.md` (shared event envelope) | [§ Avala webhook receiver](#avala-webhook-receiver) |
| Kalya bookings, site leads and Cotiza quote requests → `POST /api/webhooks/lead-intake` | this repo | [§ Lead-intake webhook](#lead-intake-webhook) |
| dev → staging → prod promotion | [internal-devops RFC 0001](https://github.com/madfam-org/internal-devops/blob/main/rfcs/0001-dev-staging-prod-pipeline.md) | [`AGENTS.md`](AGENTS.md) § Deployment Pipeline |

## Capability inventory

[Capability inventory](docs/capability-inventory.json) lists source-reviewed user tasks, entry points and supporting implementation. Coverage is partial.
