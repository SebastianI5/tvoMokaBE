import { User } from '../users/entities/user.entity';
import { Role } from '../rbac/entities/role.entity';
import { Permission } from '../rbac/entities/permission.entity';
import { RolePermission } from '../rbac/entities/role-permission.entity';
import { UserRole } from '../rbac/entities/user-role.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { AuthToken } from '../auth/entities/auth-token.entity';
import { MenuItem } from '../menus/entities/menu-item.entity';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { Company } from '../companies/entities/company.entity';

/**
 * Single source of truth for the entity list.
 *
 * The runtime connection (`app.module.ts`) and the CLI DataSource used by
 * migrations and the seed (`data-source.ts`) must always agree. When the two
 * lists were maintained separately, registering an entity in only one of them
 * failed far from the cause — at query time in one context and not the other.
 */
export const ENTITIES = [
  Company,
  User,
  Role,
  Permission,
  RolePermission,
  UserRole,
  RefreshToken,
  AuthToken,
  MenuItem,
  AuditLog,
];
