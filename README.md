# tvoMokaBE

NestJS API for the tvoMOKA multi-tenant shell (auth, RBAC, audit, platform). Customers, pipelines and deals are not in this API.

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
