export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export function buildMeta(
  page: number,
  limit: number,
  total: number,
): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1 && total > 0,
  };
}

/** Map the rows of a paginated result while keeping `meta` intact. */
export function mapPaginated<T, R>(
  result: PaginatedResult<T>,
  fn: (row: T) => R,
): PaginatedResult<R> {
  return { data: result.data.map(fn), meta: result.meta };
}
