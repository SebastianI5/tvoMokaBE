# ADR 0005 — Platform administration area

## Status

Accepted

## Context

[ADR 0004](0004-multi-tenancy.md) introduced the ROOT role and the
`platform:*` capabilities, but nothing used them: there was no way for whoever
operates the platform to see the tenants, onboard a customer, or cut off one
that must stop using the service.

## Decision

**A separate area, `/platform`, with its own chrome.** Not extra items inside
the tenant shell. An operator there belongs to no company, and rendering one
tenant's name and colours while they act across all of them is how somebody
ends up suspending the wrong customer. The platform shell shows a fixed dark
bar and a "Platform" badge, and deliberately does not read `WorkspaceStore`.

**Access is by role, not by permission.** `PlatformGuard` requires the ROOT
role itself. A tenant can create custom roles, and although `platform:*` keys
are rejected there, requiring the role means a future gap in permission
assignment still cannot reach these endpoints.

**Refusal is 404, not 403.** To a tenant administrator, and to the frontend's
`rootGuard`, the platform area simply does not exist. A "forbidden" page would
confirm it does.

**Every state-changing call is audited, blanket.** `PlatformAuditInterceptor`
records each non-GET request to `/platform/*` with `company_id = NULL`, rather
than relying on a decorator per endpoint — an audit entry that depends on
someone remembering it is the one that will be missing from the action anybody
cares about.

Reads are **not** recorded. They would be worth knowing, but GET requests run
in a read-only transaction and writing from one raises `25006`; relaxing that
to log reads would give up a real safeguard on every read path in the
application. Read tracing belongs in the access log.

**Suspension is enforced in `TenantGuard`.** Setting a status column changes
nothing on its own, so the guard refuses any request whose company is not
ACTIVE. The check runs *after* the tenant is applied: the `companies` policy
only exposes a company to itself, so reading it earlier returns nothing and
every request would be refused as "company not found".

**Login is shared, the landing page is not.** One `/login`; a ROOT is sent to
`/platform/companies` and everybody else to `/app/dashboard`. A separate login
page would add a surface to maintain without adding security — same endpoint,
same credentials.

**Account management is explicit, not impersonation.** A platform operator
can create a user inside a tenant, change its status and change its roles,
through routes nested under the company (`/platform/companies/:id/users`).
Each action names the tenant in the path, the audit entry and the permission
check.

These reuse `UsersService` after entering the target tenant, rather than
reimplementing account handling. That is the point: the rules a company's own
administrator is held to — the last-owner check, role validity, the
self-modification guard — apply unchanged, instead of existing in a second
copy that drifts.

Two roles are refused from here. OWNER, because ownership transfer has its own
last-owner rules and a platform shortcut around them would defeat what they
protect; and ROOT, because no API path may ever grant it.

**No impersonation in this release.** It is the most dangerous capability a
backoffice can have, and it needs a permanent banner, a session that expires,
and per-request audit before it is safe to build. The consequence is real and
worth stating: an operator diagnosing a customer's problem sees accounts and
metadata, not the customer's business data.

**`/platform/*` is excluded from `openapi.json`** via `@ApiExcludeController`.
That document is the contract the tenant frontend is generated against, and
these routes are not part of it.

## The default ROOT account

`npm run seed` creates `root@tvomoka.com`, so a fresh clone has a working
platform account rather than a feature nobody can reach. The credentials are
published with the boilerplate, which makes them known to everyone who
downloads it — the same exposure as a device shipped with `admin/admin`.

Two things contain that. The seed refuses to create the default account under
`NODE_ENV=production`, naming the variables to set instead; and it is
idempotent on email, so re-seeding never resets a password that has since been
changed. Development keeps a ready account, and reaching production with the
published one takes a deliberate act rather than an oversight.

## Consequences

- A company with any audit history **cannot be deleted**. `audit_logs` is
  append-only at the database level — only SELECT and INSERT policies, and
  FORCE means not even a bypass can delete or reassign a row — and the foreign
  key is ON DELETE RESTRICT. Tenant teardown therefore needs a deliberate,
  audited procedure that has not been built; suspension is what exists today.
- A failure in the audit write must not fail the action it was recording, so
  `PlatformAuditInterceptor` swallows and logs its own errors.
- `main.ts` now installs `unhandledRejection` / `uncaughtException` handlers.
  Node terminates the process on an unhandled rejection, so a failed
  background write — an audit entry, a queued callback — would otherwise take
  the whole API down. This surfaced during development as exactly that.
- `/platform/**` is client-rendered only. `rootGuard` denies on the server, so
  any server-rendered platform HTML would be a redirect the browser undoes.
