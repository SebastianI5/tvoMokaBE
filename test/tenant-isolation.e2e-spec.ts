import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';

/**
 * Proves that row-level security, not merely the application, enforces
 * isolation.
 *
 * Every assertion here deliberately bypasses the service layer and issues raw
 * SQL as the application role. That is the point: the application could be
 * rewritten tomorrow, but these guarantees must hold regardless — they are
 * what distinguishes real defence in depth from decorative policies.
 */
describe('Tenant isolation via RLS (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let companyA: string;
  let companyB: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    ds = app.get(DataSource);

    // Fixtures are created under bypass, which is the only way to write rows
    // for two different tenants from one connection.
    await ds.transaction(async (m) => {
      await m.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
      const rows = await m.query<Array<{ id: string }>>(
        `INSERT INTO companies (name, slug) VALUES
           ('Isolation A', $1), ('Isolation B', $2)
         RETURNING id`,
        [`iso-a-${Date.now()}`, `iso-b-${Date.now()}`],
      );
      companyA = rows[0].id;
      companyB = rows[1].id;

      for (const [company, email] of [
        [companyA, `a-${Date.now()}@iso.test`],
        [companyB, `b-${Date.now()}@iso.test`],
      ]) {
        await m.query(
          `INSERT INTO users (company_id, email, password_hash, status, email_verified)
           VALUES ($1, $2, 'x', 'ACTIVE', true)`,
          [company, email],
        );
      }
    });
  });

  afterAll(async () => {
    if (ds?.isInitialized) {
      await ds.transaction(async (m) => {
        await m.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
        await m.query(`DELETE FROM users WHERE company_id = ANY($1::uuid[])`, [
          [companyA, companyB],
        ]);
        await m.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [
          [companyA, companyB],
        ]);
      });
    }
    await app?.close();
  });

  /** Runs the callback with a tenant set, as a request would. */
  const asTenant = <T>(
    companyId: string,
    fn: (m: DataSource['manager']) => Promise<T>,
  ): Promise<T> =>
    ds.transaction(async (m) => {
      await m.query(`SELECT set_config('app.current_company_id', $1, true)`, [
        companyId,
      ]);
      return fn(m);
    });

  it('hides other tenants rows from an unfiltered query', async () => {
    // No WHERE clause at all: whatever comes back is what RLS permits.
    const rows = await asTenant(companyA, (m) =>
      m.query<Array<{ company_id: string }>>(`SELECT company_id FROM users`),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.company_id === companyA)).toBe(true);
  });

  it('returns nothing when no tenant is set', async () => {
    // The fail-safe direction: a bug yields an empty result, never every row.
    const rows = await ds.transaction((m) =>
      m.query<unknown[]>(`SELECT id FROM users`),
    );
    expect(rows).toHaveLength(0);
  });

  it('refuses an insert into another tenant', async () => {
    await expect(
      asTenant(companyA, (m) =>
        m.query(
          `INSERT INTO users (company_id, email, password_hash)
           VALUES ($1, $2, 'x')`,
          [companyB, `cross-${Date.now()}@iso.test`],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('refuses moving a row to another tenant', async () => {
    await expect(
      asTenant(companyA, (m) =>
        m.query(`UPDATE users SET company_id = $1 WHERE company_id = $2`, [
          companyB,
          companyA,
        ]),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('shows a tenant only its own company row', async () => {
    const rows = await asTenant(companyA, (m) =>
      m.query<Array<{ id: string }>>(`SELECT id FROM companies`),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(companyA);
  });

  it('leaves system roles readable but unwritable', async () => {
    const visible = await asTenant(companyA, (m) =>
      m.query<unknown[]>(`SELECT id FROM roles WHERE company_id IS NULL`),
    );
    expect(visible.length).toBeGreaterThan(0);

    // Affects no rows rather than raising: the policy makes them invisible to
    // the write, which is the same protection by a quieter route.
    const result: unknown = await asTenant(companyA, (m) =>
      m.query(`UPDATE roles SET name = 'tampered' WHERE company_id IS NULL`),
    );
    expect((result as [unknown[], number])[1]).toBe(0);
  });

  it('keeps the audit log append-only for a tenant', async () => {
    const deleted: unknown = await asTenant(companyA, (m) =>
      m.query(`DELETE FROM audit_logs`),
    );
    expect((deleted as [unknown[], number])[1]).toBe(0);
  });

  it('does not leak the tenant setting between transactions', async () => {
    await asTenant(companyA, (m) => m.query(`SELECT 1`));
    const after = await ds.query<Array<{ v: string | null }>>(
      `SELECT current_setting('app.current_company_id', true) AS v`,
    );
    expect(after[0]?.v ?? '').toBe('');
  });
});
