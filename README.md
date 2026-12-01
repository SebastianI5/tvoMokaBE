# tvoMokaBE

NestJS API of **[tvoMOKA](https://github.com/SebastianI5/tvoMokaSETUP)**, a multi-tenant B2B SaaS foundation: authentication, RBAC, audit and platform administration. Customers, pipelines and deals are not in this API.

## What's inside

- NestJS 11, TypeORM, PostgreSQL with row-level security on a request-scoped tenant transaction
- JWT in httpOnly cookies, opaque refresh tokens with rotation and reuse detection
- RBAC with permission keys, CASL policies, origin-based CSRF guard
- Redis-backed rate limiting and BullMQ jobs (account purge, token cleanup)
- Audit log, GDPR deletion with PII scrubbing, committed OpenAPI contract checked in CI

Architecture and security notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Design decisions: [docs/adr](docs/adr).

## Setup

Clone this next to `tvoMokaFE` and `tvoMokaSETUP` (see the parent [README](https://github.com/SebastianI5/tvoMokaSETUP/blob/main/README.md)). Production on one host: [deploy/README.md](https://github.com/SebastianI5/tvoMokaSETUP/blob/main/deploy/README.md).

`openapi/openapi.json` is the committed contract. `npm run openapi:export` rewrites it, and CI fails if the result differs. Uploads use an in-memory adapter — replace `LocalStorageAdapter` before storing a file.

## Quick start

1. Start deps from sibling `tvoMokaSETUP`: `make deps`
2. `cp .env.example .env` (default DB port **5433**, Redis **6380** to avoid local conflicts)
3. `npm install`
4. `npm run migration:run && npm run seed`
5. `npm run start:dev` → http://localhost:3000 /docs

Seed owner: `owner@tvomoka.local` / `ChangeMe123!`

See `docs/ARCHITECTURE.md` and `docs/NEW_PRODUCT_CHECKLIST.md`.
