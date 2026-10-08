/**
 * The origin-matching rule behind `CsrfGuard`, with no Nest dependencies.
 *
 * Kept in its own file rather than beside the guard so the Jest unit suite can
 * import it: `@nestjs/config` ships as ESM and cannot be loaded from a CJS test
 * — the same constraint that put the e2e suite on Vitest. The decision worth
 * testing exhaustively therefore lives here, and the guard is left as wiring.
 */

/** Methods that cannot change state, so they need no CSRF defence. */
export const CSRF_SAFE_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
]);

export function isOriginAllowed(
  origin: string | undefined,
  corsOrigin: string,
): boolean {
  // No Origin header: not a browser-initiated cross-site request, so there is
  // no cookie being attached on a user's behalf to protect against.
  if (!origin) {
    return true;
  }

  const allowed = corsOrigin
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  // Exact match, never a prefix or suffix test: an attacker controlling
  // `evil.app.example.com`, or registering `app.example.com.evil.test`, is
  // precisely the case `SameSite=Lax` leaves open.
  return allowed.includes(origin.trim().replace(/\/$/, ''));
}
