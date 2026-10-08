export const PERMISSIONS = {
  USERS_READ: 'users:read',
  USERS_WRITE: 'users:write',
  USERS_DELETE: 'users:delete',
  ROLES_MANAGE: 'roles:manage',
  MENU_MANAGE: 'menu:manage',
  MENU_READ: 'menu:read',
  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',
  AUDIT_READ: 'audit:read',
} as const;

/**
 * Capabilities that exist only at the platform level.
 *
 * These are never assignable to a company role. The prefix is load-bearing:
 * `isTenantAssignable` rejects anything starting with `platform:`, so a new
 * platform capability is excluded by default rather than by remembering to
 * add it to a list.
 */
export const PLATFORM_PERMISSIONS = {
  PLATFORM_COMPANIES_READ: 'platform:companies:read',
  PLATFORM_COMPANIES_WRITE: 'platform:companies:write',
  PLATFORM_COMPANIES_SUSPEND: 'platform:companies:suspend',
  PLATFORM_AUDIT_READ: 'platform:audit:read',
} as const;

export type TenantPermissionKey =
  (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
export type PlatformPermissionKey =
  (typeof PLATFORM_PERMISSIONS)[keyof typeof PLATFORM_PERMISSIONS];
export type PermissionKey = TenantPermissionKey | PlatformPermissionKey;

export const TENANT_PERMISSION_KEYS: TenantPermissionKey[] =
  Object.values(PERMISSIONS);
export const PLATFORM_PERMISSION_KEYS: PlatformPermissionKey[] =
  Object.values(PLATFORM_PERMISSIONS);

export const ALL_PERMISSION_KEYS: PermissionKey[] = [
  ...TENANT_PERMISSION_KEYS,
  ...PLATFORM_PERMISSION_KEYS,
];

/**
 * Whether a company may grant this capability to one of its own roles.
 *
 * Checked in three independent places — the service, the permission listing
 * and the RLS policy on `roles` — because privilege escalation is the failure
 * this boilerplate can least afford to get wrong.
 */
export const isTenantAssignable = (key: string): key is TenantPermissionKey =>
  !key.startsWith('platform:') &&
  (TENANT_PERMISSION_KEYS as string[]).includes(key);

export const PERMISSION_META: Record<
  PermissionKey,
  { module: string; description: string }
> = {
  [PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_READ]: {
    module: 'platform',
    description: 'View every company on the platform',
  },
  [PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_WRITE]: {
    module: 'platform',
    description: 'Create and update companies',
  },
  [PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_SUSPEND]: {
    module: 'platform',
    description: 'Suspend or reinstate a company',
  },
  [PLATFORM_PERMISSIONS.PLATFORM_AUDIT_READ]: {
    module: 'platform',
    description: 'Read the audit log across every tenant',
  },
  [PERMISSIONS.USERS_READ]: {
    module: 'users',
    description: 'View users',
  },
  [PERMISSIONS.USERS_WRITE]: {
    module: 'users',
    description: 'Create and update users',
  },
  [PERMISSIONS.USERS_DELETE]: {
    module: 'users',
    description: 'Delete users',
  },
  [PERMISSIONS.ROLES_MANAGE]: {
    module: 'rbac',
    description: 'Manage roles and assignments',
  },
  [PERMISSIONS.MENU_MANAGE]: {
    module: 'menus',
    description: 'Manage menu configuration',
  },
  [PERMISSIONS.MENU_READ]: {
    module: 'menus',
    description: 'Read navigation menu',
  },
  [PERMISSIONS.SETTINGS_READ]: {
    module: 'settings',
    description: 'View organization settings',
  },
  [PERMISSIONS.SETTINGS_WRITE]: {
    module: 'settings',
    description: 'Update organization settings',
  },
  [PERMISSIONS.AUDIT_READ]: {
    module: 'audit',
    description: 'View audit log',
  },
};

export const SYSTEM_ROLES = {
  /**
   * Platform administration, outside tenancy. Created only by `seed:root`;
   * no API path assigns it.
   */
  ROOT: 'ROOT',
  /** Owner *of a company* — the account created when a company registers. */
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  MEMBER: 'MEMBER',
  VIEWER: 'VIEWER',
} as const;

export const ROLE_PERMISSION_MAP: Record<string, PermissionKey[]> = {
  [SYSTEM_ROLES.ROOT]: [...ALL_PERMISSION_KEYS],
  // Every tenant capability, and deliberately no platform capability: OWNER
  // used to be `ALL_PERMISSION_KEYS`, which under multi-tenancy would hand
  // every company owner the keys to the platform.
  [SYSTEM_ROLES.OWNER]: [...TENANT_PERMISSION_KEYS],
  [SYSTEM_ROLES.ADMIN]: [
    PERMISSIONS.USERS_READ,
    PERMISSIONS.USERS_WRITE,
    PERMISSIONS.USERS_DELETE,
    PERMISSIONS.ROLES_MANAGE,
    PERMISSIONS.MENU_MANAGE,
    PERMISSIONS.MENU_READ,
    PERMISSIONS.SETTINGS_READ,
    PERMISSIONS.SETTINGS_WRITE,
    PERMISSIONS.AUDIT_READ,
  ],
  [SYSTEM_ROLES.MEMBER]: [
    PERMISSIONS.USERS_READ,
    PERMISSIONS.MENU_READ,
    PERMISSIONS.SETTINGS_READ,
  ],
  [SYSTEM_ROLES.VIEWER]: [PERMISSIONS.MENU_READ, PERMISSIONS.SETTINGS_READ],
};
