import type {
  DeepPartial,
  EntityTarget,
  ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { TenantContextService } from './tenant-context';

/**
 * Base class for services querying tenant-scoped tables.
 *
 * Row-level security already makes cross-tenant reads impossible, so why
 * filter in the application too? Two reasons, and neither is redundancy:
 *
 *  - The planner cannot see through an RLS policy as well as it can through a
 *    predicate in the query. With `company_id` stated explicitly, the
 *    composite indexes — all of which lead with `company_id` — get used.
 *  - Without a filter, a lookup for a row belonging to another tenant returns
 *    `undefined` instead of raising, and the service reports "not found" for
 *    a row that exists. Same HTTP status, but the application cannot tell a
 *    genuine miss from a misrouted query, and neither can the logs.
 *
 * RLS remains the thing that actually enforces isolation. This class exists so
 * that a mistake shows up as a failing test rather than as silence.
 */
export abstract class TenantRepository<T extends ObjectLiteral> {
  protected constructor(
    private readonly entity: EntityTarget<T>,
    protected readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Always resolved through the context, never injected.
   *
   * An injected repository is bound to the DataSource and would take its own
   * pooled connection — one where the request's `SET LOCAL` never ran, and
   * where RLS therefore returns nothing.
   */
  protected repo(): Repository<T> {
    return this.tenantContext.manager().getRepository(this.entity);
  }

  protected companyId(): string {
    return this.tenantContext.requireCompanyId();
  }

  /** A query builder already constrained to the current tenant. */
  protected scoped(alias: string): SelectQueryBuilder<T> {
    return this.repo()
      .createQueryBuilder(alias)
      .where(`${alias}.company_id = :__companyId`, {
        __companyId: this.companyId(),
      });
  }

  /** Creates an entity with the tenant already stamped on it. */
  protected createScoped(data: DeepPartial<T>): T {
    return this.repo().create({
      ...data,
      companyId: this.companyId(),
    } as DeepPartial<T>);
  }
}
