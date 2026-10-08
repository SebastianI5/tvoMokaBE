import { InternalServerErrorException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantContextService } from './tenant-context';
import { TenantRepository } from './tenant-repository';

/**
 * `TenantRepository` is what `docs/NEW_PRODUCT_CHECKLIST.md` tells the next
 * developer to extend, but no service extends it yet — so nothing exercised it
 * and a mistake here would first appear in whichever feature adopted it. These
 * tests cover the two behaviours that make it worth extending at all: queries
 * go through the request's manager, and a missing tenant raises rather than
 * quietly widening the scope.
 */
describe('TenantRepository', () => {
  class Widget {
    id!: string;
    companyId!: string;
  }

  /** Records what the base class asked the manager for. */
  function managerStub() {
    const calls: { alias?: string; where?: string; params?: unknown } = {};
    // Typed explicitly so `where` returning the builder is not an `any`.
    const queryBuilder: { where(condition: string, params: unknown): unknown } =
      {
        where(condition: string, params: unknown) {
          calls.where = condition;
          calls.params = params;
          return queryBuilder;
        },
      };
    const repository = {
      createQueryBuilder(alias: string) {
        calls.alias = alias;
        return queryBuilder;
      },
      create: (data: unknown) => data,
    };
    const manager = {
      getRepository: () => repository,
    } as unknown as EntityManager;
    return { manager, calls, repository };
  }

  class WidgetRepo extends TenantRepository<Widget> {
    constructor(ctx: TenantContextService) {
      super(Widget, ctx);
    }
    // The protected surface is what subclasses use; exposed for the assertions.
    publicScoped(alias: string) {
      return this.scoped(alias);
    }
    publicCreateScoped(data: Partial<Widget>) {
      return this.createScoped(data);
    }
  }

  it('constrains a query builder to the current tenant', async () => {
    const { manager, calls } = managerStub();
    const ctx = new TenantContextService();

    await ctx.run(
      { companyId: 'company-a', userId: 'u1', bypass: false, manager },
      () => {
        new WidgetRepo(ctx).publicScoped('w');
        return Promise.resolve();
      },
    );

    // The explicit predicate is not redundant with RLS: it is what lets the
    // planner use the composite indexes, all of which lead with company_id.
    expect(calls.alias).toBe('w');
    expect(calls.where).toBe('w.company_id = :__companyId');
    expect(calls.params).toEqual({ __companyId: 'company-a' });
  });

  it('stamps the tenant onto a created entity', async () => {
    const { manager } = managerStub();
    const ctx = new TenantContextService();

    const created = await ctx.run(
      { companyId: 'company-b', userId: null, bypass: false, manager },
      () =>
        Promise.resolve(new WidgetRepo(ctx).publicCreateScoped({ id: 'w1' })),
    );

    expect(created).toEqual({ id: 'w1', companyId: 'company-b' });
  });

  it('refuses to build a query when no tenant is set', async () => {
    const { manager } = managerStub();
    const ctx = new TenantContextService();

    // The important case: without a tenant the query must raise, not run
    // unscoped. RLS would return nothing, which reads as missing data rather
    // than as the misrouted query it is.
    await ctx.run(
      { companyId: null, userId: null, bypass: false, manager },
      () => {
        expect(() => new WidgetRepo(ctx).publicScoped('w')).toThrow(
          InternalServerErrorException,
        );
        return Promise.resolve();
      },
    );
  });

  it('refuses inside a system context, which deliberately has no tenant', async () => {
    const { manager } = managerStub();
    const ctx = new TenantContextService();

    await ctx.run(
      { companyId: null, userId: null, bypass: true, manager },
      () => {
        // A bypass block spans every tenant, so a scoped helper there is a bug:
        // the caller has to pass the company explicitly.
        expect(() => new WidgetRepo(ctx).publicScoped('w')).toThrow(
          /system-context/i,
        );
        return Promise.resolve();
      },
    );
  });

  it('throws outside any request rather than reaching the database', () => {
    const ctx = new TenantContextService();
    expect(() => new WidgetRepo(ctx).publicScoped('w')).toThrow(
      InternalServerErrorException,
    );
  });
});
