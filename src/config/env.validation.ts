import { z } from 'zod';

const WEAK_SECRETS = new Set([
  'dev-access-secret-change-me-32chars',
  'dev-refresh-secret-change-me-32chars',
  'changeme',
  'secret',
  // Placeholders shipped in tvoMokaSETUP/deploy/.env.example. Production
  // must refuse a stack that was booted from the example file unchanged.
  'replace-this-access-secret-before-boot',
  'replace-this-refresh-secret-before-boot',
]);

/**
 * An optional value where blank means "not set".
 *
 * Docker Compose substitutes an unset variable as an empty string rather than
 * omitting it, so `${HEALTH_READY_TOKEN:-}` arrives as `""`. Against
 * `z.string().min(1).optional()` that is a validation error, not an absent
 * value — and the API refused to boot from the `apps` Compose profile with
 * "HEALTH_READY_TOKEN: Too small: expected string to have >=1 characters",
 * while the compose file's own comment said to leave it empty locally.
 *
 * Every optional string that a deployment might legitimately leave blank goes
 * through this.
 */
const optionalNonEmpty = (schema: z.ZodString = z.string()) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const trimmed = v?.trim();
      return trimmed ? trimmed : undefined;
    })
    .pipe(schema.optional());

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().default(3000),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().default(5432),
  DB_USERNAME: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_DATABASE: z.string().min(1),
  /**
   * Schema owner, used by migrations and seeds. Falls back to DB_USERNAME so
   * a single-role setup still works, at the cost of RLS applying to the app
   * only through FORCE.
   */
  DB_MIGRATION_USERNAME: optionalNonEmpty(z.string().min(1)),
  DB_MIGRATION_PASSWORD: optionalNonEmpty(z.string().min(1)),
  /**
   * Each in-flight request holds one pooled connection for its transaction,
   * so this is effectively the concurrency ceiling of the API.
   */
  DB_POOL_MAX: z.coerce.number().int().positive().default(20),
  /**
   * Enforces that every authenticated request carries a tenant.
   *
   * Off until the backfill has given every user a company: with it on
   * beforehand, every authenticated route returns 403. It stays configurable
   * afterwards so an operator can verify the rollout on a copy of production
   * before switching it on for real.
   */
  /** Lets an operator close public sign-up without a code change. */
  COMPANY_REGISTRATION_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v !== false && v !== 'false'),
  TENANT_ENFORCEMENT: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  /**
   * Namespaces the Redis rate-limit keys. Left unset in production, where every
   * replica must share one set of counters; the e2e suite sets it per run so
   * consecutive runs do not inherit each other's counts.
   */
  THROTTLE_PREFIX: optionalNonEmpty(z.string().min(1)),
  REDIS_HOST: z.string().min(1),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: optionalNonEmpty(),
  REDIS_TLS: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined) return false;
      return v === true || v === 'true';
    }),
  TRUST_PROXY: z
    .union([z.boolean(), z.string(), z.number()])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      if (v === true || v === 'true') return true;
      if (v === false || v === 'false') return false;
      if (typeof v === 'number' && !Number.isNaN(v)) return v;
      const n = Number(v);
      if (!Number.isNaN(n)) return n;
      return v;
    }),
  TOKEN_CLEANUP_RETENTION_DAYS: z.coerce.number().default(7),
  JWT_ACCESS_SECRET: z.string().min(16),
  // Kept for operator compatibility / future JWT-refresh variants; opaque refresh uses DB hashes today
  JWT_REFRESH_SECRET: optionalNonEmpty(z.string().min(16)),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().default(30),
  COOKIE_SECURE: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      return v === true || v === 'true';
    }),
  CORS_ORIGIN: z.string().min(1),
  MAIL_HOST: z.string().min(1),
  MAIL_PORT: z.coerce.number().default(1025),
  MAIL_FROM: z.string().min(3),
  APP_PUBLIC_URL: z.string().url(),
  ACCOUNT_PURGE_DAYS: z.coerce.number().default(30),
  SEED_OWNER_EMAIL: optionalNonEmpty(z.string().email()),
  SEED_OWNER_PASSWORD: optionalNonEmpty(),
  SEED_ORG_NAME: optionalNonEmpty(),
  SEED_ON_BOOT: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  ENABLE_SWAGGER: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  ALLOW_WEAK_SECRETS: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  HEALTH_READY_TOKEN: optionalNonEmpty(z.string().min(1)),
  REGISTRATION_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined) return true;
      if (v === false || v === 'false') return false;
      return v === true || v === 'true';
    }),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment: ${message}`);
  }
  const data = parsed.data;

  if (
    data.NODE_ENV === 'production' &&
    !data.ALLOW_WEAK_SECRETS &&
    (WEAK_SECRETS.has(data.JWT_ACCESS_SECRET) ||
      (data.JWT_REFRESH_SECRET && WEAK_SECRETS.has(data.JWT_REFRESH_SECRET)))
  ) {
    throw new Error(
      'Invalid environment: weak JWT secrets are not allowed in production (set strong secrets or ALLOW_WEAK_SECRETS=true for local smoke only)',
    );
  }

  return {
    ...data,
    COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV === 'production',
  };
}
