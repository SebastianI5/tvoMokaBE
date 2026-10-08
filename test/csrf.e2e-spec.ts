import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * Drives the CSRF guard through the real HTTP stack.
 *
 * The unit tests cover the matching rule; these cover the wiring, which is
 * where this kind of guard usually fails — registered in the wrong order, or
 * applied to `@Public()` routes only. A forged cross-site POST must be refused
 * before the cookie it carries is honoured.
 */
describe('CSRF origin enforcement (e2e)', () => {
  let app: INestApplication;
  let allowedOrigin: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    allowedOrigin = app
      .get(ConfigService)
      .getOrThrow<string>('CORS_ORIGIN')
      .split(',')[0]
      .trim();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('refuses a cross-site POST to a public route', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'someone@example.com', password: 'whatever' });

    expect(res.status).toBe(403);
  });

  it('refuses a cross-site POST to an authenticated route', async () => {
    const res = await request(app.getHttpServer())
      .post('/users')
      .set('Origin', 'https://evil.example')
      .send({ email: 'someone@example.com', password: 'whatever' });

    // 403 rather than 401: the origin is rejected before authentication, so an
    // attacker learns nothing about whether the cookie they forwarded is valid.
    expect(res.status).toBe(403);
  });

  it('allows a POST from the configured origin', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Origin', allowedOrigin)
      .send({ email: 'nobody-csrf@example.test', password: 'wrong-password' });

    // Reaches the handler and fails on credentials, which is the point: the
    // guard did not stand in the way of a legitimate request.
    expect(res.status).not.toBe(403);
    expect([400, 401]).toContain(res.status);
  });

  it('allows a GET from any origin, since it changes no state', async () => {
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://evil.example');

    expect(res.status).not.toBe(403);
    expect(res.status).toBeLessThan(400);
  });

  it('allows a request with no Origin header', async () => {
    // Server-to-server and CLI clients send none, and are not subject to CSRF.
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'nobody-csrf@example.test', password: 'wrong-password' });

    expect(res.status).not.toBe(403);
  });
});
