import { QueryRunner } from 'typeorm';

export interface TenantRlsOptions {
  /**
   * Rows with `company_id IS NULL` are visible to every tenant but writable
   * by none — platform defaults such as the system roles and the seeded menu.
   */
  allowGlobalRows?: boolean;
  /** Tenants may read and insert but never modify or delete (audit log). */
  appendOnly?: boolean;
}

/**
 * Applies the standard tenant isolation policy to a table.
 *
 * Every tenant table should be enabled through this helper rather than with
 * hand-written SQL, so that policies cannot drift apart table by table — the
 * kind of divergence nobody notices until one table is missing a WITH CHECK
 * and rows can be written into another tenant.
 *
 * FORCE is deliberate: without it, the policies would not apply to whoever
 * owns the table, and an operator who points the application at the owning
 * role — an easy mistake when adopting this boilerplate — would silently lose
 * all isolation. With FORCE, that misconfiguration stays safe.
 *
 * Policies are granted to PUBLIC rather than to the application role alone.
 * Under FORCE, a table with no policy applicable to the current role denies
 * everything, so restricting them to one role would lock the owner out of its
 * own tables — including the data migrations that have to run as the owner.
 * The bypass clause, not the grantee, is what distinguishes privileged work.
 */
export async function enableTenantRls(
  queryRunner: QueryRunner,
  table: string,
  options: TenantRlsOptions = {},
): Promise<void> {
  const { allowGlobalRows = false, appendOnly = false } = options;

  await queryRunner.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
  await queryRunner.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);

  for (const name of [
    'tenant_isolation',
    'tenant_select',
    'tenant_modify',
    'tenant_insert',
  ]) {
    await queryRunner.query(`DROP POLICY IF EXISTS "${name}" ON "${table}"`);
  }

  const owned = `"company_id" = app.current_company()`;
  const readable = allowGlobalRows
    ? `(${owned} OR "company_id" IS NULL)`
    : owned;

  if (appendOnly) {
    // Read own rows, append new ones, never rewrite history.
    await queryRunner.query(`
      CREATE POLICY "tenant_select" ON "${table}" FOR SELECT 
      USING (app.is_bypass() OR ${readable})
    `);
    await queryRunner.query(`
      CREATE POLICY "tenant_insert" ON "${table}" FOR INSERT 
      WITH CHECK (app.is_bypass() OR ${readable})
    `);
    return;
  }

  if (allowGlobalRows) {
    // Split policies: global rows are readable by everyone and writable by
    // nobody, which makes the system roles and default menu immutable from
    // any tenant at the database level rather than by convention.
    await queryRunner.query(`
      CREATE POLICY "tenant_select" ON "${table}" FOR SELECT 
      USING (app.is_bypass() OR ${readable})
    `);
    await queryRunner.query(`
      CREATE POLICY "tenant_modify" ON "${table}" FOR ALL 
      USING (app.is_bypass() OR ${owned})
      WITH CHECK (app.is_bypass() OR ${owned})
    `);
    return;
  }

  // WITH CHECK as well as USING: without it a row could be updated so that it
  // belongs to another tenant, which USING alone does not prevent.
  await queryRunner.query(`
    CREATE POLICY "tenant_isolation" ON "${table}" FOR ALL 
    USING (app.is_bypass() OR ${owned})
    WITH CHECK (app.is_bypass() OR ${owned})
  `);
}
