import { MigrationInterface, QueryRunner } from 'typeorm';
import { enableTenantRls } from '../database/rls.helper';

/**
 * Turns on row-level security.
 *
 * Everything before this migration made isolation correct in the application;
 * this makes it enforced by the database, so a query that forgets its tenant
 * filter returns nothing instead of another company's rows.
 *
 * Requires the runtime role created by `initdb/01-roles.sh` (or
 * `make db-bootstrap` on an existing volume). The migration checks for it and
 * stops with an explanation rather than appearing to succeed while leaving
 * policies that apply to nobody.
 */
const APP_ROLE = process.env.DB_APP_ROLE ?? 'tvomoka_app';

export class EnableRls1759307000000 implements MigrationInterface {
  name = 'EnableRls1759307000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const roles = (await queryRunner.query(
      `SELECT 1 FROM pg_roles WHERE rolname = $1`,
      [APP_ROLE],
    )) as unknown[];
    if (!roles.length) {
      throw new Error(
        `Database role "${APP_ROLE}" does not exist. Row-level security ` +
          'policies are granted to it, so enabling RLS without it would ' +
          'lock the application out. Run `make db-bootstrap` in tvoMokaSETUP ' +
          '(or recreate the postgres volume so initdb/01-roles.sh runs), ' +
          'then retry.',
      );
    }

    // `current_setting(..., true)` does not raise when the variable is unset:
    // it returns NULL, so an unset tenant matches no rows. A request that
    // reaches the database before the tenant guard therefore sees nothing,
    // which is the safe direction to fail in.
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS app`);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION app.current_company() RETURNS uuid
      LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('app.current_company_id', true), '')::uuid
      $$
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION app.is_bypass() RETURNS boolean
      LANGUAGE sql STABLE AS $$
        SELECT coalesce(current_setting('app.bypass_rls', true), 'off') = 'on'
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA app TO "${APP_ROLE}"`);

    // Strictly tenant-owned.
    for (const table of [
      'users',
      'user_roles',
      'refresh_tokens',
      'auth_tokens',
    ]) {
      await enableTenantRls(queryRunner, table);
    }

    // Hybrid: NULL means a platform-wide row, readable by all, writable by none.
    for (const table of ['roles', 'role_permissions', 'menu_items']) {
      await enableTenantRls(queryRunner, table, { allowGlobalRows: true });
    }

    // Append-only: a tenant may read and add audit rows, never rewrite them.
    // `AuditService.scrubUserPii` updates them for GDPR erasure and runs in a
    // system context, which the bypass clause admits.
    await enableTenantRls(queryRunner, 'audit_logs', {
      allowGlobalRows: true,
      appendOnly: true,
    });

    // The tenant root: a company sees only itself. Creating and deleting
    // companies is platform work and happens under bypass.
    await queryRunner.query(
      `ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(`ALTER TABLE "companies" FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_self" ON "companies"`,
    );
    await queryRunner.query(`
      CREATE POLICY "tenant_self" ON "companies" FOR SELECT
      USING (app.is_bypass() OR "id" = app.current_company())
    `);
    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_self_update" ON "companies"`,
    );
    await queryRunner.query(`
      CREATE POLICY "tenant_self_update" ON "companies" FOR UPDATE
      USING (app.is_bypass() OR "id" = app.current_company())
      WITH CHECK (app.is_bypass() OR "id" = app.current_company())
    `);

    // Creating and removing tenants is platform work, so these are reachable
    // only under bypass. Without explicit policies FORCE denies the commands
    // outright — including to company registration, which legitimately runs
    // in a system context.
    await queryRunner.query(
      `DROP POLICY IF EXISTS "platform_insert" ON "companies"`,
    );
    await queryRunner.query(`
      CREATE POLICY "platform_insert" ON "companies" FOR INSERT
      WITH CHECK (app.is_bypass())
    `);
    await queryRunner.query(
      `DROP POLICY IF EXISTS "platform_delete" ON "companies"`,
    );
    await queryRunner.query(`
      CREATE POLICY "platform_delete" ON "companies" FOR DELETE
      USING (app.is_bypass())
    `);

    // `permissions` is a catalogue seeded from code, identical for everyone.
    await queryRunner.query(`GRANT SELECT ON "permissions" TO "${APP_ROLE}"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'users',
      'user_roles',
      'refresh_tokens',
      'auth_tokens',
      'roles',
      'role_permissions',
      'menu_items',
      'audit_logs',
      'companies',
    ]) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" NO FORCE ROW LEVEL SECURITY`,
      );
      for (const policy of [
        'tenant_isolation',
        'tenant_select',
        'tenant_modify',
        'tenant_insert',
        'tenant_self',
        'tenant_self_update',
        'platform_insert',
        'platform_delete',
      ]) {
        await queryRunner.query(
          `DROP POLICY IF EXISTS "${policy}" ON "${table}"`,
        );
      }
    }
    await queryRunner.query(`DROP FUNCTION IF EXISTS app.is_bypass()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS app.current_company()`);
    await queryRunner.query(`DROP SCHEMA IF EXISTS app`);
  }
}
