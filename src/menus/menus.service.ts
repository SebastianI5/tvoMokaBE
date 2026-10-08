import { Injectable, NotFoundException } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { MenuItem } from './entities/menu-item.entity';
import { PermissionKey } from '../rbac/permissions.catalog';
import { TenantContextService } from '../tenancy/tenant-context';

export type MenuTreeNode = {
  id: string;
  code: string;
  route: string | null;
  icon: string | null;
  labelKey: string;
  requiredPermission: string | null;
  sortOrder: number;
  children: MenuTreeNode[];
};

@Injectable()
export class MenusService {
  constructor(private readonly tenantContext: TenantContextService) {}

  private repo() {
    return this.tenantContext.manager().getRepository(MenuItem);
  }

  /**
   * Platform defaults plus this tenant's own entries.
   *
   * `company_id IS NULL` marks an item seeded for every tenant; a row with a
   * company is either an addition or an override of a default sharing its
   * `code`.
   */
  async findAll() {
    return this.repo().find({
      where: [
        { companyId: IsNull() },
        { companyId: this.tenantContext.requireCompanyId() },
      ],
      order: { sortOrder: 'ASC' },
    });
  }

  async create(input: {
    code: string;
    parentId?: string | null;
    route?: string | null;
    icon?: string | null;
    labelKey: string;
    requiredPermission?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }) {
    const item = this.repo().create({
      // Always the caller's tenant: a company can add to its own menu, never
      // to the platform defaults, which stay NULL.
      companyId: this.tenantContext.requireCompanyId(),
      code: input.code,
      parentId: input.parentId ?? null,
      route: input.route ?? null,
      icon: input.icon ?? null,
      labelKey: input.labelKey,
      requiredPermission: input.requiredPermission ?? null,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
    });
    return this.repo().save(item);
  }

  async update(
    id: string,
    input: {
      parentId?: string | null;
      route?: string | null;
      icon?: string | null;
      labelKey?: string;
      requiredPermission?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    // Scoped to the tenant, so a platform default (company_id IS NULL) is
    // not found here and cannot be edited by a tenant.
    const item = await this.repo().findOne({
      where: { id, companyId: this.tenantContext.requireCompanyId() },
    });
    if (!item) throw new NotFoundException('Menu item not found');
    if (input.parentId !== undefined) item.parentId = input.parentId;
    if (input.route !== undefined) item.route = input.route;
    if (input.icon !== undefined) item.icon = input.icon;
    if (input.labelKey !== undefined) item.labelKey = input.labelKey;
    if (input.requiredPermission !== undefined) {
      item.requiredPermission = input.requiredPermission;
    }
    if (input.sortOrder !== undefined) item.sortOrder = input.sortOrder;
    if (input.isActive !== undefined) item.isActive = input.isActive;
    return this.repo().save(item);
  }

  async treeForPermissions(
    permissions: PermissionKey[],
  ): Promise<MenuTreeNode[]> {
    const items = await this.repo().find({
      where: [
        { isActive: true, companyId: IsNull() },
        { isActive: true, companyId: this.tenantContext.requireCompanyId() },
      ],
      order: { sortOrder: 'ASC' },
    });

    // A tenant row with the same `code` as a platform default replaces it,
    // which is how a company renames or hides an entry without the seed
    // having to know about it.
    const byCode = new Map<string, MenuItem>();
    for (const item of items) {
      const existing = byCode.get(item.code);
      if (!existing || (!existing.companyId && item.companyId)) {
        byCode.set(item.code, item);
      }
    }
    const resolved = [...byCode.values()].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );

    const allowed = resolved.filter(
      (item) =>
        !item.requiredPermission ||
        permissions.includes(item.requiredPermission as PermissionKey),
    );

    const byParent = new Map<string | null, MenuItem[]>();
    for (const item of allowed) {
      const key = item.parentId;
      const list = byParent.get(key) ?? [];
      list.push(item);
      byParent.set(key, list);
    }

    const build = (parentId: string | null): MenuTreeNode[] =>
      (byParent.get(parentId) ?? []).map((item) => ({
        id: item.id,
        code: item.code,
        route: item.route,
        icon: item.icon,
        labelKey: item.labelKey,
        requiredPermission: item.requiredPermission,
        sortOrder: item.sortOrder,
        children: build(item.id),
      }));

    return build(null);
  }
}
