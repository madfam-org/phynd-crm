# Phynd CRM — Production Deployment Guide

## Current production evidence

Latest read-only verification is recorded in
[`CODEBASE_AND_PROD_EVIDENCE_2026-05-27.md`](CODEBASE_AND_PROD_EVIDENCE_2026-05-27.md).
As of that check, `https://phynd.app`, `https://www.phynd.app`,
`https://phynd.app/api/health`, `https://phynd.app/demo`, `https://crm.madfam.io`,
and `https://crm.phynd.app` all respond through the public edge. Enclii reports
healthy web and worker services for project `phynd-crm`.

The remaining production gaps are Auth.js/provider-origin related and routing
registry consistency related: `/api/auth/providers` still exposes an internal
pod hostname, direct Janua signin probing returns HTTP 400, and Enclii
`junctions`/`domains` output does not fully agree.

## Prerequisites

- Docker 24+ with Compose v2
- PostgreSQL 16+ (or use Docker Compose)
- Redis 7+ (or use Docker Compose)
- Node.js 22+ and pnpm 9+ (for migrations and builds)

## Environment Variables

Core required environment variables are defined and validated in
`packages/config/src/env.ts` using Zod schemas. Additional worker, webhook,
email, and campaign variables are read directly by their owning modules and are
listed (with placeholder values) in `.env.example`. Illustrative variables a
public contributor needs for local development:

| Variable | Description | Example |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | Secret-store-provided PostgreSQL URL |
| `REDIS_URL` | Redis connection string | `redis://redis:6379` |
| `AUTH_SECRET` | Auth.js session secret (min 16 chars) | Secret-store value |
| `AUTH_JANUA_ISSUER` | Janua OIDC issuer URL | `https://janua.example.com` |
| `AUTH_JANUA_CLIENT_ID` | Janua OIDC client ID | `phynd-crm` |
| `AUTH_JANUA_CLIENT_SECRET` | Janua OIDC client secret | Secret-store value |
| `AUTH_TRUST_HOST` | Auth.js trusted-host behavior behind a reverse proxy | `true` |
| `NEXT_PUBLIC_APP_URL` | Public-facing app URL | `https://crm.example.com` |
| `JANUA_API_URL` | Janua Identity API | `https://api.janua.example.com` |
| `JANUA_TELEMETRY_API_URL` | Janua Telemetry API | `https://telemetry.janua.example.com` |
| `DHANAM_API_URL` | Dhanam Billing API | `https://api.dhanam.example.com` |
| `COTIZA_API_URL` | Cotiza Studio API | `https://api.cotiza.example.com` |
| `PRAVARA_BASE_URL` | PravaraMES API | `https://api.pravara.example.com` |
| `PRAVARA_API_KEY` | PravaraMES API key | Secret-store value |
| `SELVA_API_URL` | Selva project dispatch API | `https://api.selva.example.com` |
| `SELVA_API_KEY` | Selva API key | Secret-store value |
| `FORJ_API_URL` | Forj Assets API | `https://api.forj.example.com` |
| `OPENAI_API_KEY` | LLM API key (Selva-routed or provider fallback) | Secret-store value |
| `OPENAI_BASE_URL` | Optional LLM endpoint override for routed completions | `https://llm-gateway.example.com/v1` |
| `RESEND_API_KEY` | Resend email API key | Secret-store value |
| `PORTAL_BASE_URL` | Janua magic-link portal redirect base | `https://crm.example.com`; see [`runbooks/JANUA_PORTAL_MAGIC_LINK.md`](runbooks/JANUA_PORTAL_MAGIC_LINK.md) |
| `PHYND_ENGAGEMENT_EVENTS_SECRET` | HMAC secret for engagement event/artifact API routes | Secret-store value |
| `PHYND_CAMPAIGN_IMPORT_SECRET` | HMAC secret for the campaign import/send/export API routes | Secret-store value |
| `SELVA_WEBHOOK_SECRET` | HMAC secret for `POST /api/webhooks/selva` (dedicated per env) | Secret-store value |
| `PHYND_CRM_EVENTS_SECRET` | Shared HMAC secret for ecosystem CRM events | Secret-store value |
| `PHYND_CRM_LEAD_INTAKE_SECRET` | HMAC key for `/api/webhooks/lead-intake` only (Kalya bookings, site contact forms, Cotiza quote requests); not shared with other routes. Production: dedicated ExternalSecret `phynd-crm-lead-intake` (`secret/phynd-crm`, property `lead_intake_secret`), mounted optional on the web Deployment; must equal the three senders' value | Secret-store value |
| `PHYND_CONSENT_EVENTS_SECRET` | HMAC key for `/api/v1/consent/**` ([CONSENT_API.md](./CONSENT_API.md)); unset = those routes answer 503. Production: `phynd-crm-integration-secrets` (`secret/phynd-crm`, property `phynd_consent_events_secret`), mounted optional on the web Deployment | Secret-store value |
| `FEDERATION_API_TOKEN` | LEGACY static service-to-service token for Selva's tRPC and GraphQL calls (grants every `SERVICE_AUTH_SCOPES` scope). As of 2026-11-26 it is also the only credential the referral REST routes `/api/referrals/{code,apply,stats,convert}` accept (`apps/web/src/app/api/referrals/_lib/auth.ts`); unset, they answer 503. Product callers of the referral funnel need it until they move to machine tokens | Secret-store value |
| `FEDERATION_SERVICE_USER_ID` | Machine principal id for service token (default `service:selva`) | `service:selva` |
| `PHYND_CRM_MACHINE_TENANT_ID` | Tenant for Janua machine tokens; unset = machine tokens off ([MACHINE_AUTH.md](./MACHINE_AUTH.md)) | `madfam` |
| `PHYND_CRM_MACHINE_JANUA_ORG_ID` | Janua organization UUID a machine token's `org_id` must equal; unset = off | Janua org UUID |
| `PHYND_CRM_MACHINE_AUDIENCE` | Required `aud` on machine tokens | `phynd-crm` (default) |
| `PHYND_CRM_CENSUS_CONSUMER_ENABLED` | Worker: creator-census consumer (`madfam:census-events`) runs only when exactly `true` ([CENSUS_HANDOFF.md](./CENSUS_HANDOFF.md)) | `false` (default) |
| `PHYND_CRM_CENSUS_ORG_TENANTS` | Worker: allowlist `<janua_org_id>=<tenant_id>`, comma-separated; each tenant needs its own `DATABASE_URL_<TENANT>` (not `DATABASE_URL`), the default tenant is refused, an unlisted organization is skipped. Organization ids identify customers: secret store only, never plain env in this public repo | empty (default) |
| `PHYND_CRM_CENSUS_REDIS_URL` | Worker: the bus Redis for the census consumer, when it is not `REDIS_URL` | `REDIS_URL` |
| `PHYND_CRM_MCP_ENABLED` | Native MCP switch. `POST /mcp` is 404 unless the switch is exactly `true` and the MCP machine binding is complete ([NATIVE_MCP.md](./NATIVE_MCP.md)) | `false` (default) |
| `PHYND_CRM_MCP_TENANT_ID` | Dedicated MCP tenant. A tenant other than `madfam` requires `DATABASE_URL_<TENANT>` | Unset |
| `PHYND_CRM_MCP_JANUA_ORG_ID` | Dedicated Janua organization UUID that the MCP token's signed `org_id` must match | Unset |
| `PHYND_CRM_MCP_READ_CLIENTS` | Janua clients allowed to read over MCP, `client-id@org-id` comma-separated; empty or malformed = none | empty (default) |
| `PHYND_CRM_MCP_UNMASKED_CLIENTS` | MCP readers that get personal fields unmasked (owner exception); same format, each must also be a reader; empty, malformed or not a reader = every client masked | empty (default) |
| `LEADS_NOTIFY_EMAIL` | Who is emailed about a new lead from Avala, Nauta, Kalya, the site forms or Cotiza: one address or several, comma-separated; each gets a separate email and an entry that is not an address is ignored with a warning. Unset or empty: `NAUTA_LEADS_NOTIFY_EMAIL` (the older name, set in production). Neither: the lead is stored and a warning is logged | Unset |
| `PHYND_CRM_LEAD_ACK_ENABLED` | «Recibimos su solicitud» email to a person who sent an Avala or Nauta form asking to be contacted, only when exactly `true`. Never to a waitlist entry, a test lead or a suppressed address; one per contact and day. The owner rules the text before it is turned on; he approved it on 2026-12-20 | `false` (default); `"true"` in production since 2026-12-20 |
| `PHYND_CRM_LATER_VISITS_PRODUCTS` | Web: products whose visits after a form or sign-in join the person for 90 days ([AVALA_VISIT_EVENTS.md](./AVALA_VISIT_EVENTS.md)) | unset (none) |
| `PHYND_CRM_VISIT_TERMS` | Worker: `report` logs how many visits are past their term, `delete` deletes them, daily | unset (off) |
| `PHYND_CRM_LEAD_TIERS_ENABLED` | Lead tiers by rule on the leads list and the lead page, only when exactly `true`. Nothing is stored, so it can be turned off again | `false` (default) |
| `PHYND_CRM_DEFAULT_TASK_OWNER_ID` | Web and worker. CRM user id (`users.id`), or `janua:<subject>` for the CRM user linked to that Janua subject (`users.external_janua_id`), that owns tasks the system opens on a contact without owner (lead-intake follow-up, Dhanam failed payment); unset, empty or no such user = unassigned, warning `DEFAULT_TASK_OWNER_UNAVAILABLE`. It names a person's account, so production maps it from the dedicated ExternalSecret `phynd-crm-default-task-owner` (`secret/phynd-crm`, property `default_task_owner_id`), mounted optional; never plain env in this public repo | empty (default) |
| `PHYND_BOOTSTRAP_STAFF` | Staff bootstrap: comma-separated `<role>:sub:<janua-subject>` entries, subjects only (role `admin`, `manager`, `sales_rep` or `viewer`); remove an entry after its first sign-in; see [Staff access](#staff-access). Production: dedicated ExternalSecret `phynd-crm-staff-bootstrap` (`secret/phynd-crm`, property `bootstrap_staff`), mounted optional | empty (default) |
| `PHYND_BOOTSTRAP_ADMIN_SUBS` | Legacy form: comma-separated Janua subjects, each read as `admin:sub:<subject>` after `PHYND_BOOTSTRAP_STAFF` | empty (default) |
| `PHYND_ALLOW_UNLINKED_SIGNIN` | Break-glass: `true` lets a signed-in Janua account without a CRM user see the pages, with no roles (every role-gated action stays closed) | unset (default) |
| `PHYND_DEPLOYMENT_TIER` | Outbound guard tier (`staging` blocks outbound calls to production hosts) | `production` |
| `WORKER_HEALTH_PORT` | Worker health server port | `3001` |
| `SENTRY_DSN` | Optional worker Sentry DSN | `https://...` |
| `*_WEBHOOK_SECRET` | HMAC secrets for each provider | Unique per provider |

This list is illustrative, not exhaustive. Several production-only integrations
(additional partner API tokens, evidence/export write-back credentials,
environment-scoped overrides) are read from `process.env` at runtime by their
owning module but are intentionally not enumerated here. Those operational
secrets — names, values, and Vault/secret-store mounts — are provisioned via
the private `madfam-org/internal-devops` runbook; see the ops team for access.

**Safety**: `AUTH_BYPASS=true` is blocked in production by Zod validation. The seed script refuses to run when `NODE_ENV=production`.

Do not set `AUTH_URL` or `NEXTAUTH_URL` to an internal pod hostname in
production. The 2026-05-27 evidence note shows Auth.js provider metadata still
leaking an internal pod host in the currently deployed build. Source now
normalizes Auth.js route requests to a trusted public origin before handing them
to Auth.js; keep this as an open production gap until the fix is deployed and
the public signin/callback URLs are verified.

### Staff access

Signing in at Janua is not enough to use the CRM: the account must be linked to
a CRM user (`users.external_janua_id`), and that CRM user's `role` is the
session's only role (`admin`, `manager`, `sales_rep`, `viewer`). Roles in
Janua's tokens are ignored for authorization. `admin` alone manages users
(`users.*`) and removes suppressions. Only `admin` and `manager` set or change
a lead's owner and decide transfer requests; a `sales_rep` asks for a lead to
move and an admin or a manager approves or declines (they see pending requests
on Leads › Waiting longest); a `viewer` does neither. So a person who should
ask rather than assign holds `sales_rep`: with `manager` they can reassign any
lead. Details: [IDENTITY.md](./IDENTITY.md#staff-roles-come-from-the-crm-user).

Two ways to grant access:

1. **An admin uses the Users screen** (Settings → Users): create the user with
   a role and link it to the person's Janua subject, or change the role of an
   existing user. The change applies on the next request in that replica and
   within 30 seconds in the others.
2. **Bootstrap on first sign-in** (first admin, or a new environment): list the
   account's Janua subject in `PHYND_BOOTSTRAP_STAFF` as `<role>:sub:<subject>`,
   roll the web Deployment out, and have the person sign in once. Only subjects
   are accepted; an email entry is skipped with a warning, because Janua marks
   emails verified for SSO, SCIM and social sign-ups that an organization
   administrator controls. On a match for a subject with no CRM user, a CRM user
   is created with the role and linked to it (the session must carry an email;
   otherwise the refusal is logged once per 30 s). Logs carry the subject and
   role, never the email. A subject that already has a CRM user is left as it
   is: the Users screen is the source of truth.

   **Remove the entry after that first sign-in.** While it stays listed,
   unlinking or deleting that CRM user does not revoke access: the next request
   provisions it again.

The last CRM admin linked to a Janua identity cannot be demoted, unlinked or
deleted (conflict: make another user an admin first).

In production the bootstrap entries and `PHYND_CRM_DEFAULT_TASK_OWNER_ID` name
people's accounts, so they come from Vault (`secret/phynd-crm`, properties
`bootstrap_staff` and `default_task_owner_id`) through the dedicated optional
ExternalSecrets in `infra/k8s/production/phynd-crm-staff-access.yaml`, never
from the public manifest. After provisioning, wait for ESO to sync and roll the
web Deployment out (env is read at container start).

### Tenant resolution (2026-05-28)

- `crm.madfam.io` resolves to tenant `madfam`; `crm.phynd.app` / `phynd.app` resolve to `phynd`.
- `getDb(tenantId)` uses `DATABASE_URL` for `madfam` and `DATABASE_URL_<TENANT>` when set (e.g. `DATABASE_URL_PHYND`).
- See [`TENANT_DATABASE_STRATEGY.md`](./TENANT_DATABASE_STRATEGY.md) for pilot vs future commercial split.

## Deployment paths

Routine production movement is Enclii-first and GitOps-backed:

- `deploy-web.yml` and `deploy-worker.yml` build, sign, push, and write staging
  image digests.
- `promote-to-prod.yml` promotes staging digests to
  `infra/k8s/production/kustomization.yaml` after soak and smoke checks.
- Enclii `releases`, `deployments`, `observe`, and `junctions` are the preferred
  read surfaces for production status.

Docker Compose remains useful for standalone/local production-shape validation;
it is not the routine production path for `phynd.app`.

## Docker Build

### Using Docker Compose (standalone validation)

```bash
# Production deployment
docker compose -f docker/docker-compose.prod.yml up -d

# View logs
docker compose -f docker/docker-compose.prod.yml logs -f web
```

The production compose file starts:
- `web` — Next.js standalone app (port 3000)
- `worker` — BullMQ background job processor
- `postgres` — PostgreSQL 16 with health checks
- `redis` — Redis 7 with health checks

### Manual Docker Build

```bash
# Web app
docker build -f docker/Dockerfile.web -t phynd-web .

# Worker
docker build -f docker/Dockerfile.worker -t phynd-worker .
```

The `.dockerignore` excludes `.git`, `node_modules`, test files, coverage, and environment files from the build context.

## GitHub Deploy Workflows

`deploy-web.yml` and `deploy-worker.yml` build container images, push them to
GHCR, and commit the resulting image digest to
`infra/k8s/overlays/staging/kustomization.yaml`.

These workflows intentionally split tokens:

- Use the workflow-scoped `GITHUB_TOKEN` for checkout and same-repo staging
  digest commits.
- Use `secrets.MADFAM_BOT_PAT` for GHCR login because the existing org packages
  require package-scoped push access.

The jobs require:

- `permissions.contents: write`
- `permissions.packages: write`

Do not use the bot PAT for checkout/digest commits unless it is known to have
same-repo contents write. A package-capable PAT can publish the image and still
fail at the digest commit step if it lacks repo contents access.

Production image movement remains manual through `promote-to-prod.yml`.

## CI Build Notes

### CI status gate model

`CI` is now the canonical merge gate.

- `CI / PP5 Guardrails` (must pass first)
- `CI / NetworkPolicy port consistency`
- `CI / Lint & Typecheck`
- `CI / Unit Tests`
- `CI / Build`
- `CI / E2E Tests`

Branch protection should require the `CI` workflow (and the checks above) so merge
cannot bypass E2E. Keep `CI / E2E Tests` explicitly visible in your policy during rollout.

Reference branch protection commands (repo-admin only):

```bash
pnpm pp5:branch-protection-check
pnpm pp5:branch-protection-apply -- --repo madfam-org/phynd-crm --branch main
```

This repo also provides `node scripts/verify-ci-gates.mjs` (`pnpm ci:verify-gates`) for local/CI verification that the CI wiring remains intact.

Turbo runs in strict env mode. Runtime variables that CI, E2E, build, and
deploy tasks need are listed in `turbo.json` under `globalPassThroughEnv`.
Add new runtime-only env vars there when a task needs to read them without
making them cache hash inputs.

For a local production build, use a valid 16+ character `AUTH_SECRET` and force
`AUTH_BYPASS=false` if `.env.local` enables development auth bypass:

```bash
AUTH_BYPASS=false \
AUTH_SECRET=test-secret-123456 \
DATABASE_URL=postgresql://phynd:phynd@localhost:5432/phynd_crm \
REDIS_URL=redis://localhost:6379 \
NEXT_PUBLIC_APP_URL=http://localhost:3000 \
pnpm build
```

The E2E workflow installs Chromium through the web workspace because
`@playwright/test` is package-local:

```bash
pnpm --filter @phynd/web exec playwright install --with-deps chromium
```

It then runs the package-local Playwright script directly:

```bash
pnpm --filter @phynd/web test:e2e
```

Do not use the root `pnpm test:e2e` in CI while setting `AUTH_BYPASS=true`;
Turbo's root task depends on a production `next build`, and production config
correctly rejects auth bypass.

Playwright CI runs the app with development auth bypass enabled. Redirect-only
browser assertions must call `test.skip(process.env.AUTH_BYPASS === 'true', ...)`
or run in a separate no-bypass job. Dashboard E2E assertions should target
accessible labels or visible text, not generated component class names.

The web app lists `pino` as an app dependency because Next externalizes it for
standalone/server bundles through `serverExternalPackages`.

## Database Migrations

```bash
# Generate migrations from schema changes
pnpm db:generate

# Apply migrations
pnpm db:migrate

# Seed (development only — blocked in production)
pnpm db:seed
```

Migrations are stored in `packages/db/src/migrations/` and tracked by Drizzle Kit.

## Health Endpoint

`GET /api/health` returns
`{ status: 'ok', service: 'phynd-crm', version: '0.1.0' }` for Docker,
Kubernetes, and edge health checks.

## Security

### Headers
All responses include security headers configured in `apps/web/next.config.ts`:
- `X-Frame-Options: DENY` — prevents clickjacking
- `X-Content-Type-Options: nosniff` — prevents MIME sniffing
- `Strict-Transport-Security` — enforces HTTPS with preload
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-DNS-Prefetch-Control: on`
- `Permissions-Policy` — disables camera, microphone, geolocation

### Rate Limiting
- **tRPC API**: 200 requests/minute per IP via Redis sliding window
- **Webhooks**: 100 requests/minute per IP via Redis sliding window
- Both fail closed if Redis is unavailable (defense-in-depth, not sole control)
- See ADR-005 for design rationale

### Webhook Security
Provider webhook routes use HMAC verification and rate limiting. The original
six federation routes share the common handler; newer ecosystem receivers such
as Avala, CEQ, Coforma, Karafiel, RouteCraft, and engagement APIs use route-
specific handlers with the same fail-closed posture:
- Rate limiting (Redis sliding window)
- HMAC-SHA256 signature verification
- Timestamp validation (replay attack prevention)

## Monitoring

### Federation Health
The worker runs periodic health checks against all 6 providers. Results are persisted to the `health_snapshots` table and exposed via the `federation-health` tRPC router.

### Structured Logging
All services use `@phynd/logging` (pino) for structured JSON logging. Workers and webhook handlers log with contextual metadata.

## Architecture Notes

- **Tenant resolution**: Services accept an explicit tenant ID, then `auth.tenantId`, then `DEFAULT_TENANT_ID`; the default is `madfam`.
- **Federation and write paths**: Federation still avoids ETL, but the repo now includes write-side integrations for engagement events/artifacts, quote acceptance, payment reconciliation, production dispatch intent, referral rewards, and selected webhooks.
- **Feature flags**: 14 flags control feature availability. Enabled by default: `bidirectionalSync`, `leadScoring`, `multiTenancy`, `forjEnabled`, `visitorTracking`, `funnelManagement`, `analytics`, and `referralManagement`.
- **Circuit breakers**: Shared instances protect against cascade failures from provider downtime
