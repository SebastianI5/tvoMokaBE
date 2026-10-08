import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { RequestUser } from '../auth/types/request-user.type';
import { IS_PLATFORM_ROUTE } from './platform.guard';

/**
 * Records every platform administration call.
 *
 * Deliberately blanket rather than per-endpoint: these are the only requests
 * that see across tenants, so the question "what did the platform operator
 * do?" must always have an answer. An audit entry that depends on someone
 * remembering a decorator is an audit entry that will eventually be missing
 * from the one action anybody cares about.
 *
 * Logged after the handler succeeds, so refused or failed calls do not appear
 * as completed actions.
 *
 * Only state-changing calls are recorded. Reads would be worth knowing too,
 * but GET requests run in a read-only transaction — writing from one raises
 * `25006` — and turning that off to log reads would give up a real safeguard
 * on every read path in the application. Read tracing belongs in the access
 * log, not here.
 */
/**
 * Methods that change nothing and therefore run in a read-only transaction.
 * Matches `TenantTransactionMiddleware`, which is what makes a write from one
 * raise `25006`.
 */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Reads Express's loosely-typed `route.path` without leaking `any`. */
function routePath(request: Request): string | undefined {
  const route: unknown = (request as { route?: unknown }).route;
  if (route && typeof route === 'object' && 'path' in route) {
    const path = (route as { path?: unknown }).path;
    return typeof path === 'string' ? path : undefined;
  }
  return undefined;
}

@Injectable()
export class PlatformAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(PlatformAuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isPlatform = this.reflector.getAllAndOverride<boolean>(
      IS_PLATFORM_ROUTE,
      [context.getHandler(), context.getClass()],
    );
    if (!isPlatform) {
      return next.handle();
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();

    // The filter the comment above describes, which was never actually applied.
    // `TenantTransactionMiddleware` puts safe methods in a READ ONLY
    // transaction, so the audit INSERT raised 25006 on every platform GET. The
    // interceptor swallowed it and logged "Failed to record a platform audit
    // entry", so the only visible symptom was noise in the log — and a reader
    // would reasonably conclude that platform auditing was broken generally
    // rather than being inapplicable to reads by design.
    if (SAFE_METHODS.has(request.method)) {
      return next.handle();
    }

    const actor = request.user;

    return next.handle().pipe(
      tap(() => {
        // Not awaited, and failures are swallowed: an audit write that fails
        // should not turn a completed administrative action into a 500.
        void this.auditSafely({
          actorUserId: actor?.id ?? null,
          action: AUDIT_ACTIONS.PLATFORM_ACTION,
          resourceType: 'platform',
          // The company acted upon, when the route names one.
          resourceId: (request.params as Record<string, string>)?.id ?? null,
          metadata: {
            method: request.method,
            // Express types `route` as `any`; the route pattern is preferred
            // over the raw URL so ids do not multiply distinct audit entries.
            path: routePath(request) ?? request.url,
          },
          ipAddress: request.ip,
        });
      }),
    );
  }

  private async auditSafely(
    entry: Parameters<AuditService['log']>[0],
  ): Promise<void> {
    try {
      await this.audit.log(entry);
    } catch (err: unknown) {
      this.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed to record a platform audit entry',
      );
    }
  }
}
