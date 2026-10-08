# tvoMokaBE

NestJS API for the tvoMOKA enterprise CRM boilerplate.

## Quick start

1. Start deps from sibling `tvoMokaSETUP`: `make deps`
2. `cp .env.example .env` (default DB port **5433**, Redis **6380** to avoid local conflicts)
3. `npm install`
4. `npm run migration:run && npm run seed`
5. `npm run start:dev` → http://localhost:3000 /docs

Seed owner: `owner@tvomoka.local` / `ChangeMe123!`

See `docs/ARCHITECTURE.md` and `docs/NEW_PRODUCT_CHECKLIST.md`.
