import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import type { EntityManager } from 'typeorm';

/**
 * Why the context carries an EntityManager.
 *
 * Row-level security reads the tenant from `app.current_company_id`, which is
 * set with `SET LOCAL` and therefore only lives for the duration of a
 * transaction. TypeORM hands out connections from a shared pool, so a value
 * set outside a transaction would leak into whichever request borrows that
 * connection next — the classic RLS-behind-a-pool vulnerability.
 *
 * The request therefore owns one transaction, and every query belonging to it
 * must run through that transaction's manager. A repository obtained straight
 * from the DataSource would take a different pooled connection, where the
 * tenant variable is unset and RLS yields no rows at all.
 */
export interface TenantContextValue {
  /** Null before the tenant guard resolves it, and for platform-level work. */
  readonly companyId: string | null;
  readonly userId: string | null;
  /** True only inside `SystemContextService.runAsSystem`. */
  readonly bypass: boolean;
  /** The manager bound to this request's transaction. */
  readonly manager: EntityManager;
}

@Injectable()
export class TenantContextService {
  private readonly als = new AsyncLocalStorage<TenantContextValue>();

  run<T>(value: TenantContextValue, fn: () => Promise<T>): Promise<T> {
    return this.als.run(value, fn);
  }

  /**
   * Replaces the current value for the remainder of the enclosing `run`.
   *
   * The tenant is not known when the transaction opens: it arrives with the
   * JWT, which is decoded by a guard, and guards run after middleware. Rather
   * than decode the token a second time in middleware — duplicating signature
   * verification and risking the two copies diverging — the guard narrows the
   * context that is already in place.
   */
  set(value: TenantContextValue): void {
    const store = this.als.getStore();
    if (!store) {
      throw new InternalServerErrorException(
        'No tenant context is active. TenantTransactionMiddleware must run ' +
          'before anything that touches tenant state.',
      );
    }
    Object.assign(store, value);
  }

  /**
   * Enters a tenant discovered mid-request, and tells the database about it.
   *
   * Login is the case this exists for: the account is found in a bypass block
   * because no tenant is known yet, and everything after it — issuing tokens,
   * writing audit rows, reloading the user — belongs to that account's
   * company. Without this the request would continue with a null tenant and
   * RLS would reject those writes.
   */
  async enterCompany(companyId: string): Promise<void> {
    const current = this.get();
    this.set({ ...current, companyId, bypass: false });
    await current.manager.query(
      `SELECT set_config('app.current_company_id', $1, true)`,
      [companyId],
    );
    await current.manager.query(
      `SELECT set_config('app.bypass_rls', 'off', true)`,
    );
  }

  getOrNull(): TenantContextValue | null {
    return this.als.getStore() ?? null;
  }

  get(): TenantContextValue {
    const store = this.als.getStore();
    if (!store) {
      throw new InternalServerErrorException(
        'No tenant context is active. Code reached a tenant-scoped query ' +
          'outside a request, or outside SystemContextService.runAsSystem().',
      );
    }
    return store;
  }

  /**
   * The manager every tenant-scoped query must use.
   *
   * Using the DataSource directly is the mistake this method exists to
   * prevent: it silently takes a connection with no tenant set, and RLS then
   * returns nothing — a bug that reads like missing data rather than a
   * misrouted query.
   */
  manager(): EntityManager {
    return this.get().manager;
  }

  /** Throws rather than silently returning every tenant's rows. */
  requireCompanyId(): string {
    const { companyId, bypass } = this.get();
    if (!companyId) {
      throw new InternalServerErrorException(
        bypass
          ? 'requireCompanyId() called inside a system-context block, which ' +
              'deliberately has no tenant. Pass the company id explicitly.'
          : 'No company in the current tenant context.',
      );
    }
    return companyId;
  }

  isBypass(): boolean {
    return this.getOrNull()?.bypass ?? false;
  }
}
