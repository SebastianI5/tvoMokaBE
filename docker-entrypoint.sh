#!/bin/sh
set -e

# Migrations run as the schema owner; the API process below connects as the
# application role, which has no BYPASSRLS so row-level security applies to
# it. data-source.js prefers DB_MIGRATION_* and falls back to DB_* when a
# deployment uses a single role.
echo "Running database migrations..."
node ./node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js

if [ "${SEED_ON_BOOT:-false}" = "true" ]; then
  DEFAULT_PW='ChangeMe123!'
  OWNER_PW="${SEED_OWNER_PASSWORD:-$DEFAULT_PW}"
  if [ "$OWNER_PW" = "$DEFAULT_PW" ] && [ "${NODE_ENV:-}" = "production" ]; then
    echo "ERROR: SEED_ON_BOOT=true with default SEED_OWNER_PASSWORD under NODE_ENV=production."
    echo "Set a strong SEED_OWNER_PASSWORD in .env, recreate the api container once, then set SEED_ON_BOOT=false."
    echo "Alternatively: SEED_ON_BOOT=false and run 'make seed' from tvoMokaSETUP (host-dev needs ../tvoMokaBE/.env)."
    exit 1
  fi
  echo "Running database seed (SEED_ON_BOOT=true)..."
  node -r dotenv/config dist/database/seed.js || node dist/database/seed.js
fi

echo "Starting API..."
exec node dist/main.js
