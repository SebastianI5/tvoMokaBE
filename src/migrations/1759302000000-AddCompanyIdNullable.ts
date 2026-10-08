import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the tenant discriminator to every table that will be scoped, still
 * nullable and still unused by application code.
 *
 * Splitting "add the column" from "backfill it" and from "make it NOT NULL"
 * keeps each step independently reversible. Adding a nullable column with no
 * default is a catalog-only change in PostgreSQL 11+, so this does not rewrite
 * the tables and does not hold a long lock.
 *
 * Three groups of tables:
 *
 *  - Strictly tenant-owned (`users`, `user_roles`, `refresh_tokens`,
 *    `auth_tokens`): will become NOT NULL.
 *  - Hybrid (`roles`, `menu_items`, `audit_logs`): NULL keeps its meaning
 *    permanently — a system role, a platform-default menu entry, or a
 *    platform-level audit event that belongs to no tenant.
 *  - `role_permissions` carries a denormalised copy of `roles.company_id` so
 *    its RLS policy does not have to join a table that is itself filtered by
 *    a policy.
 *
 * `refresh_tokens`, `auth_tokens` and `user_roles` denormalise the column from
 * `users` rather than deriving it: they are read on hot paths (every token
 * refresh) and, critically, `refresh_tokens` and `auth_tokens` are looked up
 * by `token_hash` before the tenant is known, so the value has to be on the
 * row itself.
 *
 * ON DELETE RESTRICT throughout: deleting a company must go through an
 * explicit, audited teardown, never cascade silently from a stray delete.
 */
const TENANT_TABLES = [
  'users',
  'user_roles',
  'refresh_tokens',
  'auth_tokens',
  'roles',
  'menu_items',
  'audit_logs',
  'role_permissions',
] as const;

export class AddCompanyIdNullable1759302000000 implements MigrationInterface {
  name = 'AddCompanyIdNullable1759302000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TENANT_TABLES) {
      await queryRunner.query(`
        ALTER TABLE "${table}"
        ADD COLUMN IF NOT EXISTS "company_id" uuid
      `);
      // ADD CONSTRAINT has no IF NOT EXISTS form, so guard it explicitly to
      // keep the migration re-runnable alongside ADD COLUMN IF NOT EXISTS.
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'fk_${table}_company'
          ) THEN
            ALTER TABLE "${table}"
            ADD CONSTRAINT "fk_${table}_company"
            FOREIGN KEY ("company_id") REFERENCES "companies"("id")
            ON DELETE RESTRICT;
          END IF;
        END $$
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...TENANT_TABLES].reverse()) {
      await queryRunner.query(`
        ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "fk_${table}_company"
      `);
      await queryRunner.query(`
        ALTER TABLE "${table}" DROP COLUMN IF EXISTS "company_id"
      `);
    }
  }
}
