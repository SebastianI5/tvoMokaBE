import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ProblemJsonFilter } from '../src/common/filters/problem-json.filter';
import { TenantContextService } from '../src/tenancy/tenant-context';
import { SystemContextService } from '../src/tenancy/system-context';

/**
 * Exercises the request-scoped transaction and the tenant context against a
 * real database. Unit tests cannot cover this: the behaviour under test is
 * precisely the interaction between AsyncLocalStorage, a pooled connection and
 * `SET LOCAL`.
 */
describe('Tenancy infrastructure (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let tenantContext: TenantContextService;
  let systemContext: SystemContextService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalFilters(new ProblemJsonFilter());
    await app.init();

    dataSource = app.get(DataSource);
    tenantContext = app.get(TenantContextService);
    systemContext = app.get(SystemContextService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('leaves no transaction open once a request completes', async () => {
    const idleBefore = await countIdleInTransaction(dataSource);

    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-here' })
      .expect(401);

    // A leaked transaction holds its connection forever; with a pool of 20
    // that is a slow outage rather than an obvious failure.
    const idleAfter = await countIdleInTransaction(dataSource);
    expect(idleAfter).toBeLessThanOrEqual(idleBefore);
  });

  it('does not exhaust the pool under concurrent requests', async () => {
    // `/health` is excluded from the middleware, so it would prove nothing
    // here. `/auth/me` goes through the full chain and opens a transaction;
    // 401 is the expected answer without a session, and is produced only
    // after the middleware has taken and released a connection.
    const concurrency = 30;
    const responses = await Promise.all(
      Array.from({ length: concurrency }, () =>
        request(app.getHttpServer()).get('/auth/me'),
      ),
    );

    // With more concurrent requests than the pool has connections, a
    // transaction held past the response would stall these rather than fail
    // them — the test would time out instead of returning 401s.
    for (const res of responses) {
      expect(res.status).toBe(401);
    }

    expect(await countIdleInTransaction(dataSource)).toBe(0);
  });

  it('rolls back writes made through the request transaction on failure', async () => {
    const marker = `rollback-probe-${Date.now()}`;

    await expect(
      dataSource.transaction(async (manager) => {
        await manager.query(
          `INSERT INTO audit_logs (action, metadata) VALUES ($1, '{}')`,
          [marker],
        );
        throw new Error('forced failure');
      }),
    ).rejects.toThrow('forced failure');

    const rows: unknown[] = await dataSource.query(
      `SELECT 1 FROM audit_logs WHERE action = $1`,
      [marker],
    );
    expect(rows).toHaveLength(0);
  });

  it('scopes the tenant setting to its transaction', async () => {
    // The property the whole design rests on: whatever a request sets must be
    // gone when the pooled connection is handed to the next one. `SET LOCAL`
    // cannot take bind parameters, which is why this uses set_config(); the
    // transaction scoping has to hold all the same.
    await dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT set_config('app.current_company_id', $1, true)`,
        ['11111111-1111-1111-1111-111111111111'],
      );
      const inside = await manager.query<{ v: string | null }[]>(
        `SELECT current_setting('app.current_company_id', true) AS v`,
      );
      expect(inside[0]?.v).toBe('11111111-1111-1111-1111-111111111111');
    });

    const after = await dataSource.query<{ v: string | null }[]>(
      `SELECT current_setting('app.current_company_id', true) AS v`,
    );
    // Empty or null, never the previous tenant.
    expect(after[0]?.v ?? '').toBe('');
  });

  it('runs a system-context block with the bypass flag set', async () => {
    const seen = await systemContext.runAsSystem(
      'auth.login_lookup',
      async (manager) => {
        const rows = await manager.query<{ bypass: string }[]>(
          `SELECT current_setting('app.bypass_rls', true) AS bypass`,
        );
        return rows[0]?.bypass;
      },
    );
    expect(seen).toBe('on');
  });

  it('reports bypass through the tenant context inside runAsSystem', async () => {
    expect(tenantContext.getOrNull()).toBeNull();

    const insideBypass = await systemContext.runAsSystem(
      'root.admin_action',
      () => Promise.resolve(tenantContext.isBypass()),
    );

    expect(insideBypass).toBe(true);
    // The context must not survive the block.
    expect(tenantContext.getOrNull()).toBeNull();
  });
});

async function countIdleInTransaction(dataSource: DataSource): Promise<number> {
  const rows = await dataSource.query<{ count: string }[]>(
    `SELECT count(*)::text AS count FROM pg_stat_activity
     WHERE datname = current_database() AND state = 'idle in transaction'`,
  );
  return Number(rows[0]?.count ?? '0');
}
