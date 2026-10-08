# ADR 0004 — Multi-tenancy with company_id and Postgres RLS

## Status

Accepted

## Context

The boilerplate served a single organisation: `organization_settings` held one
row, users and roles were global, and no table carried a tenant. It needs to
host many companies, each registering itself and administering its own
accounts, and it is distributed to other developers to build their SaaS on —
so isolation cannot depend on every future contributor remembering to filter
by tenant.

## Decision

**One user belongs to exactly one company.** `users.company_id` is NOT NULL.
No membership table, no tenant switcher.

**Isolation is enforced twice.** Every tenant table carries `company_id`;
services filter on it explicitly, and Postgres row-level security enforces it
independently. The application filter is not redundant: without it the planner
loses the composite indexes, and a cross-tenant lookup returns `undefined`
instead of raising, so the service cannot distinguish a genuine miss from a
misrouted query. RLS is what makes a forgotten filter safe rather than silent.

**The request owns a transaction.** `SET LOCAL`-style settings are
transaction-scoped, which is what makes them safe behind a connection pool: a
session-level setting would leak the tenant into whichever request borrowed
that connection next. `TenantTransactionMiddleware` opens the transaction;
`TenantGuard` sets the tenant once the JWT has been decoded, because guards run
after middleware and decoding the token twice would risk the two copies
diverging.

The tenant is applied with `set_config('app.current_company_id', $1, true)`
rather than `SET LOCAL`: the latter is a utility statement and cannot take bind
parameters, so the value would have to be interpolated into SQL text.

**`FORCE ROW LEVEL SECURITY` everywhere, policies granted to PUBLIC.** FORCE
means the policies apply even to the table owner, so pointing the application
at the owning role — an easy mistake when adopting this boilerplate — stays
safe instead of silently disabling isolation. Policies are granted to PUBLIC
because under FORCE a role with no applicable policy is denied everything,
which would lock the owner out of its own data migrations. The bypass clause,
not the grantee, is what distinguishes privileged work.

**Three database roles.** The bootstrap superuser creates `*_owner` (owns the
schema, runs migrations and seeds) and `*_app` (runtime, `NOBYPASSRLS`, owns
nothing). Created by `initdb/01-roles.sh`, or `make db-bootstrap` on a volume
that already exists.

**Roles are hybrid.** `roles.company_id IS NULL` marks a system role shared by
every tenant; a value marks a company's own. Two *partial* unique indexes
rather than one composite, because `UNIQUE(company_id, code)` would permit
several system roles sharing a code — NULL is never equal to NULL in SQL.
`menu_items` and `audit_logs` follow the same pattern.

**ROOT is separate from OWNER.** OWNER used to carry every permission; under
multi-tenancy that would hand each company owner the keys to the platform. It
now carries every *tenant* permission, and the new ROOT role carries the
`platform:*` capabilities as well. ROOT is created only by `npm run seed:root`;
no API path assigns it, and `platform:*` keys are filtered out of the permission
listing so a company admin never learns they exist.

**ROOT users live in a reserved platform company** (`is_platform = true`,
enforced unique by a partial index). This keeps `users.company_id` NOT NULL and
spares every policy a nullable special case.

**Crossing tenant boundaries is a closed set.** `SystemContextService` is the
only place permitted to bypass RLS, with seven declared reasons. Adding one is
a visible change to a shared file. Callers read the minimum needed to discover
the tenant, then continue inside it via `TenantContext.enterCompany`.

### Email is globally unique

`users.email` is unique per company **and** globally. Login resolves an account
before any tenant is known, so a globally unique email is what keeps `/login`
taking nothing but an email and a password. The alternative — a tenant slug or
a subdomain in the login flow — was rejected as a worse trade for the chosen
one-user-one-company model.

The cost: one person cannot hold accounts in two companies under the same
address. This is reversible — drop `uq_users_email_global` and introduce the
tenant into the login flow — but anyone building on this boilerplate should
decide before relying on it.

## Consequences

- Each in-flight request holds a pooled connection for its transaction, so
  `DB_POOL_MAX` is effectively the API's concurrency ceiling.
- Any code reaching the database outside a request, such as a queue processor,
  must establish a context explicitly or see no rows.
- A repository obtained by injection rather than from the tenant context uses a
  different connection, where the tenant was never set. This fails as an empty
  result or an RLS violation, not as a clear error, and was the single most
  common mistake during the migration.
- `test/tenancy-conformance.e2e-spec.ts` checks the live schema against
  `tenant-tables.registry.ts` and fails on a table added without a tenant
  column or a policy. Its first assertion verifies the test connection is
  itself subject to RLS — without that, every other assertion would pass
  vacuously.
- `RlsPreflightService` re-checks the same thing at boot, against the runtime
  connection, and refuses to start when it fails. The conformance suite is not
  enough on its own: it pins `DB_USERNAME` to the application role in
  `test/vitest-setup.ts`, so a deployment's `.env` can point at a superuser
  while the whole suite stays green. That is not hypothetical — this
  repository's own `.env`, its CI workflow and the `apps` Compose profile all
  connected as the bootstrap superuser, so local development, CI and the
  containerised stack each ran with every policy inert while the isolation
  tests passed. A misconfigured deployment that fails to start is recoverable
  in minutes; one that starts and serves tenants each other's rows is not.
