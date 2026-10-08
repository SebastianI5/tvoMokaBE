import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { In, IsNull, Not } from 'typeorm';
import { Role } from './entities/role.entity';
import { Permission } from './entities/permission.entity';
import { RolePermission } from './entities/role-permission.entity';
import {
  PermissionKey,
  SYSTEM_ROLES,
  TENANT_PERMISSION_KEYS,
  isTenantAssignable,
} from './permissions.catalog';
import {
  assertNoPrivilegeEscalation,
  assertRoleCodeAllowed,
  assertRoleIsTenantOwned,
  assertTenantAssignable,
} from './escalation-policy';
import { TenantContextService } from '../tenancy/tenant-context';

@Injectable()
export class RbacService {
  constructor(private readonly tenantContext: TenantContextService) {}

  private roles() {
    return this.tenantContext.manager().getRepository(Role);
  }

  private permissions() {
    return this.tenantContext.manager().getRepository(Permission);
  }

  private rolePermissions() {
    return this.tenantContext.manager().getRepository(RolePermission);
  }

  /**
   * System roles (shared, company_id IS NULL) plus this tenant's own.
   *
   * ROOT is filtered out: it is a platform role, and a company admin has no
   * use for a role they can neither assign nor modify. Listing it would only
   * invite attempts to use it.
   */
  listRoles() {
    return this.roles().find({
      where: [
        { companyId: IsNull(), code: Not(SYSTEM_ROLES.ROOT) },
        { companyId: this.tenantContext.requireCompanyId() },
      ],
      relations: { rolePermissions: { permission: true } },
      order: { code: 'ASC' },
    });
  }

  /**
   * Platform capabilities are filtered out rather than merely rejected on
   * assignment: a company admin should not learn they exist from an API that
   * lists them and then refuses them.
   */
  listPermissions() {
    return this.permissions().find({
      where: { key: In(TENANT_PERMISSION_KEYS) },
      order: { key: 'ASC' },
    });
  }

  async createRole(
    input: { code: string; name: string; permissionKeys?: string[] },
    actorPermissions: readonly PermissionKey[],
  ) {
    const code = input.code.trim().toUpperCase();
    assertRoleCodeAllowed(code);

    const keys = [...new Set(input.permissionKeys ?? [])];
    assertTenantAssignable(keys);
    assertNoPrivilegeEscalation(actorPermissions, keys);

    const companyId = this.tenantContext.requireCompanyId();
    const existing = await this.roles().findOne({ where: { code, companyId } });
    if (existing) {
      throw new BadRequestException(`Role ${code} already exists`);
    }

    const role = await this.roles().save(
      this.roles().create({
        code,
        name: input.name,
        companyId,
        isSystem: false,
      }),
    );
    await this.replacePermissions(role, keys);
    return this.findRole(role.id);
  }

  async updateRole(
    roleId: string,
    input: { name?: string; permissionKeys?: string[] },
    actorPermissions: readonly PermissionKey[],
  ) {
    const role = await this.requireTenantRole(roleId);

    if (input.name !== undefined) {
      role.name = input.name;
      await this.roles().save(role);
    }

    if (input.permissionKeys !== undefined) {
      const keys = [...new Set(input.permissionKeys)];
      assertTenantAssignable(keys);
      assertNoPrivilegeEscalation(actorPermissions, keys);
      await this.replacePermissions(role, keys);
    }

    return this.findRole(roleId);
  }

  async deleteRole(roleId: string) {
    const role = await this.requireTenantRole(roleId);
    await this.roles().delete({ id: role.id });
    return { message: 'Role deleted' };
  }

  async setRolePermissions(
    roleId: string,
    permissionKeys: string[],
    actorPermissions: readonly PermissionKey[],
  ) {
    const role = await this.requireTenantRole(roleId);

    const keys = [...new Set(permissionKeys)];
    assertTenantAssignable(keys);
    assertNoPrivilegeEscalation(actorPermissions, keys);

    await this.replacePermissions(role, keys);
    return this.findRole(roleId);
  }

  /**
   * Loads a role the current tenant is allowed to modify.
   *
   * A system role is visible to every tenant but owned by none, so it is
   * rejected here rather than being silently absent — previously only OWNER
   * was protected, leaving ADMIN, MEMBER and VIEWER editable by any admin of
   * any company, for everyone.
   */
  private async requireTenantRole(roleId: string): Promise<Role> {
    const role = await this.roles().findOne({
      where: [
        { id: roleId, companyId: this.tenantContext.requireCompanyId() },
        { id: roleId, companyId: IsNull() },
      ],
    });
    if (!role) throw new NotFoundException('Role not found');
    assertRoleIsTenantOwned(role);
    return role;
  }

  private async replacePermissions(role: Role, keys: string[]) {
    const permissions = keys.length
      ? await this.permissions().find({ where: { key: In(keys) } })
      : [];
    if (permissions.length !== keys.length) {
      throw new BadRequestException('One or more permissions are invalid');
    }

    await this.rolePermissions().delete({ role: { id: role.id } });
    if (permissions.length) {
      await this.rolePermissions().save(
        permissions.map((permission) =>
          this.rolePermissions().create({
            role,
            permission,
            companyId: role.companyId,
          }),
        ),
      );
    }
  }

  private findRole(roleId: string) {
    return this.roles().findOne({
      where: { id: roleId },
      relations: { rolePermissions: { permission: true } },
    });
  }

  /** Guards against a listing exposing a capability a tenant cannot hold. */
  static assertListingIsTenantSafe(keys: string[]): void {
    const leaked = keys.filter((key) => !isTenantAssignable(key));
    if (leaked.length) {
      throw new Error(
        `Platform permissions leaked into tenant listing: ${leaked.join(', ')}`,
      );
    }
  }
}
