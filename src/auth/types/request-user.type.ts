import { PermissionKey } from '../../rbac/permissions.catalog';

export class RequestUser {
  id!: string;
  email!: string;
  status!: string;
  /** The tenant every query for this request must be scoped to. */
  companyId!: string;
  permissions!: PermissionKey[];
  roles!: string[];
}
