import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { CSRF_SAFE_METHODS, isOriginAllowed } from './csrf-origin';

/**
 * Rejects state-changing requests that do not come from an allowed origin.
 *
 * Authentication here is a `httpOnly` cookie, which the browser attaches to
 * any request to this API — including one triggered by a form or `fetch` on an
 * attacker's page. `SameSite=Lax` blocks the cross-site POST in current
 * browsers and was the only thing standing between a logged-in user and a
 * forged request: it is a sensible default, not a complete defence. It does
 * nothing for a request from a subdomain the attacker controls, it is relaxed
 * for top-level navigations, and it silently disappears if the cookie is ever
 * moved to `SameSite=None` to support a cross-site frontend.
 *
 * Verifying the origin rather than issuing a CSRF token is the deliberate
 * choice. CORS already restricts this API to a single configured origin, so the
 * trusted set is known from configuration and needs no per-session state; a
 * double-submit token would add a cookie, a header and a refresh path to every
 * client for the same guarantee. `Origin` is set by the browser on every
 * cross-origin request and on every same-origin POST, and cannot be forged by
 * page JavaScript.
 *
 * Non-browser clients (a server-to-server call, curl, a mobile app) send no
 * `Origin` at all. Those are admitted, because CSRF is an attack that depends
 * on a browser silently attaching a cookie — something a client with no origin
 * is not doing. A bearer-token integration is unaffected either way.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly logger = new Logger(CsrfGuard.name);

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    // Only HTTP has an origin; GraphQL/RPC contexts would need their own rule.
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();

    if (CSRF_SAFE_METHODS.has(request.method)) {
      return true;
    }

    const origin = request.headers.origin;

    // Read from the same value CORS is configured from, so the two cannot
    // disagree about which origins are trusted.
    if (
      isOriginAllowed(origin, this.config.getOrThrow<string>('CORS_ORIGIN'))
    ) {
      return true;
    }

    // Logged at warn rather than silently refused: a legitimate origin missing
    // from CORS_ORIGIN looks identical to an attack from the client's side, and
    // this line is what tells an operator which it was.
    this.logger.warn(
      `Rejected ${request.method} ${request.url} from disallowed origin "${origin}"`,
    );
    throw new ForbiddenException('Request origin is not allowed');
  }
}
