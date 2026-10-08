import { SetMetadata } from '@nestjs/common';
import { PermissionKey } from '../../rbac/permissions.catalog';

export const PERMISSIONS_KEY = 'permissions';
export const RequirePermissions = (...permissions: PermissionKey[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
