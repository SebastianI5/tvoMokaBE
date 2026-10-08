import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { TenantContextService } from './tenant-context';

/**
 * Every legitimate reason to step outside tenant isolation.
 *
 * Declaring them as a closed union is the point: adding a reason is a visible
 * change in a shared file, so a new bypass cannot be introduced quietly in a
 * feature branch. Anything not listed here has no business bypassing RLS.
 */
export type SystemReason =
  /** Login resolves a user by email before any tenant is known. */
  | 'auth.login_lookup'
  /** Refresh and the email/password/deletion tokens are found by hash. */
  | 'auth.refresh_lookup'
  | 'auth.token_lookup'
  /** Creating a tenant necessarily happens outside every tenant. */
  | 'company.registration'
  /** Background jobs run with no request and therefore no tenant. */
  | 'queue.account_purge'
  | 'queue.token_cleanup'
  /** Platform administration, always audited by the caller. */
  | 'root.admin_action';

/**
 * Runs a callback with row-level security bypassed.
 *
 * This is the only place in the codebase permitted to do so. Keeping it in one
 * file, with a closed set of reasons, means `grep runAsSystem` yields a short
 * list that can actually be reviewed — the alternative, a general-purpose
 * helper, turns "bypass isolation" into a routine call.
 *
 * The bypass is deliberately narrow in scope, not just in permission: callers
 * should read the minimum needed to discover the tenant, then continue inside
 * the tenant context rather than doing their work in bypass.
 */
@Injectable()
export class SystemContextService {
  private readonly logger = new Logger(SystemContextService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
  ) {}

  async runAsSystem<T>(
    reason: SystemReason,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const existing = this.tenantContext.getOrNull();

    // Inside a request, reuse its transaction: opening a second one would
    // deadlock against rows the request already holds, and the work would
    // commit separately from the request that triggered it.
    if (existing) {
      return this.withinExistingTransaction(existing.manager, reason, fn);
    }

    // Outside a request — a queue worker or a CLI script — there is no
    // transaction yet, so this owns one.
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
      return this.tenantContext.run(
        { companyId: null, userId: null, bypass: true, manager },
        () => fn(manager),
      );
    });
  }

  private async withinExistingTransaction<T>(
    manager: EntityManager,
    reason: SystemReason,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const previous = this.tenantContext.get();

    // The savepoint exists to contain a failure, not to scope the bypass.
    //
    // PostgreSQL rolls back a `set_config(..., is_local => true)` made *inside*
    // a savepoint when that savepoint is released — settings changed within it
    // are undone along with everything else. Setting the flag before the
    // savepoint keeps it in force for the block, and `restoreTenant` below is
    // what turns it off again afterwards.
    const savepoint = `system_ctx_${Date.now().toString(36)}`;
    await manager.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
    await manager.query(`SAVEPOINT "${savepoint}"`);

    try {
      const result = await this.tenantContext.run(
        { ...previous, bypass: true, manager },
        () => fn(manager),
      );
      await manager.query(`RELEASE SAVEPOINT "${savepoint}"`);
      await this.restoreTenant(manager, previous.companyId);
      return result;
    } catch (err: unknown) {
      try {
        await manager.query(`ROLLBACK TO SAVEPOINT "${savepoint}"`);
        await this.restoreTenant(manager, previous.companyId);
      } catch {
        // The transaction is already failing; surface the original error.
      }
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), reason },
        'System-context block failed',
      );
      throw err;
    }
  }

  /**
   * `SET LOCAL` is not undone by releasing a savepoint, so the tenant has to
   * be reasserted explicitly once the bypass is over.
   */
  private async restoreTenant(
    manager: EntityManager,
    companyId: string | null,
  ): Promise<void> {
    await manager.query(`SELECT set_config('app.bypass_rls', 'off', true)`);
    if (companyId) {
      await manager.query(
        `SELECT set_config('app.current_company_id', $1, true)`,
        [companyId],
      );
    } else {
      await manager.query(
        `SELECT set_config('app.current_company_id', '', true)`,
      );
    }
  }
}
