# Checklist — new product from tvoMOKA

1. Clone sibling repos: `tvoMokaBE`, `tvoMokaFE`, `tvoMokaSETUP`
2. `cd tvoMokaSETUP && cp .env.example .env && make deps`
3. Configure BE `.env` (secrets, CORS, mail, public URL). Copy `.env.example`
   rather than writing it by hand: `DB_USERNAME` must be the **app** role
   (`tvomoka_app`, `NOBYPASSRLS`) and `DB_MIGRATION_USERNAME` the **owner**
   role. Pointing `DB_USERNAME` at the bootstrap superuser disables every
   tenant policy; the API refuses to start in that configuration
   (`RlsPreflightService`), which is the only reason it is not silent.
4. `cd tvoMokaSETUP && make db-bootstrap` (creates the owner/app database
   roles; only needed when the postgres volume already existed)
5. `npm run migration:run && npm run seed` in BE. Both read
   `DB_MIGRATION_USERNAME` and connect as the schema owner; the API itself
   connects as the app role, so no per-command overrides are needed.
6. The platform account comes from `npm run seed` (`root@tvomoka.com` /
   `123QWEasd!` by default). **Change it before any shared environment** —
   these credentials ship with the boilerplate, and a ROOT account reads every
   tenant. Set `SEED_ROOT_EMAIL` and `SEED_ROOT_PASSWORD`; under
   `NODE_ENV=production` the seed refuses the defaults outright.
7. Rename branding in org settings / FE theme preset. `SEED_ORG_NAME` names the
   first workspace on the initial seed.
8. Replace `LocalStorageAdapter` (`src/storage/storage.service.ts`) with a real
   adapter (S3/GCS) before shipping anything that uploads a file. It keeps
   objects in memory, so uploads do not survive a restart.
9. Add product modules (entity + controller + FE feature + permission keys)
   - **Every new table needs a tenant.** Add `company_id`, declare the table in
     `src/tenancy/tenant-tables.registry.ts`, and enable policies with
     `enableTenantRls()` in the migration. The conformance e2e test fails if you
     forget — that is what it is for.
   - **Resolve repositories from `TenantContextService`, never by injection.**
     An injected repository uses a different pooled connection, where the
     tenant was never set: reads return nothing and writes fail the RLS check.
     Extend `TenantRepository` or use `tenantContext.manager()`.
   - List endpoints: extend `PaginationQueryDto`, call `paginate()` with a sort
     whitelist, and index every filter with `company_id` first (ADR 0003, 0004)
   - New audit actions: add them to `audit-actions.catalog.ts` and mirror in FE
10. Mirror new permission keys in FE `permissions.catalog.ts`
11. Update menu seed / admin menu UI
12. Point production deploy overlays in `tvoMokaSETUP/deploy/`
13. Platform area (`/platform`, ROOT only): add endpoints to
    `PlatformController` — they are audited and hidden from OpenAPI by the
    class decorators, so nothing extra is needed per route
