import { BadRequestException } from '@nestjs/common';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { PaginationQueryDto, SortOrder } from './pagination-query.dto';
import { PaginatedResult, buildMeta } from './paginated-result';

/**
 * Maps an API-facing sort key to the qualified column used in ORDER BY.
 * Keys of this map are the ONLY accepted values of `?sort=` for a resource:
 * anything else is rejected, so no caller-controlled string reaches SQL.
 */
export type SortMap = Record<string, string>;

export interface PaginateOptions {
  /** Allowed `?sort=` keys mapped to qualified columns (e.g. `user.createdAt`). */
  sortMap: SortMap;
  /** Sort key applied when the caller sends none. Must exist in `sortMap`. */
  defaultSort: string;
  defaultOrder?: SortOrder;
  /**
   * Set when the query joins a to-many relation: rows get duplicated, so the
   * count must be done over DISTINCT primary keys and LIMIT/OFFSET must not
   * cut a partially-loaded entity. Costs an extra query, so it is opt-in.
   */
  distinct?: boolean;
}

function resolveSortColumn(
  sortMap: SortMap,
  defaultSort: string,
  requested?: string,
): string {
  if (!requested) {
    const fallback = sortMap[defaultSort];
    if (!fallback) {
      throw new Error(
        `paginate(): defaultSort "${defaultSort}" is not present in sortMap`,
      );
    }
    return fallback;
  }

  const column = sortMap[requested];
  if (!column) {
    throw new BadRequestException(
      `Invalid sort field "${requested}". Allowed: ${Object.keys(sortMap).join(', ')}`,
    );
  }
  return column;
}

/**
 * Applies sorting, LIMIT/OFFSET and counting to a query builder.
 *
 * The caller is responsible for the WHERE clauses; this only owns the parts
 * that every list endpoint must get right the same way.
 */
export async function paginate<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  query: PaginationQueryDto,
  options: PaginateOptions,
): Promise<PaginatedResult<T>> {
  const { sortMap, defaultSort, distinct = false } = options;

  const sortColumn = resolveSortColumn(sortMap, defaultSort, query.sort);
  const order: SortOrder = query.order ?? options.defaultOrder ?? 'desc';
  const direction = order.toUpperCase() as 'ASC' | 'DESC';

  qb.orderBy(sortColumn, direction);

  // Tie-breaker so pages stay stable when the sort column has duplicates:
  // without it, two rows with the same value can swap between pages.
  const primaryAlias = qb.alias;
  const primaryKey = `${primaryAlias}.id`;
  if (sortColumn !== primaryKey) {
    qb.addOrderBy(primaryKey, direction);
  }

  const page = query.page ?? 1;
  const limit = query.limit ?? 25;
  const skip = (page - 1) * limit;

  if (distinct) {
    // `getManyAndCount()` counts joined rows, which over-reports when a
    // to-many join multiplies them. Count distinct entities instead.
    const total = await qb
      .clone()
      .select(`COUNT(DISTINCT ${primaryKey})`, 'count')
      .orderBy()
      .getRawOne<{ count: string }>()
      .then((row) => Number(row?.count ?? 0));

    // `take`/`skip` (not limit/offset) makes TypeORM paginate over distinct
    // entity ids rather than over the joined row set.
    const data = await qb.take(limit).skip(skip).getMany();

    return { data, meta: buildMeta(page, limit, total) };
  }

  const [data, total] = await qb.take(limit).skip(skip).getManyAndCount();

  return { data, meta: buildMeta(page, limit, total) };
}
