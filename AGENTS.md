# Phynd Crm Agent Operating Guide

> [!IMPORTANT]
> MADFAM-ENCLII-FIRST-LEGACY-RAW v1: This document contains legacy raw infrastructure command examples.
> Routine production operations must use Enclii web, API, or CLI. Treat raw
> `kubectl`, `helm`, SSH, provider CLI/API, `docker exec`, and direct container
> access as platform bootstrap or documented break-glass only, and record any
> missing Enclii adapter gap.


<!-- MADFAM-AGENTS-CANONICAL v1 -->

This is the canonical instruction file for Claude, Codex, and any other LLM
agent working in this repository. `CLAUDE.md` is kept only as a compatibility
redirect and should not become the source of truth again.

## Required operating doctrine

- Read this file before making repo changes.
- Prefer existing repo conventions, scripts, and docs over introducing new
  patterns.
- Preserve user work and never revert unrelated changes.
- Treat production operations as Enclii-first: use Enclii web, API, or CLI for
  provisioning, deployment, observability, domains, secrets, provider
  operations, scaling, rollback, and remediation.
- Use direct `kubectl`, `helm`, SSH, provider CLIs/APIs, `docker exec`, or
  direct container access only for platform bootstrap or documented break-glass
  emergencies when Enclii is unavailable or lacks an implemented adapter.
- Record any missing Enclii adapter gap instead of normalizing raw production
  access in docs or runbooks.

## Repo entrypoints

- `README.md`
- `ECOSYSTEM.md`
- `docs/ROADMAP.md` — canonical phase map, gap scorecard and "Pending work", the single prioritized backlog
- `docs/MADFAM_TRUTH_LAYER_REMEDIATION.md` — executable workstreams WS0–WS9
- `docs/LEAD_INTAKE_GAPS_AND_ENRICHMENT_2026-11-16.md` — lead-intake gaps G1–G6 and enrichment plan; its status block says what is live, off and not run (2026-12-20)
- `docs/runbooks/` — operator runbooks (`PILOT_GO_LIVE.md`, `apply-migrations.md`, `payment-evidence-storage.md`; the client-engagement operator runbook is kept in the private operations repo)
- `infra/`
- `.github/workflows/`

## LLM context files

- `llms.txt` is the compact context index.
- `llms-full.txt` is the durable full-context map and operating contract.
- `AGENTS.md` is canonical for agent instructions.
- `CLAUDE.md` redirects here for Claude compatibility.

## Maintenance

Regenerate or repair these files with
`internal-devops/scripts/sync-agent-docs.py` from the labspace ecosystem.

## Commercial pipeline state (2026-11-26; Prospecting updated 2026-12-20)

What is true for this repository at each stage of the business pipeline, read on `main` on
2026-11-26 (Prospecting: 2026-12-20). The cross-repo source is the business pipeline audit of that date in the private
operations repo:
[`internal-devops` `audits/2026-11-26-business-pipeline/README.md`](https://github.com/madfam-org/internal-devops/blob/main/audits/2026-11-26-business-pipeline/README.md)
(private).

- **Prospecting.** Every route that creates a lead gives it an owner (System task owner rule)
  and a first task: Avala, Nauta, lead intake (Kalya, site forms, Cotiza), Tezca, ceq, Fortuna
  (a review task: no consent to write), referral apply and the creator census. Avala, Nauta and
  lead intake also email staff (README § [Lead-intake webhook](README.md#lead-intake-webhook));
  Avala keeps the message, the context and a yes to news by email (README §
  [Avala webhook receiver](README.md#avala-webhook-receiver)), and its deletions propagate.
  `/leads/waiting` lists open leads by how long they have waited for a person.
  Only an admin or a manager gives a lead an owner or changes it; a `sales_rep` asks for a
  transfer and an admin or a manager approves or declines it on `/leads/waiting` (Lead owner
  rule, below; on `main` since 2026-12-20, in production after the next promotion). The project
  lead's account keeps `manager` (owner's decision, 2026-12-20), so the rule does not apply to it.
  The acknowledgement email is on in production since 2026-12-20 (`PHYND_CRM_LEAD_ACK_ENABLED`,
  text approved by the owner). Tiers by rule are built and off. The test-lead sweep and the lead
  backfill ran in production on 2026-12-20; owners and first tasks for old leads did not. The
  2026-11-16 review found no points-based scoring rules in production. What is open:
  [lead-intake plan](docs/LEAD_INTAKE_GAPS_AND_ENRICHMENT_2026-11-16.md), a P1 row in
  [`docs/ROADMAP.md`](docs/ROADMAP.md) § Pending work.
- **Consent.** The consent API answers 503 while its secret is unset
  ([`docs/CONSENT_API.md`](docs/CONSENT_API.md)). The production web Deployment loads it since December
  2026. Its first callers are the opt-out page of madfam.io and Selva.
- **Creator-census hand-off.** Built and off on both sides; the event is registered
  ([`docs/CENSUS_HANDOFF.md`](docs/CENSUS_HANDOFF.md)).
- **Customer success.** A Dhanam money-received event marks the contact a customer and a failed
  payment opens a task (Customer stage and health, System task owner, below). Cases are entered
  by staff only; there is no help-desk intake (Cases, below).
- **Virality and expansion.** The referral REST routes accept only the legacy federation token
  and answer 503 without it ([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), `FEDERATION_API_TOKEN`).
  Upsell offers from ops events are stored as `pending` and never sent: the dispatch worker is
  not built (`packages/services/src/ops-events/ops-events.service.ts`).

---

## Legacy CLAUDE.md guidance imported on 2026-05-13

<!-- BEGIN LEGACY_CLAUDE_IMPORT -->

# Phynd CRM - Project Instructions

## Overview
Phynd is a phygital CRM — "Synthetic Single Pane of Glass" that federates data from 6 MADFAM ecosystem platforms (Janua, Janua Telemetry, Dhanam, Cotiza, PravaraMES, Forj) without duplicating it. All 6 providers are active.

## Tech Stack
- **Monorepo**: Turborepo + pnpm workspaces
- **Frontend**: Next.js 15 (App Router, next ^15.5.27) + React 19 + Tailwind CSS 4 + shadcn/ui + recharts
- **API**: tRPC v11 (MVP) — service layer is transport-agnostic for future GraphQL
- **ORM**: Drizzle ORM + PostgreSQL 16
- **Cache/Queue**: Redis (ioredis) + BullMQ
- **Auth**: Auth.js v5 with Janua as OIDC provider. The session user id (`session.user.id` → `ctx.auth.userId`) is the Janua OIDC `sub`; see `docs/IDENTITY.md`
- **Staff access**: signing in to Janua is not enough. `resolveAuthContext` (`apps/web/src/lib/trpc/request-context.ts`) returns an auth context only for a Janua account linked to a CRM user (`users.external_janua_id`); an unlinked account gets an empty context and the dashboard shows the no-access page. **Staff roles come from the CRM user**: `auth.roles` is exactly `[users.role]` of the linked user (`STAFF_ROLES` in `packages/types/src/auth.ts`: `admin`, `manager`, `sales_rep`, `viewer`; anything else grants nothing), resolved with the id by `crmUserResolver` (30 s cache, invalidated by `users.update/linkJanua/unlinkJanua/create/delete`); Janua token roles are never used for staff authorization, so `requireRole`, `mask.ts` and every `auth.roles` reader follow the Users screen. Admin-only: `users.*` (except `me` and `directory`) and `consent.suppressionRemove`. A lead's owner is set or changed by a staff session only as `admin` or `manager` (Lead owner rule, below); `manager` is the highest operator role. Service/machine/MCP/webhook/worker principals keep their fixed roles. Grant access: an admin uses the Users screen, or list the account in `PHYND_BOOTSTRAP_STAFF` (`<role>:sub:<subject>` only; email entries are rejected because Janua marks SSO/SCIM/social emails verified; legacy `PHYND_BOOTSTRAP_ADMIN_SUBS` = admin subjects) and have it sign in once: it creates the CRM user with that role, linked to the subject (`apps/web/src/lib/auth/staff-bootstrap.ts`, `UsersService.bootstrapStaff`; a refusal is logged once and remembered 30 s). Remove the entry after the first sign-in: while listed, unlink/delete does not revoke access (the next request provisions it again). `UsersService` refuses to demote, unlink or delete the last linked admin. Production reads it, and `PHYND_CRM_DEFAULT_TASK_OWNER_ID`, from optional dedicated ExternalSecrets (`infra/k8s/production/phynd-crm-staff-access.yaml`); never put account emails or subjects in this public repo. `PHYND_ALLOW_UNLINKED_SIGNIN=true` is break-glass only: the unlinked session sees pages but has no roles. Runbook: `docs/DEPLOYMENT.md` § Staff access
- **Theming**: next-themes (dark mode via `.dark` class)
- **Tooling**: Biome (lint/format), Vitest + Playwright (test), husky (pre-commit hooks)

## Project Structure
```
apps/web          — Next.js frontend + API routes
apps/worker       — BullMQ background processors
packages/api      — tRPC routers
packages/config   — Zod env validation, feature flags
packages/db       — Drizzle schema + migrations
packages/federation — Data virtualization layer (providers, cache, retry, circuit breaker)
packages/services — Transport-agnostic business logic
packages/logging  — Structured logging (pino)
packages/types    — Shared TypeScript types
packages/ui       — Shared UI primitives
tooling/          — Shared tsconfig, biome config
.husky/           — Pre-commit hooks (file size enforcement)
.github/workflows — CI/CD (ci.yml, e2e.yml, deploy-web.yml, deploy-worker.yml)
docker/           — Dockerfile.web, Dockerfile.worker, docker-compose.yml, docker-compose.prod.yml
infra/k8s/        — Kubernetes production manifests (Kustomize)
```

## Commands
```bash
pnpm dev              # Start all apps in dev mode
pnpm build            # Build all packages
pnpm typecheck        # TypeScript checks across monorepo
pnpm lint             # Biome lint
pnpm test             # Vitest unit tests
pnpm test:e2e         # Playwright E2E tests
pnpm db:generate      # Generate Drizzle migrations
pnpm db:migrate       # Run migrations
pnpm db:seed          # Seed database
pnpm verify:pilot-go-live   # Pre-flight bundle (migrations, PP5, Selva probe)
pnpm pp5:pilot-ops          # Operator checklist (automated + manual Enclii steps)
pnpm verify:post-deploy     # Live health smoke (set CRM_BASE_URL)
pnpm db:migrate:tier        # Apply tier migrations (DATABASE_URL required; drizzle-kit, workstation only)
node scripts/db-migrate.mjs # Deployed-DB migration status (read-only); --apply applies pending (docs/runbooks/apply-migrations.md)
pnpm verify:janua-oidc     # Janua OIDC redirect URI checklist (Phase 0)
pnpm verify:selva-agent     # Selva service-token integration smoke test
pnpm test:pp5               # node --test scripts/__tests__/*.test.mjs (CI: Unit Tests job; needs pnpm install)
```

Identity operator scripts (owner-run, counts and short ids only; dry-run first):

```bash
DATABASE_URL=... node scripts/audit-session-user-ids.mjs [--json]          # read-only, never writes
DATABASE_URL=... node scripts/link-janua-users.mjs                         # dry-run: list unlinked users
DATABASE_URL=... node scripts/link-janua-users.mjs --links links.json      # dry-run: validate a mapping
DATABASE_URL=... node scripts/link-janua-users.mjs --links links.json --apply  # all-or-nothing write
```

Client import (owner-run, dry-run default, `--apply` all-or-nothing, idempotent through `external_references` provider `madfam-ops`; items and payments by their own `external_key`, engagement contacts by engagement + contact): `scripts/import-engagements.mjs --owner-email <email> < manifest.json`. A field the manifest omits is never written to an existing row (adopted or not): defaults apply on create only. Manifest schema + synthetic example in `scripts/engagement-import/`; real client manifests never enter this public repo. See README § Operator scripts.

`--database-env DATABASE_URL_<TENANT>` targets a per-tenant DB. In-cluster runs pipe the
script into `deploy/phynd-crm-worker` (`node --input-type=module - … < scripts/<name>.mjs`)
under the break-glass rules above; see README § Operator scripts and `docs/IDENTITY.md`.

## Key Patterns
- **Federation**: `Promise.allSettled()` across 6 providers — partial failures don't block. Each provider has a dedicated contract test at `packages/federation/src/providers/<name>/__tests__/contract.test.ts` that asserts the raw response shape against a JSON Schema AND the `.map()` transformation. 115 tests total in the federation package (35 added 2026-04-17 to close ECOSYSTEM_AUDIT §6.6). Shared validator at `packages/federation/src/__tests__/contract-helpers.ts` (no ajv dep).
- **Cache**: Redis with tenant-namespaced keys (`phynd:{tenantId}:fed:{provider}:{id}`)
- **Circuit Breaker**: CLOSED → OPEN (5 failures/60s) → HALF_OPEN (30s) → CLOSED (3 successes); shared CB instances between FederationClient and HealthChecker
- **Timeout**: Config-driven via `ProviderConfig.timeout` → `AbortSignal.timeout()` passed to provider `fetch()`; providers accept optional `signal` parameter
- **tenantId**: Resolved from an explicit service-context argument, then `auth.tenantId`, then `DEFAULT_TENANT_ID` (default `'madfam'`)
- **No .js extensions**: Relative imports use extensionless paths for bundler compatibility
- **Pagination**: Cursor-based — services accept `PaginationInput { cursor?, limit? }` and return `PaginatedResult<T> { items, nextCursor, hasMore }`
- **Soft deletes**: contacts, leads, opportunities use `deletedAt` column; `list()`/`getById()` filter `isNull(deletedAt)`; `delete()` sets `deletedAt` instead of hard delete
- **Transactions**: Multi-table mutations (lead create + conversion, opportunity create/won + conversion, offer auto-redemption) are wrapped in `db.transaction()`
- **Auto-conversion tracking**: Lead/opportunity creation and status changes auto-record conversion events; conversions auto-redeem linked campaign offers
- **Lead scoring**: Configurable rules engine evaluating conditions against lead + visitor session + page view data; auto-recomputes on lead create, status change, and visitor identify; breakdown keyed by rule ID (not name). It reads only visits joined under the limit below (`visitor_sessions.attached_at` set)
- **Visits joined to a person** (`VisitorTrackingService.attachVisits`, `packages/services/src/visitor-tracking/`): the ONLY way to tie visits to a contact. It moves to a row of their own the page views of the 90 days before the form (`VISIT_JOIN_DAYS`), of the form's product only; an unknown product joins none, and the same `reference` joins once. The browser's own row (`contact_id` null, one per product and browser id) never gets a name; the joined row does not keep the browser's id. Later visits (`recordVisit`) join too for 90 days after each form or sign-in, only on the products in `PHYND_CRM_LATER_VISITS_PRODUCTS` (empty by default; the owner lists a product once its privacy notice says so). A visit counts by when it was made, not when it arrives: a page opened before the form joins even if it is reported after it, on any product. For that the joined row holds a hash of the browser (`follows_browser`) until a day after `follow_until`. Never the visits of a program, nor of a person who refused (`contacts.visit_join_refused_at`). `VisitErasureService` deletes on a refusal; `VisitTermsService` holds the terms (`VISIT_TERMS`). Rules, events and fields: `docs/AVALA_VISIT_EVENTS.md`. Never write `contact_id` on a browser's row. `page_view_count` is the number of visits a row holds: `recordVisit` and `recordPageViews` store them and count, so never insert into `visitor_page_views` directly nor take the number from a sender. Rows tied before the limit (`contact_id` set, `attached_at` null) stay as they were: they collect nothing new, and the score does not read them. `scripts/count-visits-joined-over-limit.sql` counts them; `scripts/untie-visits-over-limit.mjs` (dry-run default) moves their visits outside the limit to the browser's row and replaces the browser's id. Each production run is the owner's decision. Tests: `visit-limit-postgres.integration.test.ts`, `later-visits-postgres.integration.test.ts` (E2E workflow)
- **A person's visits on screen** (`PersonVisitsService`, `visitorTracking.ofPerson`, `PersonVisitsCard` in `apps/web/src/components/visitors/`): the lead's page and the person's (`/clients/[id]`) show each visit's device, country, language, origin and campaign, and the newest 100 pages with their time. It never returns the browser's id or `follows_browser`. An address is printed, never linked: a product sent it. A person who refused shows that instead
- **Organizations** (migration `0029`, `packages/services/src/organizations/`, `organizations.list` / `getById`): a company is not a record anyone creates, it is every live contact with the same `contacts.company_key`. Postgres generates that column from `contacts.company` with the SQL function `normalized_company_key`: accents, capitals, punctuation and a legal form at the end (S.A. de C.V., A.C., Inc…) do not count, and an answer that names no company («n/a», «independiente») has none. Every writer keeps setting only `company`; correcting it moves the person. Never group by email domain, never write `company_key`; a change of the rule needs a migration that drops and adds the column. Days are Mexico City days; time adds only the pages that measured it; test traffic and deleted people are out
- **Lead tiers** (`packages/services/src/lead-scoring/tier-rules.ts`): three rules as data, no points, **off unless `PHYND_CRM_LEAD_TIERS_ENABLED=true`** (proposed, awaiting a ruling). A = sales request from a company domain; B = access request naming DC-3 or compliance; a waitlist entry never gets a tier. Computed on read from the source, the contact's email domain and the capture conversion's intent and interests; nothing is stored. Independent of the points engine
- **Scoring conditions**: source, status, session_count, page_view_count, has_contact, page_url (contains/eq), 3d_asset_views (forj:// URL scheme)
- **Fabrication activities**: PravaraMES webhook auto-creates CRM activities on fabrication status changes
- **Routing**: `/` is the public marketing landing page (static); dashboard lives at `/overview` behind auth; middleware allows `/` unauthenticated, and `/demo` only while demo mode is on
- **Lead acknowledgement** (`apps/web/src/lib/webhooks/lead-acknowledgement.ts`, template `packages/services/src/email/templates/lead-acknowledgement.ts`): «Recibimos su solicitud» to a person who sent an Avala form with intent `sales-request` or `request-access`, or the Nauta form. **Off unless `PHYND_CRM_LEAD_ACK_ENABLED=true`.** Never to a waitlist entry, a test lead or a suppressed address (fails closed); one per contact and Mexico City day, claimed in `campaign_email_events` before sending; from `MADFAM <hola@madfam.io>` (ruling R101). Nothing the person typed is echoed. Kalya, the site forms, Cotiza, Tezca, ceq and Fortuna never send it (the file says why)
- **Demo mode**: **off unless `PHYND_DEMO_ENABLED=true`** (`isDemoEnabled()` in `apps/web/src/lib/demo.ts`); while off, `/demo` redirects to `/` without setting a cookie or seeding, and a demo cookie is ignored. Do not turn it on in production until demo data has its own database. While on: cookie-based (`phynd-demo={sessionId}`, the id must be a lowercase UUID, httpOnly, 4h expiry). `/demo` route generates session, seeds per-session data (`demo-{sessionId}` ids), redirects to `/overview`. Demo users get the admin role. `/demo/exit` clears cookie. Dashboard layout shows DemoBanner + DEMO badge in sidebar. Cleanup via BullMQ job (every 1h, removes data > 4h old)
- **Demo seed**: `seedDemoTenant(sessionId)` in `apps/web/src/lib/demo-seed.ts` — transaction orchestrator importing data builders from `demo-seed/data-builders.ts`; creates user, pipeline, 6 stages, 5 contacts, 3 leads, 3 opps, 2 quotes, 2 orders, 2 offers, 2 campaigns, 4 conversions, 3 visitor sessions, 4 page views, 5 scoring rules, 3 external references, 4 stage transitions, 4 activities, 2 notes, 3 tags, 1 notification (~63 rows). Leads/opps/quotes/orders backdated across 25 days for analytics trends. All IDs prefixed with `demo-{sessionId}`. Wrapped in transaction
- **Demo auth injection**: Both `getServerCaller()` and tRPC route handler check for a valid demo cookie (demo mode on, UUID value); if present and no real session, use `createDemoAuth(sessionId)` as auth context
- **Feature flags**: `getFeatureFlags()` returns frozen copy; `setFeatureFlags()` throws in production. Production may opt into gated features via env only: `FEATURE_TREASURY_HUNTER`, `FEATURE_OBSERVABILITY`, `FEATURE_PII_MASKING`, `FEATURE_AI_KANBAN` (see `packages/config/src/features.ts`)
- **Auth safety**: `AUTH_BYPASS=true` blocked in production via Zod superRefine
- **User identity**: `session.user.id` is the Janua `sub`, set in the Auth.js `jwt` callback at sign-in (`apps/web/src/lib/auth/config.ts`), never Auth.js's default `token.sub` — with JWT sessions and no adapter that is a fresh `crypto.randomUUID()` per sign-in. Sessions without `token.januaSub` (minted before 2026-09-30) are dropped so the user signs in again. CRM `users.id` is a separate CRM-generated id linked by `users.external_janua_id`; FK owner columns reference `users.id`. `resolveAuthContext()` resolves the linked CRM user once per request (30 s cache, `crmUserResolver`) into `AuthContext.januaSub` / `crmUserId`. FK writes and per-user reads use `requireCrmUserId(auth)` (unlinked Janua user → `CrmUserNotLinkedError` → tRPC `PRECONDITION_FAILED`, `data.appCode = 'CRM_USER_NOT_LINKED'`, Spanish UI message); free-text actor columns use `actorIdOf(auth)` (CRM user id, else Janua sub). Sign-in never creates CRM users; admins link with `users.linkJanua` / `unlinkJanua` (Settings → Users). Backfill helper (dry-run default): `scripts/link-janua-users.mjs`. Read-only damage audit: `scripts/audit-session-user-ids.mjs`. Full model: `docs/IDENTITY.md`
- **Federation token auth**: Service-to-service tRPC and GraphQL calls via `FEDERATION_API_TOKEN` env var. If request `Authorization: Bearer <token>` matches, creates `SERVICE_AUTH` context (`userId: 'service:selva'` via `FEDERATION_SERVICE_USER_ID`, `roles: ['service']`, scopes: `SERVICE_AUTH_SCOPES` — `leads:read`, `activities:read`, `contacts:read`, `opportunities:read`, `unifiedProfile:read`, `engagements:read`, `search:read`, `analytics:read`, `federationHealth:read`, `aiKanban:write`, `campaignAuthorizations:read`, `campaignAuthorizations:write`) bypassing Auth.js session check. Shared resolver `createAppContextFromRequest()` in `apps/web/src/lib/trpc/request-context.ts`. Structured audit log on each service-auth request (`web:trpc:service-auth`, field `surface`: `trpc` | `graphql`). `enforceServiceScopes` middleware rejects out-of-scope tRPC procedures. Rate limiting still applies. Empty/unset token disables the path
- **Janua machine tokens** (`docs/MACHINE_AUTH.md`, `apps/web/src/lib/trpc/machine-auth.ts`): the target for every NEW machine caller; the static bearer above is legacy (Selva only, never handed to another caller). RS256 against `<AUTH_JANUA_ISSUER>/.well-known/jwks.json`; requires `aud` ⊇ `PHYND_CRM_MACHINE_AUDIENCE` (default `phynd-crm`), `token_use=client_credentials`, `actor_type=service_account`, `sub=service-account:<client_id>`, lifetime ≤ 1 h, `org_id` = `PHYND_CRM_MACHINE_JANUA_ORG_ID`. Scopes come only from the fixed `MACHINE_SCOPE_GRANTS` table (`phynd-crm-engagements:read` → `engagements:read`, `contacts:read`); unknown scopes grant nothing, never `SERVICE_AUTH_SCOPES`. Principal `service:<client_id>`; tenant `PHYND_CRM_MACHINE_TENANT_ID`, never the Host. tRPC only (refused on GraphQL). Order in `createAppContextFromRequest()`: exact static match → JWT-shaped bearer → session; a refused JWT never falls back. **Off** while `PHYND_CRM_MACHINE_TENANT_ID` or `PHYND_CRM_MACHINE_JANUA_ORG_ID` is unset (JWT bearers then take the old session path). Logs `machine_auth` / `machine_auth_rejected` (client id + scopes, never the token). Tests: `apps/web/src/__tests__/machine-token-auth.test.ts`, `apps/web/src/lib/trpc/__tests__/machine-auth.test.ts`. A new Janua scope is reserved in Janua before it is mapped here
- **Native MCP** (`docs/NATIVE_MCP.md`, `apps/web/src/app/mcp/route.ts`, `apps/web/src/lib/mcp/`): `POST /mcp`, stateless JSON-RPC (`initialize`, `ping`, `tools/list`, `tools/call`), READ-ONLY, **off** unless `PHYND_CRM_MCP_ENABLED` is exactly `true` and the machine binding is complete (404 otherwise, before any token is read). Use `PHYND_CRM_MCP_TENANT_ID` and `PHYND_CRM_MCP_JANUA_ORG_ID` as a pair for new MCP deployments. That pair is separate from tRPC configuration. `madfam` uses `DATABASE_URL`; another tenant requires its own `DATABASE_URL_<TENANT>`. Existing deployments use the shared `PHYND_CRM_MACHINE_*` binding when both dedicated variables are absent. A partial dedicated pair leaves MCP off. Caller: Janua machine token (shared `verifyMachineIdentity`) with exact scope `phynd-crm-pipeline:read`, signed `org_id` matching the configured MCP organization and client listed in `PHYND_CRM_MCP_READ_CLIENTS` (`client-id@org-id`; malformed = no readers). The MCP scope and tRPC scope table grant access to their own surfaces. The deployment binding chooses the tenant. Tools (`tools.ts`) call the service layer only (`contacts_search`, `contacts_get`, `leads_list`, `tasks_list_open`, `deals_list`, `pipelines_list`), page cap 50, outputs projected field by field (`records.ts`: no consent state, no external ids). `tasks_list_open` = type `task` + status `pending`, parents not soft-deleted (`excludeDeletedParents`). Personal fields MASKED for every MCP client by default (not the `piiMasking` flag); exception per client in `PHYND_CRM_MCP_UNMASKED_CLIENTS` (must also be a reader; malformed = nobody). Per-client and per-address Redis rate limits in their own key namespaces (`mcp-client`, `mcp-address`; address = `CF-Connecting-IP` or last `X-Forwarded-For`, IP-validated), fail closed as 503; Janua keys unreachable = 503, never 401. One `web:mcp` `mcp_call` log record per request (argument summary without free text), and one `mcp_call_audit` row per admitted `tools/call` (migration `0019`; written before the answer leaves: an insert failure answers the tool error `audit_unavailable` and returns nothing; the product owner records a retention period before activation, see `docs/NATIVE_MCP.md`). `coverage.ts` maps every tRPC procedure to a tool or an exemption; `__tests__/coverage.guard.test.ts` fails on a new procedure without an entry: add the entry in the same change. Tests: `apps/web/src/__tests__/native-mcp-{gates,tools}.test.ts`
- **Convergence read API** (`GET /api/v1/convergence/{leads,opportunities}`): owner dashboard (converge-dash) ingestion; bearer `CONVERGENCE_API_TOKEN` (dedicated, constant-time, unset → 401 fail closed; optional `secretKeyRef` from ExternalSecret `phynd-crm-convergence-secrets`); tenants from `CONVERGENCE_TENANT_IDS` (default `madfam`), never the host; `[period_start, period_end)` rules, MXN values and field mapping in `docs/CONVERGENCE_API.md`. Pure rules in `packages/services/src/convergence/convergence-mapping.ts`
- **Error handling**: Structured errors (`ServiceError`, `NotFoundError`, `ValidationError`, `FederationError`, `ConflictError`) in `packages/services/src/errors.ts`
- **Tezca webhook events**: `interest.created` (feature interest → contact + lead + drip), `newsletter.subscribed` (newsletter signup → contact + lead + drip). Both enqueue `email-drip` BullMQ job on lead creation
- **Janua webhook linking**: `user.created` links `externalJanuaId` to an existing contact by email (from newsletter/interest) and never creates one: people who learn through an organisation stay out of the CRM (owner ruling AVC-2, 2026-12-30) and the event cannot tell them apart. Test: `apps/web/src/app/api/webhooks/janua/__tests__/route.test.ts`
- **Webhook security**: Rate limiting (Redis sliding window, 100 req/min/IP) + HMAC-SHA256 + timestamp validation via shared handler (`apps/web/src/lib/webhooks/handler.ts`); all 6 tenant-side webhook routes use the shared handler
- **RouteCraft webhook** (`apps/web/src/app/api/webhooks/routecraft/route.ts`): ecosystem payment attribution endpoint — counterpart to `@routecraft/payments::emitPaymentSucceeded`. Uses `validateMadfamSignature()` from `@phynd/federation` (Stripe-style `t=<ts>,v1=<hex>` header, 5-min replay window, timing-safe compare). Idempotent via `webhook_events.payload->>'event_id'` lookup. Tenant via `resolveTenantIdForWebhook()`. Inserts a `conversions` row (`type='ecosystem_payment_succeeded'`) with attribution in metadata; links `contactId` via `externalJanuaId` = `attribution.source_agent_id` and `campaignId` via `campaigns.utm_campaign` = `attribution.campaign_id` when resolvable. Secret: `PHYND_CRM_EVENTS_SECRET` (when unset → 503)
- **Lead-intake webhook** (`POST /api/webhooks/lead-intake`, `apps/web/src/app/api/webhooks/lead-intake/route.ts` + `apps/web/src/lib/webhooks/lead-intake.ts`): Kalya bookings (`kalya.booking.created`, source `kalya`), public-site contact forms (`site.lead.captured`, source `madfam-site`) and quoting-platform quote requests (`cotiza.quote.requested`, source `cotiza`, `payload.quote` with a required `id`; `webhook_events.provider` `cotiza-lead-intake`). `validateMadfamSignature()` with its own key `PHYND_CRM_LEAD_INTAKE_SECRET` (production: optional `secretKeyRef` from dedicated ExternalSecret `phynd-crm-lead-intake`; no fallback to `PHYND_CRM_EVENTS_SECRET`; unset → 503, bad signature → 401), rate limit, body ≤ 64 KB (413), `schema_version` `'1'` (422); unknown source or a mismatched source/event pair → 400; an invalid or over-255 `lead.email` → 422; unknown event type from a known source → acknowledged and recorded. Exactly once per `event_id` and source: one `db.transaction` takes `pg_advisory_xact_lock` on the event id, re-checks `webhook_events` (source as `provider`), then locks the email and writes contact/lead/note/task and the `webhook_events` row; services join it through `withTransaction(ctx, tx)` (`packages/services/src/context.ts`). A lead event reuses the contact by email, case-insensitively (never overwritten), or creates it, creates a lead in the default pipeline's first stage with `source` and `attribution`, writes a contact note (message + origin lines), opens one `task` activity on the lead due the next business day (09:00 Mexico City; in a savepoint, best effort), owned by the contact's owner, else `PHYND_CRM_DEFAULT_TASK_OWNER_ID`, else unassigned (see System task owner) and, after commit, sends one email to each address in `LEADS_NOTIFY_EMAIL` (comma-separated, one email per address; falls back to `NAUTA_LEADS_NOTIFY_EMAIL`; best effort; the Avala and Nauta receivers use the same list, `leadNotificationRecipients`). Contract: README § Lead-intake webhook
- **Inbound lead owner and first contact** (`apps/web/src/lib/webhooks/first-contact.ts`): every receiver that creates a lead (Avala, Nauta, lead-intake, Tezca, ceq, Fortuna; the referral apply path and the creator-census consumer follow the same rule in `packages/services`) resolves one owner per new lead with the System task owner rule (`resolveIntakeLeadOwner`, log context `task: lead_first_contact`), pass it to `LeadsService.create({ ownerId })` (which notifies the owner in-app, `owner_assignment`, in a savepoint) and open one «Primer contacto: …» task due the next business day with the same owner (`openFirstContactTask`, savepoint, best effort). Scoring is unchanged: no rules or tiers are seeded
- **Avala and Nauta receivers** (`apps/web/src/app/api/webhooks/avala/route.ts`, `apps/web/src/app/api/webhooks/nauta/route.ts`): both create leads through `LeadsService.create`. Avala's visits, sign-ins, sign-outs and refusals of measurement are handled in `apps/web/src/lib/webhooks/avala-visits.ts` (Visits joined to a person, above; fields in `docs/AVALA_VISIT_EVENTS.md`). Avala (`avala.lead.captured`) also writes `leads.attribution` (`landing_page`, `utm_*`, `lead_type`), a note on the LEAD authored by `service:avala` with the message and context (`apps/web/src/lib/webhooks/avala-lead-context.ts`; waitlist entries are marked as not a sales target) and the `notifyNewLead` email (source `avala`). Its `consent` block becomes an email consent granted for Avala alone (`avala-news-consent.ts`, `consent_records.product` `avala`, `reference` = the Avala lead id, `source` `avala_form`, evidence = the exact words, `metadata.captured_at` and `source_page`) only when `commercialContact` is `true` AND `text` is not blank: Avala's older forms sent `true` without asking. Otherwise nothing is written, and it never lowers a consent or lifts a suppression or an unsubscribe. Tests: `avala-news-consent.test.ts`, `news-consent-postgres.integration.test.ts` (E2E workflow). `avala.lead.deleted` → `apps/web/src/lib/webhooks/avala-lead-deletion.ts` in one transaction (leads matched by `avala_lead_id` on the `visitor_to_lead` conversion: soft-delete, delete the `service:avala` notes and pending «Primer contacto» tasks, soft-delete the contact unless something else keeps it, end the yes to news that came with that lead by setting `consent_records.deleted_at`, never another lead's yes, a general answer, a withdrawal or a suppression, redact the stored capture records); a capture that arrives after its deletion is ignored and stored redacted. Backfill for older Avala leads: `scripts/backfill-avala-lead-context.mjs` (owner-run, dry-run default; its pure rules are compared with the receiver's by `avala-lead-context.test.ts`). Nauta writes a note on the contact and an email to `NAUTA_LEADS_NOTIFY_EMAIL`. A Fortuna prospect has no consent on record, so its task is «Revisar prospecto: …», not a first contact; a Tezca newsletter lead's task says the person did not ask to be contacted. Only the synthetic probe opens no task
- **Cases** (migration `0021`, `cases`): requests from a contact that carry a deadline. `type` support | refund | data_rights | invoice_correction, free-text `summary`, `status` open | in_progress | resolved (CHECKs; `resolved_at` set iff resolved, cleared on reopen), `opened_at`, `due_at` (computed from the type when not given), `owner_id` (default: the caller), `contact_id` (live contact required). Default due dates in BUSINESS days (Mon–Fri, holidays not skipped so a published deadline is met early), end of day Mexico City: `packages/services/src/cases/case-deadlines.ts` (`CASE_DEFAULT_DUE_BUSINESS_DAYS`: data_rights 20 = the privacy notice's ARCO answer deadline; support 3, refund 5, invoice_correction 5 are internal targets; comments quote the published terms). `CasesService` (list newest opened first with `unresolved`/`status`/`ownerId`/`contactId` filters, getById, create, update; never deleted) and tRPC `cases.list/getById/create/update` (MCP-exempt by ruling). UI `/cases` (unresolved by default, overdue count) and `/cases/[id]` (edit), Spanish copy, «Vencido» badge when unresolved past due. No email, automation or MCP tool
- **Customer stage and health** (migrations `0020`, `0022`, `0023`): `contacts.lifecycle_stage` `lead` | `customer` | `former_customer` (CHECK; default `lead`; separate from `contacts.status`, the record's active/inactive/archived) and `lifecycle_stage_changed_at` (time of the event behind the last change). One rule, `packages/services/src/contacts/customer-stage.ts` (`markCustomer`, `markFormerCustomer`), called inside the transaction that records the money: Dhanam money-received events (`invoice.payment_succeeded`, `payment.succeeded`, a checkout with `payment_status: 'paid'`; not a subscription start, not an unpaid checkout), an order that becomes paid or partly paid (Dhanam reconciliation, payment evidence applied to an order), a verified payment evidence, a routecraft ecosystem payment. A subscription cancellation or a FULL refund ends a customer only when no other active paid relationship is visible (another order paid/partial/partial_refund, or a started subscription without a recorded cancellation). Dhanam reconciliation pays an order only for money received too (a subscription start or an unpaid checkout leaves the order alone, status `ignored`). An event older than `lifecycle_stage_changed_at` changes nothing; a later payment from a customer moves that time forward without changing the stage, so an end is compared with the latest money received; nothing moves back to `lead`. Backfills: `0020` customers (recorded successful payment), `0022` former customers (history ends in a cancellation or a refunded order, nothing active, no money after), `0023` corrects `0020`: a customer or former customer whose only evidence is a subscription start or an unpaid checkout, with no sign of money anywhere (payment/refund/dispute conversion, paid checkout, order that held money, verified or voided evidence), goes back to `lead`. Health is derived on read, never stored (`packages/services/src/contacts/customer-health.ts`): `former_customer` → `cancelled`, latest Dhanam payment conversion failed → `payment_failed`, `customer` → `ok`, else null. Shown as Spanish badges on `/contacts` and `/clients/[id]`; returned to MCP clients unmasked (statuses, not identifiers)
- **Dhanam conversion rows**: `conversions.type` comes from the explicit map `DHANAM_CONVERSION_TYPES` (`apps/web/src/app/api/webhooks/dhanam/payment-lifecycle.ts`), never longer than the column (30); unknown long types get a deterministic short form. `conversions.lead_id` is set only on the event that converts the contact's lead (`lead-conversion.ts`); `metadata.contact_lead_id` names the lead on every row. The revenue-loop probe (`GET /api/v1/probe/attribution`) matches the lead by either, so a renewal's billing id is credited (one row per billing id, never summed)
- **Creator-census hand-off** (`docs/CENSUS_HANDOFF.md`, `packages/services/src/census/`, started by `apps/worker/src/census-events.ts`): worker consumer of `madfam:census-events` (group `phynd-crm-consumers`), **off** unless `PHYND_CRM_CENSUS_CONSUMER_ENABLED` is exactly `true`. `census.pick.handed_off` (identifiers only; every payload key validated, unknown keys refused, channel URL must be `https://(www.)youtube.com/channel/<external_id>`) → in the tenant the explicit allowlist `PHYND_CRM_CENSUS_ORG_TENANTS` (`<janua_org_id>=<tenant_id>`) maps the agency's org to: contact `YouTube · <channel id>`, lead source `creator-census` with `attribution.census`, the agency note (author `service:creator-census`), one follow-up task (system task owner rule), an `external_references` link (provider `creator-census`, type `census_pick`). Unlisted org = acknowledged, `skipped_unmapped`, written nowhere; the default tenant and any tenant without its own `DATABASE_URL_<TENANT>` are refused at start (`getDb` would otherwise fall back to the default DB). Exactly once per `event_id` (`webhook_events` provider `creator-census`, no channel ids) under advisory locks; a second hand-off of the channel by the same org updates `attribution.census` (newer `occurred_at` only) + a stage-change activity. `census.optout.completed` in every mapped tenant: strips channel id/URL from attribution and census notes, renames the derived contact name, deletes the link, records an activity; the lead and staff work stay. Invalid event = dead letter at once (`madfam:census-events-dlq`, no payload); failed = reclaimed and retried, dead letter after 3 deliveries. Tests: `packages/services/src/__tests__/census-*.test.ts`; `census-postgres.integration.test.ts` runs in the E2E workflow against real Postgres + Redis with a second tenant database (skipped without `PHYND_CENSUS_IT_DATABASE_URL`/`PHYND_CENSUS_IT_REDIS_URL`)
- **System task owner** (`packages/services/src/tasks/system-task-owner.ts`, re-exported from `apps/web/src/lib/webhooks/system-task-owner.ts`): tasks the system opens on a contact (inbound-lead first contact, Dhanam failed-payment task in `failed-payment-task.ts`), and the owner of a new inbound lead, go to the contact's owner, else to `PHYND_CRM_DEFAULT_TASK_OWNER_ID` (a CRM `users.id`, or `janua:<subject>` resolved through `users.external_janua_id`; production maps the operator's account from the optional ExternalSecret `phynd-crm-default-task-owner`) when that user exists, else stay unassigned (`owner_id` null, skipped by task-reminders) with one `DEFAULT_TASK_OWNER_UNAVAILABLE` warning per task (`reason` `unset` | `unknown_user`; the configured id is never logged)
- **Lead attribution** (migration `0018`): `leads.attribution` nullable jsonb, only ever the shape `sanitizeLeadAttribution` (`packages/services/src/leads/lead-attribution.ts`) keeps: `utm_source|medium|campaign|content|term`, `referrer`, `landing_page`, `tenant`, `quote_id|number|total|currency`, `booking { id, starts_at, event_type_name, host_name, timezone }`; strings, trimmed, 255 chars (500 for `referrer`/`landing_page`), `null` when empty. `LeadsService.create({ attribution })` applies it; `leads.create` validates the same shape; shown read-only on `/leads/[id]` (`LeadAttributionCard`)
- **Tenant resolution**: `apps/web/src/lib/http/tenant-context.ts` — host-derived `tenantId` for tRPC, GraphQL, and webhooks (`madfam` for `crm.madfam.io` / `phynd.app` brands)
- **Staging outbound guard**: `packages/config/src/outbound-guard.ts` — when `PHYND_DEPLOYMENT_TIER=staging`, blocks outbound calls to production MADFAM hosts (Karafiel grant dispatch, Cotiza engagement emitter, Pravara/Selva production dispatch)
- **Structured logging**: `@phynd/logging` package (pino); all worker processors and webhook handler use structured JSON logging
- **Signal propagation**: All 6 federation providers accept optional `signal?: AbortSignal` parameter, with config-driven fallback timeouts
- **Lead owner rule and transfer requests** (migration `0024`, `lead_transfer_requests`): `LeadsService.update`/`create` refuse an owner change from a staff session that is not `admin` or `manager` (`mayAssignLeadOwner` in `packages/types/src/auth.ts`, `ForbiddenError` → tRPC FORBIDDEN); `moveToStage` and `bulkUpdateStatus` never write the owner and `leads.create` takes none from its input; webhook, worker, census, referral, service and machine principals are unchanged. A `sales_rep` asks with `leadTransfers.request` (to themselves or a named user, reason ≤ 500, one pending request per lead by a partial unique index) and withdraws with `cancel`; `admin`/`manager` use `listPending`, `approve` (one transaction: the request is marked approved and the lead moves only if it still has the owner it had at request time, else CONFLICT and nothing changes) and `decline` (reason). `LeadTransfersService` (`packages/services/src/leads/lead-transfers.service.ts`) notifies deciders of a request and the requester, previous and new owner of an approval, in the app (best effort, after commit). Every owner change and every request and decision is one record of the audit logger `services:leads:owner` (`leads.owner_change` with `via` `created`|`direct`|`transfer_request`, `leads.transfer_request`; ids only). Screens: the edit-lead dialog shows the owner picker only when `users.me` says `leadOwner.assign`; others see the owner and, as `sales_rep`, «Solicitar transferencia»; pending requests sit at the top of `/leads/waiting` for admins and managers. Owner pickers and the leads owner column read `users.directory` (ids and names, any staff role; `users.list` is admin-only). Strings in Spanish and English in `apps/web/src/lib/leads/transfer-copy.ts`, chosen from the browser's languages (`staffLocale`). Postgres test: `packages/services/src/__tests__/lead-transfers-postgres.integration.test.ts` (E2E workflow). No reporting line or teams: deliberately out of scope
- **Owner-scoped queries**: `list()` accepts optional `filters?: { ownerId?: string }`; `listMine` router procedures auto-scope to the caller's linked CRM user (`requireCrmUserId(ctx.auth)`)
- **Timeline**: `TimelineService.getTimeline()` merges activities, stage_transitions, and notes into chronological `TimelineEntry[]`
- **Weighted pipeline**: `AnalyticsService.getWeightedPipelineValue()` computes `sum(value * probability / 100)` for open opps
- **At-risk deals**: `AnalyticsService.getAtRiskDeals()` flags opps stuck > threshold days or > 1.5× avg stage velocity
- **Notifications**: Owner assignment triggers non-blocking notification creation in leads/opportunities `update()`
- **tRPC rate limiting**: Redis sliding window, 200 req/min per IP via `checkApiRateLimit()` in `apps/web/src/lib/rate-limiter.ts`; wraps the tRPC route handler (not Edge middleware — ioredis incompatible with Edge Runtime)
- **Security headers**: `X-Frame-Options: DENY` (middleware; relaxed to CSP `frame-ancestors` on dashboard routes when `PHYND_SELVA_EMBED_ALLOWED=true`), `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Referrer-Policy`, `Permissions-Policy` via `next.config.ts` + middleware
- **Feature flag enforcement**: 5 gated routers (lead-scoring, visitor-tracking, analytics, offers, campaigns) check `isFeatureEnabled()` at the top of each procedure; throw `TRPCError({ code: 'PRECONDITION_FAILED' })` when disabled
- **Bulk array caps**: `bulkUpdateStatus` on leads/opportunities capped at `.max(100)` items via Zod
- **Seed guard**: `seed.ts` exits with error when `NODE_ENV=production`
- **Seed architecture**: `packages/db/src/seed.ts` is a thin entry point; 14 sub-seeders live in `packages/db/src/seed/` (types, users-pipeline, contacts, leads-opps, quotes-orders, activities-notes, offers-campaigns, conversions, visitor-data, scoring-rules, external-refs, stage-transitions, preferences, tags-notifications, and a client-engagement fixture); orchestrator in `seed/index.ts`
- **Demo seed architecture**: `apps/web/src/lib/demo-seed.ts` is a transaction orchestrator (~80 lines); 19 pure data builder functions live in `demo-seed/data-builders.ts`
- **Demo federation data**: `UnifiedProfileService` returns mock federation data for demo tenants (`demo-*` tenantId) via `demo-federation-data.ts` — no external API calls in demo mode
- **Mock federation fallback**: When all 6 providers return `unavailable` and the contact has a known `externalJanuaId`, `UnifiedProfileService` falls back to mock data via `mock-federation-registry.ts` — **disabled in production** (`NODE_ENV !== 'production'` guard); makes federation tabs work in local dev without external services
- **PII masking for service auth**: When `piiMasking` flag is on, `SearchService` and `UnifiedProfileService` mask email/phone fields for `service:` actors (Selva agent reads)
- **Client-engagement fixture federation data**: a fixture module in `packages/services/src/unified-profile/` provides mock data for the fixture contact across all 6 providers; dispatched from both `demo-federation-data.ts` (by `externalJanuaId`) and `mock-federation-registry.ts` (dev fallback)
- **Pre-commit hook**: husky pre-commit checks staged `.ts`/`.tsx` files (excludes tests, migrations, generated files); warns at 600 lines, blocks at 800 lines
- **File size limits**: Source files should stay under 600 lines; pre-commit blocks commits with files over 800 lines
- **Delete confirmations**: Offers, campaigns, scoring rules, leads, and opportunities use confirmation dialogs (no direct inline delete)
- **Scoring rules CRUD UI**: Full create/edit/delete dialogs in `components/scoring/`
- **Pipeline CRUD**: Full create/update/delete for pipelines and stages; delete rejects default pipeline (`ValidationError`) and pipelines/stages with FK references (`ConflictError`); reorder stages via transaction
- **Multiple pipelines**: Seed creates "Default Sales Pipeline" (6 stages) + "Project Delivery" pipeline (Proposal → Scoping → Development → QA → Delivery → Support); Kanban page fetches all pipelines via `list()` and selects by `searchParams.pipelineId` or defaults to `isDefault: true`
- **Client-engagement fixture seed**: a dedicated sub-seeder in `packages/db/src/seed/` seeds a full project lifecycle: one fixture contact (with a fixed `externalJanuaId`), converted lead, an opportunity on the Delivery pipeline, 3 installment quotes, 3 orders (2 fulfilled, 1 confirmed), 6 activities, 4 notes, 4 tags, 6 external refs (all 6 providers), 2 conversions, 5 stage transitions, 2 visitor sessions, 4 page views
- **Time-series analytics**: 4 trend methods (`getLeadTrend`, `getOpportunityTrend`, `getConversionTrend`, `getVisitorTrend`) using `date_trunc()` + GROUP BY with required date range and `day`/`week`/`month` bucketing
- **CSV import**: `ContactsService.bulkCreate()` (max 500, wrapped in transaction); CSV parser handles RFC 4180 (quoted commas, BOM)
- **Task reminders**: Repeatable BullMQ job (`task-reminders`, every 4h) scans activities due within 24h, creates notifications with 24h dedup; see ADR-006
- **Order fulfillment → opp won**: When order status changes to `fulfilled` and `opportunityId` is set, auto-marks linked opportunity as `won` + records `opportunity_to_won` conversion in transaction; non-blocking try/catch pattern
- **EntityType**: `'contact' | 'lead' | 'opportunity' | 'order' | 'quote'` — timeline, notes, tags, activities all support quotes and orders; DB columns are varchar (not enum)
- **Quote/order analytics**: `getQuoteFunnel()`, `getOrderFunnel()`, `getQuoteToOrderRate()` — aggregate by status with soft-delete filtering; wired on `/analytics` via `QuoteOrderAnalytics`
- **SKU / Tulana campaign loop** (migrations `0008`, `0009`): `sku_catalog`, `campaign_imports`, `campaign_buyer_signals`; `POST /api/v1/campaigns/import` (HMAC `PHYND_CAMPAIGN_IMPORT_SECRET`), review UI + `campaigns.reviewTulanaImport`, send gates (`campaign-send-gate.ts`, `POST /api/v1/campaigns/send`), buyer signals (`POST /api/v1/campaigns/buyer-signals`). Analytics: `skuCampaignFunnel`, `skuBuyerSignalFunnel`, `paymentAttributionSummary` on `/analytics`
- **Marketing consent + suppression** (migrations `0011`, `0025`): LFPDPPP-grade channel-scoped consent (`consent_records` + `consent_audit`, one row per identifier, channel, `product` and `reference`: `all` = the general answer, a SKU prefix such as `avala` = a yes to that product only, one per `reference` (what it came with), which never changes the general row; `deleted_at` = blocked, kept as proof, so every read that decides a send must filter it out; statuses granted/revoked/pending_double_opt_in, state machine in `packages/services/src/consent/consent-state-machine.ts`) and cross-product suppression list (`suppression_entries`; **suppression always wins over consent**). Double opt-in: SHA-256-hashed token, 7-day TTL, confirm at `GET /api/consent/confirm?token=`. External capture API for dhanam/karafiel/tezca under `/api/v1/consent/{capture,check,suppression/{add,check,list}}` (HMAC `PHYND_CONSENT_EVENTS_SECRET`) — contract in `docs/CONSENT_API.md`. Send gate precedence: suppression → a yes to the campaign's own product (`campaignProduct(skuKey)`: `avala__issuer` → `avala`) → general channel consent record → legacy `contacts.marketingConsent` fallback; Tulana GA gates unchanged
- **Email open/click tracking** (migration `0011`): Resend event webhook `POST /api/webhooks/resend` (Svix signature, `RESEND_WEBHOOK_SECRET`) → `campaign_email_events` (dedup by svix message id) via `CampaignEmailEventService`; opens/clicks on SKU campaigns become buyer signals (Tulana export); bounces/complaints auto-add suppression entries. Drip sends tag emails (`lead_id`/`contact_id`/`drip_step`) and persist `sent` rows
- **Structured campaign handoff + preheaders** (migration `0012`): `POST /api/v1/campaigns/import` additionally accepts `draft_variants: (string | {variant_id, language, subject, preheader?, body, cta?, claim_keys_used[]})[]` matching Selva's generate-copy output; legacy `list[str]` and the existing `drafts` field keep working. Variants persist to `campaign_draft_variants` (claims audit trail survives draft→approved) via `CampaignDraftVariantService`; surfaced in the Tulana review dialog through `campaigns.listDraftVariants`. Email layer supports preview text: `SendEmailParams.preheader` → hidden-preheader div injected after `<body>` (`email/preheader.ts`); drip templates return `preheader`; `campaignVariantEmail` renders a structured variant
- **Selva engagement webhook**: `POST /api/webhooks/selva` — HMAC `SELVA_WEBHOOK_SECRET`; writes engagement milestones via shared `engagement-writer.ts`
- **Janua Telemetry identify**: `visitor.identified` on `/api/webhooks/janua-telemetry` joins the browser's visits with `attachVisits` and enqueues the `session-identify` BullMQ job (tenant-aware worker), which joins with the same reference, so only once; send `product`, or no earlier visit is joined
- **AI Kanban HITL** (Phase 5.5): `ai_kanban_suggestions` table; Selva/service `aiKanban.createSuggestion`; staff approve/reject on `/pipeline` review panel; enable via `FEATURE_AI_KANBAN=true`
- **Landing page**: Hero with CSS-only dashboard mockup (browser frame + KPI cards + chart + table), "Try Live Demo" CTA (only while demo mode is on). Social proof section with factual metrics. 11 marketing sections total
- **Lead scoring refactoring**: `computeScore()` decomposed into private methods (`fetchVisitorData`, `matchCondition`, `matchPageUrl`, `addToCategory`, `computeCategoryScores`, `upsertScore`)
- **At-risk deals refactoring**: `getAtRiskDeals()` decomposed into `computeTransitionMetrics`, `computeStageAverages`, `identifyAtRiskDeals`
- **ServiceError mapping**: tRPC middleware auto-maps `ServiceError` subclasses to proper tRPC error codes (NOT_FOUND→NOT_FOUND, VALIDATION_ERROR→BAD_REQUEST, CONFLICT→CONFLICT, FEDERATION_ERROR→INTERNAL_SERVER_ERROR)
- **Fail-closed rate limiting**: Both API and webhook rate limiters deny requests when Redis is unavailable (fail closed, not fail open)
- **CI status gate**: E2E is now enforced through `.github/workflows/ci.yml` via reusable workflow call to `.github/workflows/e2e.yml` (`e2e` job). Branch protection should require the `CI` workflow checks.

## Client-engagement flow (2026-04-19)

PhyndCRM is the seam across the MADFAM ecosystem for a single client's cross-platform work (fab + digital). The engagement aggregate + portal shipped with phynd-crm#9 + #10 + #11.

**Engagement aggregate** (3 new tables, migration `0005_medical_genesis.sql`):
- `engagements` — aggregate root tying a client (`contact_id`) to a project family. Optional `opportunity_id` link. Status: active / completed / paused / cancelled.
- `engagement_artifacts` — proposals, invoices, deliverables, NFT receipts. Polymorphic `entity_type/id` matches the existing pattern.
- `engagement_events` — unified project-status stream with `source`, `event_type`, `status`, `message`, `metadata`, `dedup_key`. Ordered by `created_at`, merged with activities + stage_transitions by `EngagementsService.getTimeline()`.

**Ecosystem writes:**
- Cotiza → `POST /api/v1/engagements/events` on quote APPROVED; `POST /api/v1/engagements/artifacts` for the signed-proposal PDF.
- Pravara → existing `/api/webhooks/pravara` also writes `engagement_events` when the payload ties to a contact with an active engagement.
- Selva (future) → will POST milestone completion events the same way.
- Karafiel (future) → will POST CFDI/NOM-151 stamping events.
- All writes HMAC-signed, secret `PHYND_ENGAGEMENT_EVENTS_SECRET`. Idempotent via `dedup_key`.

**External-client portal via Janua magic link (Phase C):**
- Staff calls `engagements.sendPortalLink(engagementId)` tRPC mutation → `EngagementPortalMagicLinkService` calls Janua's `/api/v1/auth/magic-link` with `redirect_url=<PORTAL_BASE_URL>/portal/verify?engagement=<id>`. Janua emails the client (5/hour rate limit, 15-min token expiry).
- Client clicks → `GET /portal/verify?engagement=X&token=Y` exchanges the token via Janua's `/api/v1/auth/magic-link/verify`, requires `email_verified: true`, double-checks the verified email belongs to a portal contact of the engagement (`resolvePortalAccess` in `packages/services/src/engagement-portal/portal-access.ts`: the primary `engagement.contact`, or an `engagement_contacts` row with `portal_access = true`; deleted contacts never), seals the `phynd-portal-session` httpOnly cookie (encrypted with a key derived from `AUTH_SECRET`; 14-min TTL, path-scoped to `/portal`), redirects to `/portal/[engagementId]`.
- Several contacts per engagement (migration `0016`): `engagement_contacts (engagement_id, contact_id, role, portal_access)`, staff tRPC `engagementContacts.list/upsert/remove`; `engagements.sendPortalLink({ engagementId, contactId? })` mails a chosen portal contact. The page, `/checkout` and `/signoff` re-check `resolvePortalAccess` on every request, so revoking access takes effect immediately.
- Engagement items (migration `0016`): `engagement_items` (kind milestone|deliverable|actionable|decision, status planned|in_progress|done|blocked|awaiting_client, side madfam|client, owner, due/completed dates, `client_visible` default false, optional artifact, `external_key` unique per engagement, `sort_order`). Staff tRPC `engagementItems.list/create/update/reorder/delete` (engagement detail → Items tab); the portal reads `EngagementItemsService.listForClient()` only: deliverables and milestones, actionables split MADFAM / Tú-Usted, decisions awaiting the client shown neutrally (the portal has no overdue state at all).
- Payment evidence (migration `0017`, `payment_evidence`): structured record of a client payment plus its private receipt file in R2 (`packages/services/src/payment-evidence/`). Account numbers are never stored beyond their last 4 digits: the service refuses 10+ digit runs in free text (reference/concepto, notes, beneficiary, bank, operation type) and a CLABE/card number in folio or clave de rastreo, and CHECK constraints repeat the rule. Status `recorded` → `verified` → `voided` (never deleted). Staff: «Pagos» tab (`paymentEvidence.*` tRPC; upload at `POST /api/payment-evidence/upload`, content-addressed keys `payment-evidence/<sha256>.<ext>`, JPEG/PNG/WebP/HEIC/PDF, 10 MB). `PaymentEvidenceExtractor` prefills the form: a deterministic BBVA «Comprobante de la operación» PDF parser (dependency-free PDF text extraction) and a no-op for images, where a vision extractor would plug in. Verify adds the amount to the linked order's `paid_amount`/`payment_status` (same currency only) and writes the client-visible `system:payment_received` event (fixed Spanish copy). Void takes it back off the order and hides that event. Portal: «Pagos» section (client-visible, non-voided; date, amount, method, «Recibido»/«Verificado», last-4 at most); receipts open through `/portal/<engagement>/payments/<id>/file`, which checks access and redirects to a 120 s presigned URL. Storage: bucket `phynd-crm-payment-evidence`, Secret `phynd-crm-credentials` (keys `R2_*`); runbook `docs/runbooks/payment-evidence-storage.md`.
- Portal copy is Spanish (es-MX) in the reader's register (`apps/web/src/lib/portal/copy.ts`): tú only when the viewing contact's `contacts.spanish_formality = 'tu'`, usted otherwise (NULL = not asked yet). `contacts.preferred_name` is the greeting name. Both are editable on the contact (Edit contact) and shown on the client profile card.
- Portal page (`/portal/[engagementId]`) is server-rendered — reads the cookie, loads the **client-only** feed (`EngagementsService.getClientTimeline()`: `engagement_events` with `visibility = 'client'`, no metadata) + artifacts, renders read-only view with status badge. It never reads the staff `getTimeline()` (internal events, activities, stage transitions); `apps/web/src/app/portal/__tests__/portal-privacy.test.ts` enforces it. Event visibility (migration `0015`): `internal` by default, `client` by the write-time allowlist in `packages/services/src/engagements/event-visibility.ts`, an explicit writer choice, or staff (`engagements.setEventVisibility`); see `docs/ENGAGEMENT_EVENT_TAXONOMY.md` § Visibility. Fully isolated from the Auth.js v5 staff OIDC session.
- Session length: a portal session lasts 14 minutes from when it was opened or last extended. The middleware (`apps/web/src/lib/portal/refresh.ts`) extends it on any `/portal/<engagement>` request made once it is 5 minutes old, with Janua's `POST /api/v1/auth/refresh`; the new token must name the session's subject and address. Cookies are written only by the middleware and route handlers, never by a Server Component.
- Error / expiry paths redirect to `/portal/expired` with reason-keyed copy.
- `/portal/*` added to middleware `publicPaths` — portal has its own cookie gating.

**New env vars:**
| Var | Purpose |
|---|---|
| `PHYND_ENGAGEMENT_EVENTS_SECRET` | HMAC secret for `/api/v1/engagements/events` + `/artifacts` webhooks (also shared with Cotiza + Pravara + others writing in). Both routes verify the ecosystem `x-madfam-signature` (`t=<unix>,v1=<hmac of "t.body">`) modern-first; legacy `x-webhook-signature` accepted only as a deprecation window for cotiza + dhanam (#71) |
| `PORTAL_BASE_URL` | Base URL for Janua magic-link `redirect_url`. Defaults to `NEXTAUTH_URL` |
| `JANUA_API_URL` | Janua API base for magic-link calls. Defaults to `AUTH_JANUA_ISSUER` |

**Tests:**
- `packages/services/src/__tests__/engagements.service.test.ts` — 7 tests (recordEvent idempotency, addArtifact, getTimeline merge)
- `packages/services/src/__tests__/engagement-portal-magic-link.service.test.ts` — 11 tests (sendPortalLink, verifyPortalLink, email-match enforcement, Janua response shape handling)

**Operator runbook:** the step-by-step client-engagement runbook is kept in the private operations repo.

**Event taxonomy:** shared vocabulary for milestone events across producers (Cotiza, Pravara, Selva, Karafiel, Dhanam) is defined in [`docs/ENGAGEMENT_EVENT_TAXONOMY.md`](docs/ENGAGEMENT_EVENT_TAXONOMY.md). Canonical milestone names (e.g. `prototype_shipped`, `payment_received`, `cfdi_stamped`) let portal filters work source-agnostically. Producers SHOULD emit both a native `<source>:<native_name>` event and a canonical `<source>:<canonical_name>` alias (separate dedup keys) when a status transition represents a client-visible milestone. Pravara's `/api/webhooks/pravara` is the reference implementation — it writes `pravara:shipped` + `pravara:prototype_shipped` on a single `status=shipped` delivery.

## DB Schema
users, contacts, leads, opportunities, quotes, orders, pipelines, pipeline_stages, activities, notes, notifications, tags, taggables, external_references, role_preferences, webhook_events, visitor_sessions, visitor_page_views, offers, campaigns, conversions, stage_transitions, health_snapshots, lead_scoring_rules, lead_scores, grant_opportunities, grant_applications, grant_signal_audit, engagements, engagement_artifacts, engagement_events, engagement_items, engagement_contacts, payment_evidence, referral_codes, referrals, sku_catalog, campaign_imports, campaign_buyer_signals, ai_kanban_suggestions, consent_records, consent_audit, suppression_entries, campaign_email_events, campaign_draft_variants, mcp_call_audit, cases, lead_transfer_requests

### Indexes
- contacts: `company_key` (generated, groups an organization's people)
- leads: `contact_id`, composite `(pipeline_id, stage_id)`
- opportunities: `contact_id`, composite `(pipeline_id, stage_id)`
- activities: composite `(entity_type, entity_id)`
- notes: composite `(entity_type, entity_id)`
- taggables: composite `(entity_type, entity_id)`
- external_references: composite `(entity_type, entity_id)`, composite `(provider, external_id)`
- visitor_sessions: `contact_id`, partial unique `(product, external_session_id)` where `contact_id` is null (the browser's row), partial unique `external_session_id` where `attached_at` is not null (joined visits), partial unique `follows_browser` where not null
- visitor_page_views: `session_id`
- conversions: `campaign_id`, `contact_id`, `lead_id`, `visitor_session_id`, partial unique `(type, lead_id)`, partial unique `(type, opportunity_id)`
- stage_transitions: composite `(entity_type, entity_id)`, composite `(to_stage_id, from_stage_id)`
- quotes: `opportunity_id`, `contact_id`
- orders: `opportunity_id`, `contact_id`, `quote_id`
- lead_scores: unique `lead_id`
- notifications: `user_id`, composite `(user_id, is_read)`
- engagements: `contact_id`, `opportunity_id`, `status`
- engagement_artifacts: `engagement_id`, `type`
- engagement_events: `engagement_id`, `source`, `created_at`, composite `(engagement_id, dedup_key)` for idempotency, composite `(engagement_id, visibility)` for the portal feed
- engagement_items: composite `(engagement_id, sort_order)`, composite `(engagement_id, client_visible)`, unique `(engagement_id, external_key)`
- engagement_contacts: unique `(engagement_id, contact_id)`, `contact_id`
- payment_evidence: `engagement_id`, `quote_id`, `order_id`, composite `(engagement_id, client_visible)`, unique `(engagement_id, external_key)`
- referral_codes: `owner_janua_id`, unique `code`
- referrals: `referral_code_id`, `referrer_janua_id`, `referred_janua_id`, `status`, partial unique `(referral_code_id, referred_email)`
- campaign_draft_variants: `campaign_id`, `variant_id`

### Soft Delete Columns
- contacts, leads, opportunities, quotes, orders, engagements: `deleted_at` (nullable timestamp)

## tRPC Routers
contacts (+ listMine, bulkCreate), leads (+ listMine, listByContactId, bulkUpdateStatus), opportunities (+ listMine, listByContactId, bulkUpdateStatus), quotes (+ listMine, listByOpportunityId, listByContactId), orders (+ listMine, listByOpportunityId, listByContactId, listByQuoteId), pipelines (+ create, update, delete, createStage, updateStage, deleteStage, reorderStages), activities (list, listMine, listForEntity, create, update, delete, complete), cases (list, getById, create, update), notes (listForEntity, create, update, delete, togglePin), tags (list, create, delete, addToEntity, removeFromEntity, getForEntity), users (admin-gated: list, getById, create, update, delete, linkJanua, unlinkJanua; `me` and `directory` for any signed-in user), leadTransfers (request [sales_rep], cancel [the requester], pendingForLead, listPending/approve/decline [admin, manager]), search (search), unified-profile, federation-health, visitor-tracking (+ ofPerson), offers, campaigns (+ reviewTulanaImport, attemptTulanaSend, listDraftVariants), conversions, analytics (+ weightedPipelineValue, atRiskDeals, leadTrend, opportunityTrend, conversionTrend, visitorTrend, recordTotals, quoteFunnel, orderFunnel, quoteToOrderRate, skuCampaignFunnel, skuBuyerSignalFunnel, paymentAttributionSummary, with date range filtering), lead-scoring, preferences (getForRole, upsert), timeline (getTimeline), notifications (list, unreadCount, markAsRead, markAllAsRead), grants (listOpportunities, getOpportunity, listApplications, getApplication, createApplication, moveToStage, requestHitlApproval, approveSubmission, rejectSubmission, markSubmitted, markAwarded, getAuditTrail, getPipelineStats — all gated by `treasuryHunter` flag), engagements (list, listByContactId, getById, create, update, delete, listArtifacts, addArtifact, getTimeline, setEventVisibility, sendPortalLink), engagementItems (list, create, update, reorder, delete), engagementContacts (list, upsert, remove), paymentEvidence (list, get, create, update, verify, void, evidenceUrl), referrals, aiKanban (listPending, createSuggestion, approve, reject — gated by `aiKanban` flag; Selva scope `aiKanban:write`), consent (getForIdentifier, listForContact, checkPermission, capture, suppressionAdd, suppressionCheck, suppressionList, suppressionRemove [admin])

## Feature Flags (14 total)
- Enabled by default: `bidirectionalSync`, `leadScoring`, `multiTenancy`, `forjEnabled`, `visitorTracking`, `funnelManagement`, `analytics`, `referralManagement`
- Disabled by default: `federationReadOnly`, `aiKanban`, `piiMasking`, `observability`, `realtimeUpdates`, `treasuryHunter` (enable in prod via `FEATURE_TREASURY_HUNTER=true` after staging verification)
- `setFeatureFlags()` still throws in production; use env overrides for gated prod features.

## Phasing

Canonical roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md). Full remediation plan:
[`docs/MADFAM_TRUTH_LAYER_REMEDIATION.md`](docs/MADFAM_TRUTH_LAYER_REMEDIATION.md).

| Phase | Focus | Status |
| --- | --- | --- |
| 0 | Prod Janua SSO + `crm.madfam.io` access for `admin@madfam.io` | Open (Janua OIDC ops) |
| 1 | Data truth + PP.5 env split | Code shipped; ops: [`runbooks/PILOT_GO_LIVE.md`](docs/runbooks/PILOT_GO_LIVE.md) |
| 2 | Engagement seam (Selva + Karafiel events) | Code shipped; provider webhook registration |
| 3 | SKU catalog + Tulana campaign loop | **Shipped** (migrate `0008`/`0009`) |
| 4 | Identity graph + analytics + Treasury Hunter | Code shipped; feature flags off in prod |
| 5 | Selva sales copilot API | **Shipped** — scopes, GraphQL parity, `verify:selva-agent` |

- Host-derived `tenantId` is wired in tRPC, GraphQL, and `getServerCaller()` via `createAppContextFromRequest()`.
- Composite pilot readiness: ~**78–80%** code; remaining gap is Enclii/Janua/provider ops (see pilot runbook).
- Production feature flags still off by default: `treasuryHunter`, `observability` (worker OTel + Sentry; web OTel deferred), `piiMasking`, `aiKanban` — enable per [`PILOT_GO_LIVE.md`](docs/runbooks/PILOT_GO_LIVE.md).

## Frontend Features
- **Dark mode**: next-themes with `.dark` class selector (globals.css); ThemeToggle in header
- **Mobile nav**: Sheet-based sidebar (slides from left, auto-close on route change)
- **Sidebar icons**: Lucide icons via shared `navigation.ts` module
- **Loading skeletons**: `TableSkeleton`, `CardSkeleton` + Next.js `loading.tsx` files for all 15 dashboard pages (contacts, leads, opportunities, pipeline, activities, visitors, funnel, offers, campaigns, settings, settings/scoring, settings/users, settings/pipelines, clients/[id], overview/analytics)
- **Error pages**: Global `error.tsx`, `not-found.tsx`, dashboard-scoped `error.tsx`/`loading.tsx`
- **Data table search/filter**: Client-side search + status filter on leads, opportunities, visitors, offers, campaigns: they search only the rows already loaded. Contacts search on the server (name, email, company), load 200 at a time and offer "Show more"
- **List pages**: a list endpoint returns 50 rows unless it is given a `limit` (200 at most). A list screen asks for `LIST_PAGE_SIZE` on the server and in the client query, and renders `ListLimitNote` when there are more; a screen that is wrong with rows missing (pipeline board) uses `fetchAllPages`. Never use the length of a list as a total
- **Organizations** (`/organizations`, `/organizations/[id]`, `components/organizations/`): one page per company with its people, requests, plan changes, days and time. A company name links there through `OrganizationLink` (contact list, person page)
- **Radix Select**: All dropdowns use `@radix-ui/react-select` (not native `<select>`)
- **Choosing a contact**: `ContactPicker` (`components/contacts/contact-picker.tsx`) searches on the server; do not list contacts in a Select
- **Polling**: `refetchInterval` on data tables (60s leads/opps/activities, 120s contacts)
- **Analytics charts**: recharts (ConversionFunnelChart, PipelineVelocityChart, RevenueByStatusChart, TrendLineChart)
- **Analytics trends**: Time-series trend charts (leads, opps, conversions, visitors) with date range picker and day/week/month bucketing at `/analytics`
- **Activities page**: Server-rendered with full `ActivitiesDataTable` (create/edit/delete/complete via dialogs)
- **Notes panel**: Per-entity notes (contact/lead/opportunity) with create/edit/delete/pin toggle
- **Tags panel**: Per-entity tags with add/remove, badge display, create new tags with color
- **User management**: Admin-gated CRUD at `/settings/users`
- **Global search**: Cmd+K searchbar in header, searches contacts/leads/opportunities with debounced query
- **Kanban pipeline**: Drag-and-drop pipeline board using `@hello-pangea/dnd`, moves leads/opps between stages; pipeline selector dropdown (`PipelineSelector`) switches between pipelines via `?pipelineId=` search param
- **Contact detail**: Federation tabs + activities + notes + tags + related leads/opportunities
- **Dashboard charts**: ConversionFunnelChart + RevenueByStatusChart on overview page, plus recent activities
- **Bulk operations**: Row selection checkboxes on data tables, bulk status change for leads/opportunities
- **CSV export**: Export contacts/leads/opportunities to CSV (all or selected rows)
- **CSV import**: Import contacts from CSV with column mapping UI (`/contacts` page, max 500 per import)
- **Pipeline settings**: Full pipeline and stage CRUD at `/settings/pipelines` with drag-to-reorder stages via `@hello-pangea/dnd`
- **Owner column**: Leads and opportunities tables show owner name, edit dialogs have owner select (the lead dialog only for admin and manager; others see the owner and, as `sales_rep`, «Solicitar transferencia»)
- **Health endpoint**: `GET /api/health` returns `{ status: 'ok', service: 'phynd-crm', version: '0.1.0' }` for Docker/Kubernetes/edge health checks
- **Lead detail page**: `/leads/[id]` — info card + timeline + notes + tags
- **Opportunity detail page**: `/opportunities/[id]` — info card + timeline + notes + tags
- **Notification bell**: In header, polls unreadCount every 30s, click navigates to entity
- **My Deals toggle**: Segmented button on leads/opportunities tables to switch between owner-scoped and all records
- **Stage names**: Data tables resolve stageId to human-readable stage name via pipeline stages lookup
- **Offers CRUD**: Full create/edit/delete with enhanced create form (value, currency, dates, max redemptions); delete uses confirmation dialog
- **Campaigns page**: Full CRUD data table with create/edit/delete, channel badges, UTM tracking, linked offers, budget/spend; delete uses confirmation dialog
- **Scoring rules CRUD**: Full create/edit/delete UI at `/settings/scoring` with edit-scoring-rule-dialog, delete-scoring-rule-dialog
- **Quotes page**: Full CRUD data table at `/quotes` with My/All toggle, CSV export, delete confirmation dialog, status badges (draft/sent/accepted/declined/expired)
- **Quotes detail**: `/quotes/[id]` — info card + related orders + timeline + notes + tags
- **Orders page**: Full CRUD data table at `/orders` with My/All toggle, CSV export, delete confirmation dialog, status badges (pending/confirmed/in_production/fulfilled/cancelled)
- **Orders detail**: `/orders/[id]` — info card (linked quote, opportunity, contact) + timeline + notes + tags
- **Opportunity detail**: Shows related quotes and orders sections with links to detail pages
- **Contact detail**: Shows related quotes and orders sections alongside existing leads/opportunities
- **Dashboard KPIs**: the overview cards are counted in the database (`analytics.recordTotals`, `weightedPipelineValue`, `quoteFunnel`, `orderFunnel`), not from a list
- **Quote/order funnel chart**: Recharts BarChart on analytics page showing quote/order status breakdown
- **Demo mode UX**: DemoBanner (gradient bar with Sign Up/Exit Demo), DEMO badge in sidebar, "Demo Visitor" in header, "Exit Demo" replaces sign-out button
- **Landing page**: 11 marketing sections: Navbar, Hero (CSS-only DashboardPreview + "Try Live Demo" CTA), PainPoints, Features, EcosystemDiagram, HowItWorks, SocialProof (factual metrics), ComparisonTable, Pricing, CTA ("Try Live Demo"), Footer ("Live Demo" link). The demo CTAs and `/demo` links render only while demo mode is on: `page.tsx` passes `demoEnabled={isDemoEnabled()}` to Navbar, MobileNav, Hero, CTA and Footer
- **Navigation**: 17 entries, listed in `apps/web/src/components/layout/navigation.ts` (Clients removed — redirects to /contacts; Campaigns with Megaphone icon; Quotes with FileText icon; Orders with Package icon)
- **DB migrations**: Generated via `pnpm db:generate`, stored in `packages/db/src/migrations/`; quotes + orders migration generated (25 tables)

## Worker Processors
- `health-check`: Calls `checkAll()` and persists results to `healthSnapshots` table
- `session-identify`: Wired with real DB + `VisitorTrackingService.attachVisits()`
- `lead-scoring`: Wired with real DB + `LeadScoringService.batchCompute()`
- `cache-warmup`: Pre-fetches federation data for given external IDs
- `federation-sync`: Handles cache invalidation and refresh
- `task-reminders`: Repeatable job (every 4h) scanning activities due within 24h, creates notifications with dedup
- `demo-cleanup`: Repeatable job (every 1h) deleting expired demo tenant data > 4h old; deletes all 20 entity types in dependency order within transaction (5 phases: leaf entities → referencing entities → core entities → campaigns/offers → pipeline/user)
- `visit-terms`: Repeatable job (daily, 09:30 UTC). Always erases the hashes of browsers whose `follow_until` passed a day ago; counts or deletes the visits past their term only when `PHYND_CRM_VISIT_TERMS` is `report` or `delete`, read again on every run
- `grant-compliance-check`: Calls Karafiel `/api/v1/grants/compliance-status/{rfc}/` to verify 32-D, RFC status, blacklist; updates `complianceChecks` JSON on grant_application (ACCA Treasury Hunter)
- `email-drip`: 4-step drip sequence via Resend (Day 0: welcome, Day 2: legal tip, Day 5: trial invite, Day 14: last chance). Triggered on lead creation from Tezca newsletter/interest events. Each step self-enqueues the next with BullMQ delayed jobs. Dedup by `drip-{leadId}-step-{N}` job ID
- **LLM routing**: Reddit bot `RedditBotService` supports `OPENAI_BASE_URL` for routing completions through Selva Nexus (`/v1` OpenAI-compatible endpoint). When unset, falls back to direct OpenAI. Both `web` and `worker` services receive the env var in `docker-compose.prod.yml`
- **Observability rollout**: `FEATURE_OBSERVABILITY=true` enables OTel on the **worker** (`apps/worker/src/instrumentation.ts`) and Sentry when `SENTRY_DSN` is set. Web OTel deferred — Next.js build still traces gRPC from `@opentelemetry/sdk-node`.
- All workers have `completed`/`failed`/`stalled` event handlers + `maxStalledCount: 2`
- All processors use structured logging via `@phynd/logging` (pino JSON output)

## ACCA Treasury Hunter Integration
- **Fortuna webhook**: `POST /api/webhooks/fortuna` — receives `grant.discovered` events, upserts grant_opportunities, creates grant_application at "Discovered" stage, enqueues `grant-compliance-check` job
- **Karafiel outbound dispatch**: Staff `markAwarded` dispatches `grant.awarded` to `${KARAFIEL_API_URL}/webhooks/phynd-crm` via `dispatchGrantAwarded()` (HMAC `X-PhyndCRM-Signature`); skipped for inbound `service:karafiel-webhook` actors; blocked on staging→prod by outbound guard
- **Karafiel inbound webhook**: `POST /api/webhooks/karafiel` — applies `grant.awarded` from Karafiel without re-dispatch
- **HITL gate**: `requestHitlApproval` → `hitl_pending`; `approveSubmission` requires `hitl_pending` + real `userId` + compliance (`rfc_active`, `opinion_32d_positive`, `!blacklisted`); `markSubmitted` requires `approved_to_submit`; staff `markAwarded` requires `hitlApprovedBy`
- **Pipeline**: "Treasury Hunter" pipeline with 8 stages: Discovered (5%) → Evaluating (15%) → Preparing (30%) → HITL Review (50%) → Submitted (65%) → Under Evaluation (75%) → Awarded (95%) → Rejected (0%)
- **Audit trail**: `grant_signal_audit` table records all lifecycle events with actor + details

## Docker
- `docker/docker-compose.yml` — Local dev (Postgres + Redis)
- `docker/docker-compose.prod.yml` — Production (web + worker + Postgres + Redis with health checks); `JANUA_TELEMETRY_API_URL` in both web and worker
- `docker/Dockerfile.web` — Multi-stage Next.js standalone build
- `docker/Dockerfile.worker` — Multi-stage BullMQ worker build
- `apps/web/next.config.ts` has `output: 'standalone'` + security headers
- `.dockerignore` — Excludes `.git`, `node_modules`, test files, `.env*`, coverage from Docker build context

## Kubernetes (Production)
- `infra/k8s/production/kustomization.yaml` — Kustomize base; deploy pipelines update image digests via `kustomize edit set image`
- `infra/k8s/production/web-deployment.yaml` — Next.js web (port 3000, replicas 1, health probes on `/api/health`)
- `infra/k8s/production/worker-deployment.yaml` — BullMQ worker (health port 3001, replicas 1)
- `infra/k8s/production/db-migrate-job.yaml` — Argo CD **PreSync hook**: runs `scripts/db-migrate.mjs --apply` from the pinned worker image before every sync (pending migrations only, one transaction, advisory lock, refuses on schema drift; images without the script skip). Staging has the same hook (`infra/k8s/overlays/staging/db-migrate-job.yaml`), so migrations run on staging first. Manual check/apply: `docs/runbooks/apply-migrations.md`
- `infra/k8s/production/web-service.yaml` — ClusterIP service (port 80 → 3000)
- `infra/k8s/production/network-policies.yaml` — Default-deny + allow cloudflared ingress, data namespace egress, HTTPS egress, internal MADFAM service egress
- `infra/k8s/production/resource-quota.yaml` — Namespace limits (1 CPU/2Gi requests, 3 CPU/4Gi limits, 10 pods)
- `infra/k8s/production/pdb.yaml` — Pod Disruption Budget (web minAvailable: 1)
- `infra/k8s/production/secrets-template.yaml` — Template for all env vars (never commit with real values)
- Secrets: `phynd-crm-secrets` (envFrom, required) + `phynd-acca-secrets` (envFrom, optional)
- Images: `ghcr.io/madfam-org/phynd-crm/{web,worker}` with cosign-signed digests

## Security invariant: Next image optimizer off

`apps/web/next.config.ts` sets `images.unoptimized: true` with `remotePatterns: []`
(GHSA-2xp9-vwfh-vxw4 defence in depth). Nothing in `apps/web` imports `next/image`,
so `/_next/image` answers 404. This matters here because the middleware matcher
skips `/_next/image`, so an enabled optimizer would be reachable without a session.
Two layers enforce it:

- `apps/web/src/__tests__/next-config-images.test.ts` (Vitest, CI Unit Tests): the
  flag is on, the allow-list is exactly `[]` with no `domains`, and no `src/` file
  imports `next/image`.
- `scripts/verify-post-deploy.mjs`: after `/api/health`, `GET /_next/image` must
  answer 404. It runs in `promote-to-prod.yml` (staging) and `rollback-prod.yml`
  (production), so a rollback to a digest built before this posture fails that step
  visibly after the rollback commit has landed.

Re-enabling the optimizer or widening the allow-list is a security decision: change
the config, the test and this section together.

## CI/CD
- GitHub-hosted jobs are pinned to `runs-on: ubuntu-24.04`, not `ubuntu-latest`
  (which moves to Ubuntu 26 on 2026-10-19). Moving to a newer image is a deliberate change.
- `.github/workflows/ci.yml` — lint + typecheck + test (parallel) → build; `JANUA_TELEMETRY_API_URL` in build env
- `.github/workflows/e2e.yml` — Playwright with Postgres/Redis services
- `.github/workflows/deploy-web.yml` — Build + cosign sign + push web image to GHCR; updates `infra/k8s/overlays/staging/kustomization.yaml` digest; Enclii lifecycle callback
- `.github/workflows/deploy-worker.yml` — Build + cosign sign + push worker image to GHCR; updates `infra/k8s/overlays/staging/kustomization.yaml` digest; Enclii lifecycle callback
- `.github/workflows/promote-to-prod.yml` — Manual staging→production promotion; enforces 30m soak + `verify-post-deploy` staging smoke (health 6×20s, then `/_next/image` → 404) before kustomization sync
- `.github/workflows/rollback-prod.yml` — Manual rollback to previous production digests; re-runs `verify-post-deploy` against prod health URL

## Deployment Pipeline (dev → staging → prod)

PhyndCRM is a **Phase 2** target (lead pipeline priority — the CRM is the
seam across the MADFAM ecosystem webhook graph) for the 3-tier pipeline
defined in
[internal-devops/rfcs/0001-dev-staging-prod-pipeline.md](https://github.com/madfam-org/internal-devops/blob/main/rfcs/0001-dev-staging-prod-pipeline.md).

**Current state:** Staging is now in place. Pushes to `main` for app/package
changes write web and worker digests to
`infra/k8s/overlays/staging/kustomization.yaml`, which ArgoCD tracks via
`infra/argocd/phynd-crm-staging-application.yaml`. Production updates are
manual via `promote-to-prod.yml` with soak + smoke checks; emergency
production reversions use `rollback-prod.yml`.

See [docs/PP_5_STAGING_AUDIT.md](docs/PP_5_STAGING_AUDIT.md) for the current
state and remaining PP.5 follow-up items.

### Known divergences from RFC 0001 (tracked in PP_5_STAGING_AUDIT.md)

| Divergence | Impact | Resolution PR |
|---|---|---|
| Staging subdomain (`staging-phynd.app`) is not yet wired to tunnel/ingress | Can't cross-service smoke-test | Deferred (Cloudflare ops) |
| Inbound/outbound webhook and provider API routing separation is still pending in dependent services | Staging can still point at production destinations | Deferred (service-by-service coordination) |
| Nightly prod→staging masked DB refresh not implemented | Staging DB still needs safe fixture/PII-seeded refresh path | Deferred (RFC 0001 open question) |

### PhyndCRM-specific staging constraints

PhyndCRM is the seam across the MADFAM webhook graph. Unlike single-seam
services, its staging rollout requires coordinated env separation on
**both sides** of every webhook:

- **Inbound webhooks** (Karafiel `grant.awarded`, Fortuna
  `grant.discovered`, Tezca `interest.created` / `newsletter.subscribed`,
  Janua `user.created`, Dhanam billing events, Cotiza / Pravara / Forj
  federation events, RouteCraft payment attribution) — **staging must not
  share prod webhook URLs or HMAC secrets at providers**. Re-registering
  prod webhook URLs wholesale to staging would cross-contaminate lead data
  and grant-application rows. Each provider must register a **second**
  destination for its staging instance → `https://staging-phynd.app/api/webhooks/<provider>` with a **distinct** HMAC secret
  (`KARAFIEL_WEBHOOK_SECRET`, `FORTUNA_WEBHOOK_SECRET`, etc.).

- **Outbound webhooks** (PhyndCRM → Karafiel `grant.awarded`): staging
  PhyndCRM must dispatch to **staging Karafiel**
  (`https://staging-karafiel.madfam.io`) with a distinct staging
  `KARAFIEL_WEBHOOK_SECRET`. Never let staging PhyndCRM call prod
  Karafiel (would create phantom grants in prod).

- **Federation provider API URLs** (`JANUA_API_URL`, `DHANAM_API_URL`,
  `COTIZA_API_URL`, `PRAVARA_BASE_URL`, `FORJ_API_URL`, `TEZCA_API_URL`,
  `KARAFIEL_API_URL`): staging values must point at the provider's
  staging instance when available; interim, point at prod with a
  distinct read-only API key (documented deviation).

- **Drip emails must not reach real prospects from staging.** Resend
  staging API key must be domain-scoped to `@madfam.io` /
  `@staging.madfam.io`. Tezca-side must only emit events for test email
  addresses. `EMAIL_ALLOWLIST_DOMAINS` is implemented in
  `apps/worker/src/processors/email-drip.ts` as a hardening guard.

See `docs/PP_5_STAGING_AUDIT.md` § PhyndCRM-specific staging constraints
for the full staging-secrets template (all 30+ keys) and the per-provider
webhook wiring matrix.

### Promotion pattern

PhyndCRM is **Pattern B — manual gate** per RFC 0001 § Promotion mechanics.
Reasoning: PhyndCRM owns the ACCA Treasury Hunter HITL approval queue +
the customer lead pipeline + the conversions table (partial unique
constraints). A wrong promote can corrupt active grant applications or
silently break the drip worker. `.enclii.yml` declares:

```yaml
promotion:
  pattern: manual
  min_soak_minutes: 30
  require_smoke_pass: true
```

### What currently ships on push to `main`

| Workflow | Trigger | Effect |
|---|---|---|
| `deploy-web.yml` | push to main (apps/web/**, packages/**, pnpm-lock.yaml) | Builds web image, cosign-signs, commits digest to `infra/k8s/overlays/staging/kustomization.yaml` |
| `deploy-worker.yml` | push to main (apps/worker/**, packages/**, pnpm-lock.yaml) | Same shape for worker image |
| `promote-to-prod.yml` | manual | Copies staged digests into `infra/k8s/production/kustomization.yaml` after soak + `verify-post-deploy` smoke |
| `rollback-prod.yml` | manual | Rollbacks target digest(s) in production kustomization; `verify-post-deploy` prod health recheck |

## Local Development
```bash
docker compose -f docker/docker-compose.yml up -d  # Start Postgres + Redis
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

## Known Issues — Audit 2026-04-23

Source: ecosystem audit dated 2026-04-23 (org-internal — see `internal-devops/audits/`).

- **🟢 T (updated 2026-10-01): tests are colocated, not under `/tests`.** ~148 Vitest files live in `__tests__/` folders under `apps/` and `packages/` (auth: `apps/web/src/lib/auth/__tests__/`, including a full Auth.js sign-in against a stub Janua issuer); 9 Playwright specs in `apps/web/e2e/`; operator-script tests in `scripts/__tests__/` (`pnpm test:pp5`). `/tests` holds one legacy Python file (`test_reddit_poster.py`) that no CI job runs. E2E skips are mode-dependent by design (redirect checks skip under `AUTH_BYPASS=true`; dashboard fixtures need it), plus one permanent skip: `pipeline.test.ts` › "shows fallback when no default pipeline is configured" (the seeded E2E DB always has a default pipeline).
- **🟢 UI: Federation tabs** — `clients/[id]/loading.tsx` + health banner shipped 2026-05-28.
- **🟢 UI: Delete confirmation** — leads/opportunities use confirmation dialogs (2026-05-28).
- **🟢 UI: Sidebar `aria-label`** — desktop + mobile nav links (2026-05-28).
- **🟡 i18n: Monolingual English** — ("Sign Up", "Create", "Edit", "Delete" hardcoded). Adopt next-intl for Mexico market. Exception: the client portal is Spanish (es-MX, tú/usted) via `apps/web/src/lib/portal/copy.ts`.
- **🟢 positive**: Drizzle `sql<T>` template tags used throughout — zero SQL-injection surface.

<!-- END LEGACY_CLAUDE_IMPORT -->
