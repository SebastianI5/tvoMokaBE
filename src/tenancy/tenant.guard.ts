import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { TenantContextService } from './tenant-context';
import { Company } from '../companies/entities/company.entity';
import { CompanyStatus } from '../companies/enums/company-status.enum';

/**
 * Binds the authenticated user's tenant to the request's transaction.
 *
 * This is the guard half of the split with `TenantTransactionMiddleware`. The
 * transaction has to be open before anything touches the database, which only
 * middleware can guarantee; the tenant only becomes known once the JWT is
 * decoded, which only a guard sees. Doing both in middleware would mean
 * verifying the token signature a second time, and two copies of that logic
 * would eventually disagree.
 *
 * Must be registered after `JwtAuthGuard` and before the permission guards.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest<{
      user?: { id?: string; companyId?: string };
    }>();
    const user = request.user;

    // Public routes keep the null tenant the middleware installed, which under
    // RLS means no rows. Those that legitimately need to read across tenants —
    // login, token lookups — opt in explicitly via SystemContextService.
    if (isPublic && !user?.companyId) {
      return true;
    }

    if (!user?.companyId) {
      // Before the backfill, no user has a company yet. Refusing here would
      // take down every authenticated route, so enforcement is switched on
      // once the data is in place. The context keeps its null tenant, which
      // under RLS means no rows — the request is not silently granted access
      // to anything, it simply has no tenant to scope to.
      if (this.config.get<boolean>('TENANT_ENFORCEMENT')) {
        // An authenticated user with no tenant means the JWT and the database
        // disagree. Refusing is the only safe reading.
        throw new ForbiddenException('No tenant associated with this account');
      }
      return true;
    }

    const ctx = this.tenantContext.get();
    this.tenantContext.set({
      ...ctx,
      companyId: user.companyId,
      userId: user.id ?? null,
    });

    // `set_config(..., is_local => true)` rather than `SET LOCAL`: the latter
    // is a utility statement and cannot take bind parameters, so the tenant id
    // would have to be interpolated into SQL text. Both are transaction-scoped
    // — the value is discarded at commit and cannot leak to the next request
    // that borrows this pooled connection.
    await ctx.manager.query(
      `SELECT set_config('app.current_company_id', $1, true)`,
      [user.companyId],
    );

    // Deliberately after the tenant is set: the companies policy only exposes
    // a company to itself, so reading it beforehand returns nothing and every
    // request would be refused as "company not found".
    await this.assertCompanyUsable(ctx.manager, user.companyId);

    return true;
  }

  /**
   * Refuses a tenant whose company is suspended.
   *
   * Without this the platform's suspend action would change a column and
   * nothing else: the users of a suspended company would carry on working.
   * Checked before the tenant is set, so a suspended tenant never reaches a
   * query at all.
   */
  private async assertCompanyUsable(
    manager: import('typeorm').EntityManager,
    companyId: string,
  ): Promise<void> {
    const company = await manager.getRepository(Company).findOne({
      where: { id: companyId },
      select: { id: true, status: true },
    });

    if (!company) {
      throw new ForbiddenException('Company not found');
    }

    if (company.status !== CompanyStatus.ACTIVE) {
      throw new ForbiddenException(
        company.status === CompanyStatus.SUSPENDED
          ? 'This company is suspended. Contact support.'
          : 'This company is no longer active.',
      );
    }
  }
}
