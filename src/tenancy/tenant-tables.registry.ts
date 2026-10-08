/**
 * Declares how every table relates to tenancy.
 *
 * This registry is what the tenancy conformance test checks the live database
 * against: a table that is neither listed as global nor carries a `company_id`
 * is reported as a mistake. That is the check which catches the table someone
 * adds months from now without thinking about isolation — the failure mode a
 * boilerplate has to defend against, because whoever hits it will not have
 * read this file.
 *
 * Keep it in sync when adding a table. There is no way to derive these
 * classifications automatically: whether a table is deliberately global or
 * accidentally unscoped is a design decision, not a property of the schema.
 */

/** Tables that legitimately hold no tenant discriminator. */
export const GLOBAL_TABLES = [
  // Capability catalogue, seeded from code. A tenant inventing its own
  // permission keys would produce capabilities no controller ever checks.
  'permissions',
  // The tenant root itself: isolated by `id`, not by `company_id`.
  'companies',
  // TypeORM's bookkeeping.
  'migrations',
] as const;

/**
 * Tables where `company_id IS NULL` is meaningful and permanent, rather than a
 * row that has not been backfilled yet.
 *
 *  - `roles`: NULL is a system role shared by every tenant.
 *  - `role_permissions`: mirrors the `company_id` of the role it belongs to.
 *  - `menu_items`: NULL is a platform default a tenant may override.
 *  - `audit_logs`: NULL is a platform-level event belonging to no tenant.
 */
export const HYBRID_TABLES = [
  'roles',
  'role_permissions',
  'menu_items',
  'audit_logs',
] as const;

/** Tables whose every row belongs to exactly one tenant. */
export const TENANT_TABLES = [
  'users',
  'user_roles',
  'refresh_tokens',
  'auth_tokens',
] as const;

/**
 * Indexes deliberately not prefixed with `company_id`, with the reason why.
 *
 * The conformance test reports any unprefixed index on a tenant table unless
 * it is listed here, so an exception has to be argued for in writing rather
 * than accumulating silently.
 */
export const INDEX_EXCEPTIONS: Record<string, string> = {
  idx_refresh_tokens_token_hash:
    'Looked up by token hash before the tenant is known (AuthService.refresh).',
  idx_auth_tokens_token_hash:
    'Looked up by token hash before the tenant is known (AuthService.consumeAuthToken).',
  uq_users_email_global:
    'Login resolves a user by email before any tenant context exists — see ADR 0004 §C.4.',
  user_roles_user_id_role_id_key:
    'Both columns are already tenant-scoped, so the pair is unique without company_id; adding it would weaken the constraint rather than strengthen it.',
  role_permissions_role_id_permission_id_key:
    'Same reasoning: role_id is tenant-scoped, so the pair is unique on its own.',
};

export type GlobalTable = (typeof GLOBAL_TABLES)[number];
export type HybridTable = (typeof HYBRID_TABLES)[number];
export type TenantTable = (typeof TENANT_TABLES)[number];
