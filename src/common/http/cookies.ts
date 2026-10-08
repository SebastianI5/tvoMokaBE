import type { Request } from 'express';

/**
 * Reads a cookie as a string, or `undefined`.
 *
 * `Request.cookies` is typed `any` by `@types/express`, so every direct access
 * — `req.cookies?.refresh_token` — produces an untyped value that then flows
 * into a typed parameter. That is what the `no-unsafe-argument` warnings on the
 * auth controller were reporting, and the reason they were downgraded to
 * warnings rather than fixed.
 *
 * Narrowing in one place keeps the call sites honest and gives the type checker
 * something real to work with: a cookie header can legitimately be absent, and
 * `cookie-parser` yields an array for a repeated name, which a plain cast to
 * `string` would quietly mistype.
 */
export function readCookie(req: Request, name: string): string | undefined {
  const cookies: unknown = req.cookies;
  if (typeof cookies !== 'object' || cookies === null) {
    return undefined;
  }

  const value: unknown = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
}
