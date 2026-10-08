import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Moves existing data into the tenant model.
 *
 * Every row that predates multi-tenancy belongs to the single organisation the
 * installation was already serving, so it is gathered into one company seeded
 * from `organization_settings`. A second, reserved company is created to hold
 * ROOT users: keeping platform accounts inside a company of their own is what
 * lets `users.company_id` be NOT NULL, which in turn keeps every RLS policy
 * free of a nullable special case.
 *
 * Rows deliberately left NULL:
 *  - `roles` / `role_permissions` — existing roles are the system roles, and
 *    NULL is what marks them as shared across tenants.
 *  - `menu_items` — the seeded menu is the platform default.
 *  - `audit_logs` with no actor — events attributable to no tenant.
 *
 * Idempotent throughout: it can be re-run after a partial failure, and each
 * UPDATE is filtered to rows that still need it.
 */
export class BackfillDefaultCompany1759303000000 implements MigrationInterface {
  name = 'BackfillDefaultCompany1759303000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The migration runs as the table owner, which FORCE ROW LEVEL SECURITY
    // would otherwise subject to the policies added in a later migration.
    // Without the bypass, the UPDATEs below would silently affect no rows.
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);

    // Name and branding come from the existing settings row so the tenant is
    // recognisable after the migration rather than generically "Default".
    // A scalar sub-select per column rather than a join: `organization_settings`
    // may legitimately be empty on a fresh database, and a join would then
    // produce no row at all instead of a company with sensible defaults.
    await queryRunner.query(`
      INSERT INTO "companies" ("name", "slug", "branding", "default_locale", "feature_flags")
      SELECT
        COALESCE((SELECT "name" FROM "organization_settings" ORDER BY "created_at" LIMIT 1), 'Default'),
        COALESCE(NULLIF((SELECT "slug" FROM "organization_settings" ORDER BY "created_at" LIMIT 1), ''), 'default'),
        COALESCE((SELECT "branding" FROM "organization_settings" ORDER BY "created_at" LIMIT 1), '{}'::jsonb),
        COALESCE((SELECT "default_locale" FROM "organization_settings" ORDER BY "created_at" LIMIT 1), 'en'),
        COALESCE((SELECT "feature_flags" FROM "organization_settings" ORDER BY "created_at" LIMIT 1), '{}'::jsonb)
      WHERE NOT EXISTS (SELECT 1 FROM "companies" WHERE "is_platform" = false)
    `);

    await queryRunner.query(`
      INSERT INTO "companies" ("name", "slug", "is_platform")
      SELECT 'Platform', '__platform__', true
      WHERE NOT EXISTS (SELECT 1 FROM "companies" WHERE "is_platform" = true)
    `);

    await queryRunner.query(`
      UPDATE "users" SET "company_id" = (
        SELECT "id" FROM "companies" WHERE "is_platform" = false
        ORDER BY "created_at" LIMIT 1
      ) WHERE "company_id" IS NULL
    `);

    // Derived from the owning user rather than assumed, so a database that
    // already had rows in an unexpected state converges correctly.
    for (const table of ['user_roles', 'refresh_tokens', 'auth_tokens']) {
      await queryRunner.query(`
        UPDATE "${table}" t SET "company_id" = u."company_id"
        FROM "users" u
        WHERE t."user_id" = u."id" AND t."company_id" IS NULL
      `);
    }

    // Audit rows are attributed through their actor; those without one are
    // platform events and stay NULL. Batched because this table grows without
    // bound and a single UPDATE over its whole history would hold a long lock.
    let updated = 0;
    do {
      const result: unknown = await queryRunner.query(`
        WITH batch AS (
          SELECT a."id", u."company_id"
          FROM "audit_logs" a
          JOIN "users" u ON u."id" = a."actor_user_id"
          WHERE a."company_id" IS NULL AND a."actor_user_id" IS NOT NULL
          LIMIT 10000
        )
        UPDATE "audit_logs" a SET "company_id" = batch."company_id"
        FROM batch WHERE a."id" = batch."id"
      `);
      updated = Array.isArray(result) ? ((result[1] as number) ?? 0) : 0;
    } while (updated > 0);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);
    for (const table of [
      'audit_logs',
      'auth_tokens',
      'refresh_tokens',
      'user_roles',
      'users',
    ]) {
      await queryRunner.query(`UPDATE "${table}" SET "company_id" = NULL`);
    }
    await queryRunner.query(`DELETE FROM "companies"`);
  }
}
