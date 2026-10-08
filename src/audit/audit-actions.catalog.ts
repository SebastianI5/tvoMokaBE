/**
 * Source of truth for audit log action keys.
 *
 * Mirrored by the frontend (`core/audit/audit-actions.catalog.ts`) so the
 * action filter can render a typed dropdown with translated labels instead of
 * a free-text field. Same contract discipline as `rbac/permissions.catalog.ts`.
 *
 * Action keys are written into `audit_logs.action` and are therefore part of
 * the stored history: rename with care, and keep `LEGACY_AUDIT_ACTIONS` in
 * sync so old rows stay filterable.
 */
export const AUDIT_ACTIONS = {
  AUTH_REGISTER: 'auth.register',
  AUTH_LOGIN: 'auth.login',
  AUTH_LOGIN_FAILED: 'auth.login_failed',
  AUTH_VERIFY_EMAIL: 'auth.verify_email',
  AUTH_REFRESH_REUSE_DETECTED: 'auth.refresh_reuse_detected',
  AUTH_ACCOUNT_DELETION_SCHEDULED: 'auth.account_deletion_scheduled',
  AUTH_ACCOUNT_DELETION_CANCELLED: 'auth.account_deletion_cancelled',

  USERS_CREATED: 'users.created',
  USERS_ACTIVATED: 'users.activated',
  USERS_STATUS_UPDATED: 'users.status_updated',
  USERS_ROLES_ASSIGNED: 'users.roles_assigned',
  USERS_PURGED: 'users.purged',

  RBAC_ROLE_PERMISSIONS_UPDATED: 'rbac.role_permissions_updated',
  RBAC_ROLE_CREATED: 'rbac.role_created',
  RBAC_ROLE_UPDATED: 'rbac.role_updated',
  RBAC_ROLE_DELETED: 'rbac.role_deleted',
  COMPANY_REGISTERED: 'company.registered',
  COMPANY_SUSPENDED: 'company.suspended',
  COMPANY_REINSTATED: 'company.reinstated',
  PLATFORM_ACTION: 'platform.action',

  SETTINGS_UPDATED: 'settings.updated',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export const ALL_AUDIT_ACTIONS: AuditAction[] = Object.values(AUDIT_ACTIONS);

/**
 * Action keys written by earlier versions and still present in stored history.
 * Accepted by the `?action=` filter but never emitted by new code.
 *
 * `user.purged` predates the `users.*` naming convention. Existing rows are
 * deliberately left untouched: an audit trail is evidence, and rewriting it
 * retroactively would defeat its purpose.
 */
export const LEGACY_AUDIT_ACTIONS = ['user.purged'] as const;

export type LegacyAuditAction = (typeof LEGACY_AUDIT_ACTIONS)[number];

/** Every value the `?action=` filter accepts, current plus historical. */
export const FILTERABLE_AUDIT_ACTIONS: string[] = [
  ...ALL_AUDIT_ACTIONS,
  ...LEGACY_AUDIT_ACTIONS,
];

export const AUDIT_ACTION_META: Record<
  AuditAction,
  { module: string; description: string }
> = {
  [AUDIT_ACTIONS.AUTH_REGISTER]: {
    module: 'auth',
    description: 'Account registered',
  },
  [AUDIT_ACTIONS.AUTH_LOGIN]: { module: 'auth', description: 'User logged in' },
  [AUDIT_ACTIONS.AUTH_LOGIN_FAILED]: {
    module: 'auth',
    description: 'Failed login attempt',
  },
  [AUDIT_ACTIONS.AUTH_VERIFY_EMAIL]: {
    module: 'auth',
    description: 'Email address verified',
  },
  [AUDIT_ACTIONS.AUTH_REFRESH_REUSE_DETECTED]: {
    module: 'auth',
    description: 'Refresh token reuse detected',
  },
  [AUDIT_ACTIONS.AUTH_ACCOUNT_DELETION_SCHEDULED]: {
    module: 'auth',
    description: 'Account deletion scheduled',
  },
  [AUDIT_ACTIONS.AUTH_ACCOUNT_DELETION_CANCELLED]: {
    module: 'auth',
    description: 'Account deletion cancelled',
  },
  [AUDIT_ACTIONS.USERS_CREATED]: {
    module: 'users',
    description: 'User created by an administrator',
  },
  [AUDIT_ACTIONS.USERS_ACTIVATED]: {
    module: 'users',
    description: 'User activated',
  },
  [AUDIT_ACTIONS.USERS_STATUS_UPDATED]: {
    module: 'users',
    description: 'User status changed',
  },
  [AUDIT_ACTIONS.USERS_ROLES_ASSIGNED]: {
    module: 'users',
    description: 'Roles assigned to a user',
  },
  [AUDIT_ACTIONS.USERS_PURGED]: {
    module: 'users',
    description: 'User data purged after retention window',
  },
  [AUDIT_ACTIONS.RBAC_ROLE_PERMISSIONS_UPDATED]: {
    module: 'rbac',
    description: 'Role permissions updated',
  },
  [AUDIT_ACTIONS.RBAC_ROLE_CREATED]: {
    module: 'rbac',
    description: 'Custom role created',
  },
  [AUDIT_ACTIONS.RBAC_ROLE_UPDATED]: {
    module: 'rbac',
    description: 'Custom role updated',
  },
  [AUDIT_ACTIONS.RBAC_ROLE_DELETED]: {
    module: 'rbac',
    description: 'Custom role deleted',
  },
  [AUDIT_ACTIONS.COMPANY_REGISTERED]: {
    module: 'companies',
    description: 'Company registered',
  },
  [AUDIT_ACTIONS.COMPANY_SUSPENDED]: {
    module: 'companies',
    description: 'Company suspended',
  },
  [AUDIT_ACTIONS.COMPANY_REINSTATED]: {
    module: 'companies',
    description: 'Company reinstated',
  },
  [AUDIT_ACTIONS.PLATFORM_ACTION]: {
    module: 'platform',
    description: 'Platform administration action',
  },
  [AUDIT_ACTIONS.SETTINGS_UPDATED]: {
    module: 'settings',
    description: 'Organization settings updated',
  },
};
