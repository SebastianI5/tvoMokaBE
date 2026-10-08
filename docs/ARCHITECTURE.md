# tvoMokaBE Architecture

Multi-tenant white-label NestJS API for the tvoMOKA CRM boilerplate.

Every company is a tenant: it registers itself, receives an OWNER account, and
administers its own users and roles. Isolation is enforced both in the services
and by Postgres row-level security — see [ADR 0004](adr/0004-multi-tenancy.md),
which is worth reading before adding any table.

Above the tenants sits a platform area at `/platform`, reachable only by ROOT:
it lists and onboards companies, suspends them, and reads the audit log across
every tenant. See [ADR 0005](adr/0005-platform-administration.md).

## Stack

- NestJS 11 + TypeORM + PostgreSQL
- Passport JWT (httpOnly cookies) + opaque refresh token rotation with reuse detection
- Postgres row-level security, with a request-scoped transaction carrying the tenant
- RBAC (roles ↔ permissions) + CASL `PoliciesGuard` + `PermissionsGuard`
- BullMQ (Redis) for account purge jobs (hourly) and auth token cleanup (daily)
- Mail via SMTP (Mailpit in local SETUP)
- OpenAPI at `/docs` in non-production (opt-in via `ENABLE_SWAGGER=true` in production)

## Security notes

- Password policy (register / reset): 10–128 characters, at least one letter and one digit (`@IsStrongPassword()` on DTOs, `src/auth/password.policy.ts`).
- Login always returns `Invalid credentials` (no account-state enumeration).
- Registration sends verification mail in a try/catch — SMTP failure is logged; user remains and can use resend-verification.
- Auth cookies use `SameSite=lax`, and `CsrfGuard` (`src/common/guards/csrf.guard.ts`) additionally rejects any state-changing request whose `Origin` is not in `CORS_ORIGIN`. `SameSite=lax` alone was treated as sufficient here, which it is not: it does nothing about a subdomain an attacker controls, it is relaxed for top-level navigations, and it silently stops applying if the cookie is ever moved to `SameSite=None` for a cross-site frontend. The guard runs before authentication, so a forged request is refused on its origin rather than having its cookie honoured first. Requests with no `Origin` header (server-to-server, curl, mobile clients) are allowed — CSRF depends on a browser attaching a cookie silently.
- Rate limiting is backed by Redis (`RedisThrottlerStorage`), not the default in-memory store. In-memory counters are per-process, so with N replicas every limit is effectively N× larger and a deploy resets an attacker's count — which would have made the 10/minute limit on `/auth/login` decorative in any real deployment. On a Redis outage the limiter fails open and logs, so an outage degrades rate limiting rather than taking down authentication.
- Access cookie `maxAge` follows `JWT_ACCESS_TTL` (parsed to ms; fallback 15m).
- One-time auth tokens are consumed inside a DB transaction with row lock.
- Email verify cannot activate `DISABLED` or `PENDING_DELETION` users; disabling a user revokes refresh sessions and burns unused auth tokens.
- `REGISTRATION_ENABLED=false` returns the usual registration success message without creating an account (anti-enumeration).
- OWNER role assignment/revocation is restricted; last OWNER cannot be removed or self-deleted.
- User APIs return `toPublic()` (never `passwordHash`).
- `GET /health` is liveness only; `GET /health/ready` checks DB + Redis. When `HEALTH_READY_TOKEN` is set, callers must send matching `x-health-token` (leave unset locally so Docker healthchecks keep working; set in production).
- GDPR deletion: email-only cancel token; audit PII scrubbed before purge.
- Weak JWT secrets are rejected in production unless `ALLOW_WEAK_SECRETS=true` (local smoke only).
- Default seed password `ChangeMe123!` is refused when `NODE_ENV=production`.
- Redis: optional `REDIS_PASSWORD` and `REDIS_TLS=true` (TLS object for ioredis/BullMQ and `/health/ready`).
- `TRUST_PROXY`: optional number or bool (`1`, `true`); when unset, production trusts one proxy hop (Express `trust proxy`).
- BullMQ daily job deletes `auth_tokens` with `expires_at` before retention cutoff and stale `refresh_tokens` (expired or revoked), default retention `TOKEN_CLEANUP_RETENTION_DAYS=7`.
- Settings PATCH writes audit `settings.updated`.

## Production start

Docker entrypoint runs migrations then `node dist/main.js`. On a host without Docker:

```bash
npm run build
npm run start:prod:migrate
```

(`start:prod` skips migrations — use only when migrations were applied separately.)

## OpenAPI

Checked-in `openapi/openapi.json` is the FE contract snapshot. Regenerate when API changes (requires running DB + Redis):

```bash
npm run openapi:export
```

With `ENABLE_SWAGGER=true`, a running app also writes `openapi/openapi.json` at boot (non-fatal if write fails in production).

## Pagination

List endpoints return `{ data, meta }` and share `common/pagination` (ADR 0003).

- `PaginationQueryDto` — `page` (default 1), `limit` (default 25, **max 100**),
  `sort`, `order`, `search`. Each resource extends it to declare its filters:
  the global `ValidationPipe` uses `forbidNonWhitelisted`, so an undeclared
  query parameter returns 400.
- `paginate(qb, query, { sortMap, defaultSort, distinct })` applies sorting,
  LIMIT/OFFSET and counting. **`sortMap` is a whitelist** — `?sort=` is resolved
  through it and never interpolated into SQL. The primary key is added as a
  tie-breaker so pages stay stable.
- `distinct: true` is required whenever the query joins a to-many relation
  (e.g. users ↔ roles), otherwise `total` counts joined rows instead of records.
- `GET /users` filters: `status`, `role`, `emailVerified`; search over email and
  names. The role filter uses `EXISTS` rather than constraining the joined
  alias, so a filtered user still lists all of their roles.
- `GET /audit` filters: `action` (validated against the catalog), `actorUserId`,
  `resourceType`, `from`/`to`.

Indexes backing these filters live in migration `1758572000000-PaginationIndexes`.
A new filter needs a matching index.

## Audit actions

`audit/audit-actions.catalog.ts` is the source of truth for `audit_logs.action`,
mirrored by the FE. `AuditService.log()` takes the typed `AuditAction`, so an
unknown key is a compile error. `GET /audit/actions` exposes the catalog for the
filter dropdown.

`LEGACY_AUDIT_ACTIONS` holds keys written by earlier versions (`user.purged`,
superseded by `users.purged`). They stay filterable and stored rows are left
untouched: an audit trail is evidence, so it is not rewritten retroactively.

## Modules

Auth, Users, Rbac, Menus, Settings, Mail, Queue, Audit, Health, Storage (adapter stub).

## Local

Deps come from sibling `tvoMokaSETUP` (`make deps`). Then:

```bash
cp .env.example .env
npm run migration:run
npm run seed
npm run start:dev
```

## Testing

- Unit: `npm test` (Jest) — policy, TTL, RBAC helpers.
- E2E: `npm run test:e2e` (Vitest + SWC) — Nest/`@nestjs/typeorm` are ESM; requires Postgres + Redis (CI spins services). Covers health, login anti-enumeration, register + password policy.

## Contracts

Permission keys live in `src/rbac/permissions.catalog.ts` (source of truth). FE mirrors the same file.
