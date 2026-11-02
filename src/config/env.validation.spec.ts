import { validateEnv } from './env.validation';

/**
 * Guards the blank-versus-unset distinction.
 *
 * Docker Compose substitutes an unset variable as an empty string, so every
 * `${VAR:-}` in `docker-compose.apps.yml` reaches the application as `""`.
 * Against `z.string().min(1).optional()` that is a validation failure, and the
 * API would not boot from the `apps` profile at all: it crash-looped on
 * "HEALTH_READY_TOKEN: Too small" while the compose file's own comment said to
 * leave that variable empty locally. The same shape caused an empty
 * SEED_ROOT_EMAIL to be treated as a deliberate address.
 *
 * These cases are cheap and the failure they cover takes down a whole
 * deployment path, so they are worth stating explicitly.
 */
describe('validateEnv', () => {
  /** The smallest environment the schema accepts. */
  const base = {
    DB_HOST: 'localhost',
    DB_USERNAME: 'app',
    DB_PASSWORD: 'pw',
    DB_DATABASE: 'db',
    REDIS_HOST: 'localhost',
    JWT_ACCESS_SECRET: 'a-sufficiently-long-secret',
    CORS_ORIGIN: 'http://localhost:4200',
    MAIL_HOST: 'localhost',
    MAIL_FROM: 'noreply@example.test',
    APP_PUBLIC_URL: 'http://localhost:4200',
  };

  it('accepts the minimal environment', () => {
    expect(() => validateEnv({ ...base })).not.toThrow();
  });

  it.each([
    'HEALTH_READY_TOKEN',
    'DB_MIGRATION_USERNAME',
    'DB_MIGRATION_PASSWORD',
    'REDIS_PASSWORD',
    'JWT_REFRESH_SECRET',
    'SEED_OWNER_EMAIL',
    'SEED_OWNER_PASSWORD',
    'SEED_ORG_NAME',
    'THROTTLE_PREFIX',
  ])('treats an empty %s as unset rather than invalid', (key) => {
    const env = validateEnv({ ...base, [key]: '' });
    expect(env[key as keyof typeof env]).toBeUndefined();
  });

  it('treats a whitespace-only value as unset too', () => {
    const env = validateEnv({ ...base, HEALTH_READY_TOKEN: '   ' });
    expect(env.HEALTH_READY_TOKEN).toBeUndefined();
  });

  it('keeps a real value, trimmed', () => {
    const env = validateEnv({ ...base, HEALTH_READY_TOKEN: ' tok ' });
    expect(env.HEALTH_READY_TOKEN).toBe('tok');
  });

  it('still rejects a value that is present but invalid', () => {
    // Blank being tolerated must not turn into "anything goes": a supplied
    // refresh secret that is too short is a real misconfiguration.
    expect(() => validateEnv({ ...base, JWT_REFRESH_SECRET: 'short' })).toThrow(
      /JWT_REFRESH_SECRET/,
    );
    expect(() =>
      validateEnv({ ...base, SEED_OWNER_EMAIL: 'not-an-email' }),
    ).toThrow(/SEED_OWNER_EMAIL/);
  });

  it('refuses the published weak secrets in production', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'dev-access-secret-change-me-32chars',
      }),
    ).toThrow(/weak JWT secrets/);
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'replace-this-access-secret-before-boot',
      }),
    ).toThrow(/weak JWT secrets/);
  });

  it('allows them when an operator opts in explicitly', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'dev-access-secret-change-me-32chars',
        ALLOW_WEAK_SECRETS: 'true',
      }),
    ).not.toThrow();
  });

  it('defaults COOKIE_SECURE to true in production only', () => {
    expect(validateEnv({ ...base }).COOKIE_SECURE).toBe(false);
    expect(
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        ALLOW_WEAK_SECRETS: 'true',
      }).COOKIE_SECURE,
    ).toBe(true);
  });
});
