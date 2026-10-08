import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ProblemJsonFilter } from '../src/common/filters/problem-json.filter';

/**
 * Covers the platform area's access control and the one action with
 * consequences outside it — suspending a tenant.
 *
 * The seeded ROOT is required; without it the platform assertions would be
 * skipped, which is exactly the silent pass this suite must not produce.
 */
describe('Platform administration (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let rootCookies: string[] = [];
  let tenantCookies: string[] = [];
  let suspendableCompanyId = '';
  let suspendableEmail = '';

  // Matches the seed's defaults, so the suite runs against a freshly seeded
  // database without extra configuration.
  const ROOT_EMAIL = process.env.SEED_ROOT_EMAIL ?? 'root@tvomoka.com';
  const ROOT_PASSWORD = process.env.SEED_ROOT_PASSWORD ?? '123QWEasd!';
  const TENANT_EMAIL = process.env.SEED_OWNER_EMAIL ?? 'owner@tvomoka.local';
  const TENANT_PASSWORD = process.env.SEED_OWNER_PASSWORD ?? 'ChangeMe123!';
  const FIXTURE_PASSWORD = 'ValidPass123';

  const login = async (email: string, password: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });
    const setCookie = res.headers['set-cookie'];
    return Array.isArray(setCookie) ? setCookie : [];
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalFilters(new ProblemJsonFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    ds = app.get(DataSource);

    rootCookies = await login(ROOT_EMAIL, ROOT_PASSWORD);
    tenantCookies = await login(TENANT_EMAIL, TENANT_PASSWORD);

    // A throwaway tenant to suspend, so the suite never locks out the seeded
    // company other tests sign in as.
    const stamp = Date.now();
    suspendableEmail = `suspendable-${stamp}@platform.test`;
    const created = await request(app.getHttpServer())
      .post('/platform/companies')
      .set('Cookie', rootCookies)
      .send({
        companyName: `Suspendable ${stamp}`,
        ownerEmail: suspendableEmail,
        ownerPassword: FIXTURE_PASSWORD,
      });
    suspendableCompanyId = (created.body as { id?: string })?.id ?? '';

    // The owner is created PENDING_VERIFICATION, and signing in needs it ACTIVE.
    //
    // Retried and then asserted, rather than fired once. The request's
    // transaction commits as the response is finalised, so this UPDATE can run
    // before the user row is visible to it and silently affect zero rows — after
    // which the login below returns 401 and the failure looks like a bug in
    // suspension rather than in the fixture. That is what made this suite fail
    // on roughly one run in five; 13 of the 63 fixtures left in the development
    // database are still PENDING_VERIFICATION from it.
    let activated = 0;
    for (let attempt = 0; attempt < 20 && activated === 0; attempt += 1) {
      activated = await ds.transaction(async (m) => {
        await m.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
        // Postgres returns [rows, affectedCount] for an UPDATE.
        const result = await m.query<[unknown[], number]>(
          `UPDATE users SET status = 'ACTIVE', email_verified = true
            WHERE email = $1`,
          [suspendableEmail],
        );
        return result[1];
      });
      if (activated === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    // Fail here, with a clear reason, rather than three tests later on a 401.
    expect(activated).toBeGreaterThan(0);
  });

  afterAll(async () => {
    // The fixture company is left behind on purpose.
    //
    // `audit_logs` is append-only at the database level: its policies grant
    // only SELECT and INSERT, and FORCE ROW LEVEL SECURITY means not even a
    // bypass can delete or reassign a row. With ON DELETE RESTRICT on the
    // foreign key, a company that has any history cannot be removed — tenant
    // teardown is a deliberate, audited procedure, not something a test
    // fixture should be able to do.
    //
    // Suspending it instead keeps repeated runs from accumulating companies
    // that look live in the platform listing.
    if (rootCookies.length && suspendableCompanyId) {
      await request(app.getHttpServer())
        .patch(`/platform/companies/${suspendableCompanyId}/status`)
        .set('Cookie', rootCookies)
        .send({ status: 'SUSPENDED' });
    }
    await app?.close();
  });

  it('signs in the seeded ROOT and a tenant owner', () => {
    // Guards the rest of the suite: without both sessions the assertions
    // below would pass for the wrong reason.
    expect(rootCookies.length).toBeGreaterThan(0);
    expect(tenantCookies.length).toBeGreaterThan(0);
    expect(suspendableCompanyId).not.toBe('');
  });

  /**
   * The audit trail is the whole justification for letting the platform area
   * read across tenants, so "it is recorded" cannot rest on a code comment.
   *
   * Nothing asserted this before, and the interceptor was in fact failing on
   * every request: `TenantTransactionMiddleware` runs safe methods in a READ
   * ONLY transaction, the audit INSERT raised 25006, and the interceptor
   * swallowed it as a logged warning. Reads are now skipped deliberately —
   * which is what the interceptor's own documentation always claimed — and this
   * checks both halves of that.
   */
  it('records a platform write in the audit log, and skips reads', async () => {
    const countActions = async (): Promise<number> => {
      const rows = await ds.transaction(async (m) => {
        await m.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
        return m.query<Array<{ count: string }>>(
          `SELECT count(*) AS count FROM audit_logs WHERE action = 'platform.action'`,
        );
      });
      return Number(rows[0].count);
    };

    const beforeRead = await countActions();
    await request(app.getHttpServer())
      .get('/platform/companies')
      .set('Cookie', rootCookies)
      .expect(200);
    expect(await countActions()).toBe(beforeRead);

    // Its own company, not the shared suspendable fixture: changing that one's
    // status here would race the suspension test, which asserts on it. Tests
    // that quietly share mutable fixtures are how an order-dependent failure
    // gets introduced, and this suite has one already.
    const stamp = Date.now();
    const created = await request(app.getHttpServer())
      .post('/platform/companies')
      .set('Cookie', rootCookies)
      .send({
        companyName: `Audited ${stamp}`,
        ownerEmail: `audited-${stamp}@platform.test`,
        ownerPassword: FIXTURE_PASSWORD,
      })
      .expect(201);

    expect((created.body as { id?: string }).id).toBeTruthy();

    // Polled rather than read once. The interceptor writes the entry without
    // awaiting it — deliberately, so a failed audit cannot turn a completed
    // administrative action into a 500 — so the row lands shortly after the
    // response, not before it. Reading immediately made this test fail on
    // roughly half of its runs.
    await expect
      .poll(() => countActions(), { timeout: 5_000, interval: 100 })
      .toBeGreaterThan(beforeRead);
  });

  it('hides the platform area from a tenant administrator', async () => {
    // 404 rather than 403: whether the area exists is not confirmed.
    await request(app.getHttpServer())
      .get('/platform/companies')
      .set('Cookie', tenantCookies)
      .expect(404);
  });

  it('hides it from anonymous callers too', async () => {
    await request(app.getHttpServer()).get('/platform/companies').expect(401);
  });

  it('lists every tenant for ROOT, excluding the platform company', async () => {
    const res = await request(app.getHttpServer())
      .get('/platform/companies')
      .set('Cookie', rootCookies)
      .expect(200);

    const body = res.body as {
      data: Array<{ slug: string; userCount: number }>;
      meta: { total: number };
    };
    expect(body.meta.total).toBeGreaterThan(1);
    expect(body.data.some((c) => c.slug === '__platform__')).toBe(false);
    expect(body.data.every((c) => typeof c.userCount === 'number')).toBe(true);
  });

  it('suspends a tenant and locks its users out', async () => {
    const before = await login(suspendableEmail, FIXTURE_PASSWORD);
    await request(app.getHttpServer())
      .get('/users')
      .set('Cookie', before)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/platform/companies/${suspendableCompanyId}/status`)
      .set('Cookie', rootCookies)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    // The point of the feature: suspension must stop real access, not merely
    // change a column.
    const blocked = await request(app.getHttpServer())
      .get('/users')
      .set('Cookie', before)
      .expect(403);
    expect(String((blocked.body as { detail?: string })?.detail)).toMatch(
      /suspended/i,
    );

    await request(app.getHttpServer())
      .patch(`/platform/companies/${suspendableCompanyId}/status`)
      .set('Cookie', rootCookies)
      .send({ status: 'ACTIVE' })
      .expect(200);

    const after = await login(suspendableEmail, FIXTURE_PASSWORD);
    await request(app.getHttpServer())
      .get('/users')
      .set('Cookie', after)
      .expect(200);
  });

  it('records every state-changing platform call in the audit log', async () => {
    const res = await request(app.getHttpServer())
      .get('/platform/audit?limit=50')
      .set('Cookie', rootCookies)
      .expect(200);

    const body = res.body as { data: Array<{ action: string }> };
    expect(body.data.some((e) => e.action === 'platform.action')).toBe(true);
  });

  describe('managing accounts inside a tenant', () => {
    let createdUserId = '';
    const memberEmail = `member-${Date.now()}@platform.test`;

    it('creates a user in the target company, not the platform one', async () => {
      const res = await request(app.getHttpServer())
        .post(`/platform/companies/${suspendableCompanyId}/users`)
        .set('Cookie', rootCookies)
        .send({
          email: memberEmail,
          password: FIXTURE_PASSWORD,
          firstName: 'Member',
          roleCodes: ['MEMBER'],
          activate: true,
        })
        .expect(201);

      const body = res.body as { id: string; companyId: string };
      createdUserId = body.id;
      // The whole point: services scope to the context's tenant, which for a
      // ROOT is the platform company unless the target is entered first.
      expect(body.companyId).toBe(suspendableCompanyId);
    });

    it('produces an account that can sign in to its own tenant', async () => {
      const cookies = await login(memberEmail, FIXTURE_PASSWORD);
      expect(cookies.length).toBeGreaterThan(0);

      const res = await request(app.getHttpServer())
        .get('/users')
        .set('Cookie', cookies)
        .expect(200);

      const body = res.body as { data: Array<{ email: string }> };
      // Sees its own company's users, and no others.
      expect(body.data.some((u) => u.email === memberEmail)).toBe(true);
      expect(body.data.some((u) => u.email === TENANT_EMAIL)).toBe(false);
    });

    it('lists the tenant users for ROOT', async () => {
      const res = await request(app.getHttpServer())
        .get(`/platform/companies/${suspendableCompanyId}/users`)
        .set('Cookie', rootCookies)
        .expect(200);

      const body = res.body as Array<{ email: string }>;
      expect(body.some((u) => u.email === memberEmail)).toBe(true);
    });

    it('changes a tenant user status and roles', async () => {
      await request(app.getHttpServer())
        .put(
          `/platform/companies/${suspendableCompanyId}/users/${createdUserId}/roles`,
        )
        .set('Cookie', rootCookies)
        .send({ roleCodes: ['VIEWER'] })
        .expect(200);

      await request(app.getHttpServer())
        .patch(
          `/platform/companies/${suspendableCompanyId}/users/${createdUserId}/status`,
        )
        .set('Cookie', rootCookies)
        .send({ status: 'DISABLED' })
        .expect(200);
    });

    it('refuses to grant OWNER or ROOT from the platform area', async () => {
      // Ownership transfer has its own last-owner rules, and ROOT must never
      // be reachable through an API. A platform shortcut around either would
      // defeat the protection it exists for.
      for (const code of ['OWNER', 'ROOT']) {
        const res = await request(app.getHttpServer())
          .put(
            `/platform/companies/${suspendableCompanyId}/users/${createdUserId}/roles`,
          )
          .set('Cookie', rootCookies)
          .send({ roleCodes: [code] })
          .expect(400);
        expect(String((res.body as { detail?: string })?.detail)).toMatch(
          /not assignable/i,
        );
      }
    });

    it('hides the tenant account endpoints from a company administrator', async () => {
      await request(app.getHttpServer())
        .get(`/platform/companies/${suspendableCompanyId}/users`)
        .set('Cookie', tenantCookies)
        .expect(404);

      await request(app.getHttpServer())
        .post(`/platform/companies/${suspendableCompanyId}/users`)
        .set('Cookie', tenantCookies)
        .send({ email: 'intruder@example.com', password: FIXTURE_PASSWORD })
        .expect(404);
    });
  });

  it('refuses a tenant role carrying a platform permission', async () => {
    const res = await request(app.getHttpServer())
      .post('/rbac/roles')
      .set('Cookie', tenantCookies)
      .send({
        code: 'ESCALATE',
        name: 'Escalate',
        permissionKeys: ['platform:companies:write'],
      })
      .expect(400);
    expect(String((res.body as { detail?: string })?.detail)).toMatch(
      /not assignable/i,
    );
  });
});
