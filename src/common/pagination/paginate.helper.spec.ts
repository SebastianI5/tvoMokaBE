import { BadRequestException } from '@nestjs/common';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { paginate } from './paginate.helper';
import { buildMeta } from './paginated-result';
import { PaginationQueryDto } from './pagination-query.dto';

interface Row extends ObjectLiteral {
  id: string;
}

/** Minimal SelectQueryBuilder double recording the calls paginate() makes. */
function makeQb(result: { data: Row[]; total: number }) {
  const calls = {
    orderBy: [] as Array<[string, string]>,
    addOrderBy: [] as Array<[string, string]>,
    take: undefined as number | undefined,
    skip: undefined as number | undefined,
    cloned: false,
  };

  interface QbDouble {
    alias: string;
    orderBy(column?: string, direction?: string): QbDouble;
    addOrderBy(column: string, direction: string): QbDouble;
    take(n: number): QbDouble;
    skip(n: number): QbDouble;
    clone(): CountQbDouble;
    getManyAndCount(): Promise<[Row[], number]>;
    getMany(): Promise<Row[]>;
  }

  interface CountQbDouble {
    select(): CountQbDouble;
    orderBy(): CountQbDouble;
    getRawOne(): Promise<{ count: string }>;
  }

  const countQb: CountQbDouble = {
    select: () => countQb,
    orderBy: () => countQb,
    getRawOne: () => Promise.resolve({ count: String(result.total) }),
  };

  const qb: QbDouble = {
    alias: 'user',
    orderBy(column?: string, direction?: string) {
      if (column) calls.orderBy.push([column, direction ?? '']);
      return qb;
    },
    addOrderBy(column: string, direction: string) {
      calls.addOrderBy.push([column, direction]);
      return qb;
    },
    take(n: number) {
      calls.take = n;
      return qb;
    },
    skip(n: number) {
      calls.skip = n;
      return qb;
    },
    clone() {
      calls.cloned = true;
      return countQb;
    },
    getManyAndCount: () => Promise.resolve([result.data, result.total]),
    getMany: () => Promise.resolve(result.data),
  };

  return { qb: qb as unknown as SelectQueryBuilder<Row>, calls };
}

const sortMap = { createdAt: 'user.createdAt', email: 'user.email' };

function query(
  overrides: Partial<PaginationQueryDto> = {},
): PaginationQueryDto {
  return Object.assign(new PaginationQueryDto(), overrides);
}

describe('buildMeta', () => {
  it('reports no pages for an empty result set', () => {
    expect(buildMeta(1, 25, 0)).toEqual({
      page: 1,
      limit: 25,
      total: 0,
      totalPages: 0,
      hasNext: false,
      hasPrev: false,
    });
  });

  it('does not invent an extra page when total divides evenly', () => {
    const meta = buildMeta(4, 25, 100);
    expect(meta.totalPages).toBe(4);
    expect(meta.hasNext).toBe(false);
    expect(meta.hasPrev).toBe(true);
  });

  it('rounds a partial last page up', () => {
    expect(buildMeta(1, 25, 101).totalPages).toBe(5);
  });

  it('flags a middle page as having both neighbours', () => {
    const meta = buildMeta(2, 10, 35);
    expect(meta).toMatchObject({ totalPages: 4, hasNext: true, hasPrev: true });
  });
});

describe('paginate', () => {
  it('applies defaults and returns data with meta', async () => {
    const { qb, calls } = makeQb({ data: [{ id: 'a' }], total: 1 });

    const result = await paginate(qb, query(), {
      sortMap,
      defaultSort: 'createdAt',
    });

    expect(result.data).toEqual([{ id: 'a' }]);
    expect(result.meta.page).toBe(1);
    expect(calls.orderBy).toEqual([['user.createdAt', 'DESC']]);
    expect(calls.take).toBe(25);
    expect(calls.skip).toBe(0);
  });

  it('computes the offset from the requested page', async () => {
    const { qb, calls } = makeQb({ data: [], total: 90 });

    await paginate(qb, query({ page: 3, limit: 20 }), {
      sortMap,
      defaultSort: 'createdAt',
    });

    expect(calls.skip).toBe(40);
    expect(calls.take).toBe(20);
  });

  it('honours a whitelisted sort field and ascending order', async () => {
    const { qb, calls } = makeQb({ data: [], total: 0 });

    await paginate(qb, query({ sort: 'email', order: 'asc' }), {
      sortMap,
      defaultSort: 'createdAt',
    });

    expect(calls.orderBy).toEqual([['user.email', 'ASC']]);
  });

  it('rejects a sort field outside the whitelist', async () => {
    const { qb } = makeQb({ data: [], total: 0 });

    await expect(
      paginate(qb, query({ sort: 'passwordHash' }), {
        sortMap,
        defaultSort: 'createdAt',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a SQL fragment smuggled through sort', async () => {
    const { qb } = makeQb({ data: [], total: 0 });

    await expect(
      paginate(qb, query({ sort: 'id; DROP TABLE users' }), {
        sortMap,
        defaultSort: 'createdAt',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('adds the primary key as tie-breaker so pages stay stable', async () => {
    const { qb, calls } = makeQb({ data: [], total: 0 });

    await paginate(qb, query({ sort: 'email' }), {
      sortMap,
      defaultSort: 'createdAt',
    });

    expect(calls.addOrderBy).toEqual([['user.id', 'DESC']]);
  });

  it('counts distinct entities when the query joins a to-many relation', async () => {
    // getManyAndCount() would report the inflated joined-row count here.
    const { qb, calls } = makeQb({ data: [{ id: 'a' }], total: 7 });

    const result = await paginate(qb, query(), {
      sortMap,
      defaultSort: 'createdAt',
      distinct: true,
    });

    expect(calls.cloned).toBe(true);
    expect(result.meta.total).toBe(7);
  });
});
