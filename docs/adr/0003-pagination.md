# ADR 0003 — Page/limit pagination for list endpoints

## Status

Accepted

## Context

List endpoints returned whole tables: `GET /users` had no limit at all and
`GET /audit` was capped at a hardcoded `take: 100` with no way to page past it.
Neither offered search, filtering or sorting, so every product built on this
boilerplate had to reinvent them per resource — and `audit_logs` grows without
bound.

## Decision

Offset pagination (`?page=&limit=`) with typed per-resource filters, over a
`{ data, meta }` envelope.

- `common/pagination` owns the shared parts: `PaginationQueryDto` (page, limit,
  sort, order, search), the `paginate()` helper and the Swagger decorator.
- Each resource extends the base DTO to declare its own filters. The global
  `ValidationPipe` runs `forbidNonWhitelisted`, so an undeclared parameter is a
  400 rather than a silently ignored filter.
- `?sort=` is resolved against a per-resource whitelist mapping API keys to
  qualified columns. A caller-supplied string never reaches `ORDER BY`.
- `limit` is capped at 100.
- Queries joining a to-many relation pass `distinct: true`, which counts
  `DISTINCT` primary keys instead of joined rows.

Cursor pagination was rejected: the admin UI needs a total count and direct page
access, and the data volumes here do not justify losing either.

## Consequences

- List responses are objects, not arrays — a breaking change for any client,
  and the reason `openapi/openapi.json` must be regenerated alongside.
- Every new list endpoint gets pagination for free, but must declare its sort
  whitelist: omitting one is a security bug, not a missing feature.
- `audit_logs` and `users` carry indexes matching the supported filters
  (migration `1758572000000-PaginationIndexes`). New filters need new indexes.
- Sorting adds the primary key as a tie-breaker, so rows cannot repeat or
  vanish across pages when the sort column has duplicates.
