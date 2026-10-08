import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import {
  GLOBAL_TABLES,
  HYBRID_TABLES,
  INDEX_EXCEPTIONS,
  TENANT_TABLES,
} from '../src/tenancy/tenant-tables.registry';

/**
 * Checks the live schema against the tenancy rules.
 *
 * Unit tests verify the registry is internally consistent; this verifies the
 * database actually matches it. It is the check that catches the table added
 * six months from now by someone who never read the tenancy documentation —
 * the failure mode a distributed boilerplate has to defend against, because
 * whoever hits it will not know the rules exist.
 */
describe('Tenancy conformance (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  const scoped = [...HYBRID_TABLES, ...TENANT_TABLES] as string[];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  /**
   * Runs first because every other assertion depends on it: a superuser or a
   * table owner without FORCE is exempt from RLS, so the checks below would
   * pass while proving nothing at all.
   */
  it('connects as a role that row-level security applies to', async () => {
    const rows = await dataSource.query<
      Array<{ rolsuper: boolean; rolbypassrls: boolean; current_user: string }>
    >(
      `SELECT r.rolsuper, r.rolbypassrls, current_user
       FROM pg_roles r WHERE r.rolname = current_user`,
    );
    const role = rows[0];
    expect(role).toBeDefined();

    if (role.rolsuper || role.rolbypassrls) {
      throw new Error(
        `The e2e connection uses "${role.current_user}", which bypasses RLS ` +
          '(superuser or BYPASSRLS). Every isolation assertion in this suite ' +
          'would pass vacuously. Point DB_USERNAME at the application role ' +
          'created by initdb/01-roles.sh.',
      );
    }
  });

  it('enables and forces RLS on every tenant-scoped table', async () => {
    const rows = await dataSource.query<
      Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>
    >(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class WHERE relkind = 'r' AND relname = ANY($1::text[])`,
      [scoped],
    );

    const missing = scoped.filter((table) => {
      const row = rows.find((r) => r.relname === table);
      return !row?.relrowsecurity || !row?.relforcerowsecurity;
    });
    expect(missing).toEqual([]);
  });

  it('defines at least one policy per RLS-enabled table', async () => {
    const rows = await dataSource.query<Array<{ tablename: string }>>(
      `SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public'`,
    );
    const withPolicies = new Set(rows.map((r) => r.tablename));
    const unprotected = scoped.filter((t) => !withPolicies.has(t));
    expect(unprotected).toEqual([]);
  });

  /**
   * The check that catches a future mistake rather than a present one: a new
   * table that is neither declared global nor carries a tenant column.
   */
  it('gives every non-global table a company_id', async () => {
    const rows = await dataSource.query<Array<{ table_name: string }>>(
      `SELECT c.relname AS table_name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind = 'r' AND n.nspname = 'public'
         AND NOT EXISTS (
           SELECT 1 FROM pg_attribute a
           WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND a.attnum > 0
         )`,
    );
    const known = new Set<string>(GLOBAL_TABLES);
    const unscoped = rows.map((r) => r.table_name).filter((t) => !known.has(t));

    if (unscoped.length) {
      throw new Error(
        `These tables have no company_id and are not declared global: ` +
          `${unscoped.join(', ')}. Add the column and a policy via ` +
          'enableTenantRls(), or list them in GLOBAL_TABLES with a reason.',
      );
    }
  });

  it('leads every index on a tenant table with company_id', async () => {
    const rows = await dataSource.query<
      Array<{ indexname: string; tablename: string; indexdef: string }>
    >(
      `SELECT indexname, tablename, indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [scoped],
    );

    const offenders = rows
      .filter((r) => !INDEX_EXCEPTIONS[r.indexname])
      .filter((r) => !r.indexname.endsWith('_pkey'))
      // Partial indexes on `company_id IS NULL` describe the global rows and
      // cannot lead with a column they constrain to a constant.
      .filter((r) => !r.indexdef.includes('WHERE (company_id IS NULL)'))
      .filter((r) => {
        const columns = r.indexdef.slice(r.indexdef.indexOf('(') + 1);
        return !columns.trimStart().startsWith('company_id');
      })
      .map((r) => `${r.tablename}.${r.indexname}`);

    expect(offenders).toEqual([]);
  });

  it('documents every index exception', () => {
    for (const [name, reason] of Object.entries(INDEX_EXCEPTIONS)) {
      expect(name.length).toBeGreaterThan(0);
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});
