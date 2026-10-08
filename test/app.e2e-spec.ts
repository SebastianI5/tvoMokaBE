import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import cookieParser from 'cookie-parser';
import { AppModule } from './../src/app.module';
import { ProblemJsonFilter } from '../src/common/filters/problem-json.filter';
import { PASSWORD_POLICY_MESSAGE } from '../src/auth/password.policy';

/**
 * Returns `INestApplication<App>` explicitly.
 *
 * `createNestApplication()` is generic and defaults to `any`, so assigning its
 * result to the typed `app` variable was an unsafe assignment — which is what
 * the lint errors in this file were reporting. Naming the type here fixes every
 * call site at once.
 */
function createE2eApp(moduleFixture: TestingModule): INestApplication<App> {
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.use(cookieParser());
  app.useGlobalFilters(new ProblemJsonFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  return app;
}

describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = createE2eApp(moduleFixture);
    await app.init();
  });

  it('/health (GET) is public liveness without dependency details', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    // Liveness must not disclose which dependency is unhealthy.
    expect((res.body as { info?: unknown }).info).toBeUndefined();
  });

  it('/health/ready (GET) checks dependencies when infra is up', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready');
    expect([200, 503]).toContain(res.status);
    expect(res.body).toHaveProperty('status');
  });

  it('/health/ready (GET) rejects wrong x-health-token when HEALTH_READY_TOKEN is set', async () => {
    const token = process.env.HEALTH_READY_TOKEN;
    if (!token) {
      return;
    }
    const res = await request(app.getHttpServer())
      .get('/health/ready')
      .set('x-health-token', 'wrong-token-value');
    expect(res.status).toBe(401);
  });

  it('/auth/login (POST) does not enumerate account state', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-here' });
    expect(res.status).toBe(401);
    const body = res.body as { detail?: string; message?: string };
    expect(String(body.detail ?? body.message ?? '')).toMatch(
      /Invalid credentials/i,
    );
  });

  it('/auth/register (POST) returns generic success message', async () => {
    const email = `e2e-${Date.now()}@example.com`;
    const res = await request(app.getHttpServer()).post('/auth/register').send({
      email,
      password: 'ValidPass123',
      firstName: 'E2E',
    });
    expect(res.status).toBe(201);
    expect((res.body as { message?: string }).message).toMatch(
      /Registration successful/i,
    );
  });

  it('/auth/register (POST) rejects passwords that fail policy', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: `weak-${Date.now()}@example.com`,
        password: 'short1',
      });
    expect(res.status).toBe(400);
    const detail = (res.body as { detail?: string }).detail ?? '';
    expect(detail).toContain(PASSWORD_POLICY_MESSAGE);
  });

  afterAll(async () => {
    await app.close();
  });
});

interface PaginationMetaBody {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

interface PaginatedBody<T> {
  data: T[];
  meta: PaginationMetaBody;
}

interface UserRow {
  id: string;
  email: string;
}

interface AuditRow {
  action: string;
}

interface ProblemBody {
  detail?: string;
}

describe('Pagination (e2e)', () => {
  let app: INestApplication<App>;
  let cookies: string[] = [];

  const ownerEmail = process.env.SEED_OWNER_EMAIL ?? 'owner@tvomoka.local';
  const ownerPassword = process.env.SEED_OWNER_PASSWORD ?? 'ChangeMe123!';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = createE2eApp(moduleFixture);
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: ownerEmail, password: ownerPassword });

    const setCookie = login.headers['set-cookie'];
    cookies = Array.isArray(setCookie) ? setCookie : [];

    // Silently skipping when the login fails hides exactly the regressions this
    // suite exists to catch: a broken seed or migration would turn every
    // assertion below into a no-op and the run would still be green. CI sets
    // E2E_REQUIRE_SEED so the skip stays available for local runs against an
    // unseeded database, but never masks a failure where it matters.
    if (process.env.E2E_REQUIRE_SEED === 'true' && !cookies.length) {
      throw new Error(
        `Login as ${ownerEmail} returned no cookies (status ${login.status}). ` +
          'The database is probably unseeded or a migration left it inconsistent.',
      );
    }
  });

  /** These assertions need the seeded owner; skip rather than fail elsewhere. */
  const withAuth = (fn: () => Promise<void>) => async () => {
    if (!cookies.length) return;
    await fn();
  };

  it(
    'GET /users returns { data, meta } with defaults applied',
    withAuth(async () => {
      const res = await request(app.getHttpServer())
        .get('/users')
        .set('Cookie', cookies);

      expect(res.status).toBe(200);
      const body = res.body as PaginatedBody<UserRow>;
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.meta).toMatchObject({ page: 1, limit: 25 });
      expect(typeof body.meta.total).toBe('number');
      expect(body.data.length).toBeLessThanOrEqual(body.meta.total);
    }),
  );

  it(
    'GET /users never counts joined role rows as users',
    withAuth(async () => {
      // A user with several roles multiplies the joined rows; `total` must
      // still count distinct users, so it cannot exceed the rows returned
      // when every record fits on one page.
      const res = await request(app.getHttpServer())
        .get('/users?limit=100')
        .set('Cookie', cookies);

      expect(res.status).toBe(200);
      const body = res.body as PaginatedBody<UserRow>;
      expect(body.meta.total).toBe(body.data.length);
    }),
  );

  it(
    'GET /users rejects a sort field outside the whitelist',
    withAuth(async () => {
      const res = await request(app.getHttpServer())
        .get('/users?sort=passwordHash')
        .set('Cookie', cookies);

      expect(res.status).toBe(400);
      const body = res.body as ProblemBody;
      expect(String(body.detail)).toMatch(/Invalid sort field/i);
    }),
  );

  it(
    'GET /users rejects a limit above the maximum',
    withAuth(async () => {
      const res = await request(app.getHttpServer())
        .get('/users?limit=9999')
        .set('Cookie', cookies);

      expect(res.status).toBe(400);
    }),
  );

  it(
    'GET /users rejects an undeclared query parameter',
    withAuth(async () => {
      const res = await request(app.getHttpServer())
        .get('/users?bogus=1')
        .set('Cookie', cookies);

      expect(res.status).toBe(400);
    }),
  );

  it(
    'GET /users paginates without repeating rows across pages',
    withAuth(async () => {
      const first = await request(app.getHttpServer())
        .get('/users?limit=1&page=1&sort=email&order=asc')
        .set('Cookie', cookies);
      const second = await request(app.getHttpServer())
        .get('/users?limit=1&page=2&sort=email&order=asc')
        .set('Cookie', cookies);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      const firstBody = first.body as PaginatedBody<UserRow>;
      const secondBody = second.body as PaginatedBody<UserRow>;
      if (firstBody.meta.total > 1) {
        expect(firstBody.data[0].id).not.toBe(secondBody.data[0].id);
      }
    }),
  );

  it(
    'GET /audit filters by a catalogued action and rejects unknown ones',
    withAuth(async () => {
      const ok = await request(app.getHttpServer())
        .get('/audit?action=auth.login')
        .set('Cookie', cookies);
      expect(ok.status).toBe(200);
      const okBody = ok.body as PaginatedBody<AuditRow>;
      for (const entry of okBody.data) {
        expect(entry.action).toBe('auth.login');
      }

      const bad = await request(app.getHttpServer())
        .get('/audit?action=not.a.real.action')
        .set('Cookie', cookies);
      expect(bad.status).toBe(400);
    }),
  );

  it(
    'GET /audit/actions exposes the action catalog',
    withAuth(async () => {
      const res = await request(app.getHttpServer())
        .get('/audit/actions')
        .set('Cookie', cookies);

      expect(res.status).toBe(200);
      const body = res.body as Array<Record<string, unknown>>;
      expect(Array.isArray(body)).toBe(true);
      expect(body[0]).toHaveProperty('action');
      expect(body[0]).toHaveProperty('module');
    }),
  );

  afterAll(async () => {
    await app.close();
  });
});
