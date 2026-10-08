import 'reflect-metadata';
import type { EntityManager } from 'typeorm';
import dataSource from './data-source';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_META,
  ROLE_PERMISSION_MAP,
  SYSTEM_ROLES,
  PERMISSIONS,
} from '../rbac/permissions.catalog';
import { Permission } from '../rbac/entities/permission.entity';
import { Role } from '../rbac/entities/role.entity';
import { RolePermission } from '../rbac/entities/role-permission.entity';
import { Company } from '../companies/entities/company.entity';
import { MenuItem } from '../menus/entities/menu-item.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../rbac/entities/user-role.entity';
import { UserStatus } from '../users/enums/user-status.enum';
import { seedRoot } from './seed-root';
import * as argon2 from 'argon2';

async function seed() {
  await dataSource.initialize();
  await dataSource.transaction(async (manager) => {
    // Row-level security applies to the seed like anything else.
    //
    // Creating the first company is the clearest case: the `platform_insert`
    // policy on `companies` admits an INSERT only under bypass, because
    // creating a tenant is by definition work that belongs to no tenant. The
    // same holds for the system roles and the default menu, whose rows carry
    // `company_id IS NULL` and are writable by nobody.
    //
    // Without this the seed failed with "new row violates row-level security
    // policy for table companies" — step 4 of the README quick start, on a
    // correctly configured database. It went unnoticed because the repository's
    // own `.env` connected as the bootstrap superuser, which bypasses every
    // policy; `seed-root.ts` had the transaction and this one did not.
    await manager.query(`SELECT set_config('app.bypass_rls', 'on', true)`);

    await seedWithin(manager);
  });

  await dataSource.destroy();
  console.log('Seed completed');
}

async function seedWithin(manager: EntityManager) {
  // Repositories come from the transaction, so they share its bypass. Taken
  // from the DataSource they would borrow a different pooled connection, where
  // the setting above was never applied.
  const permRepo = manager.getRepository(Permission);
  const roleRepo = manager.getRepository(Role);
  const rpRepo = manager.getRepository(RolePermission);
  const companyRepo = manager.getRepository(Company);
  const menuRepo = manager.getRepository(MenuItem);
  const userRepo = manager.getRepository(User);
  const userRoleRepo = manager.getRepository(UserRole);

  for (const key of ALL_PERMISSION_KEYS) {
    const meta = PERMISSION_META[key];
    const existing = await permRepo.findOne({ where: { key } });
    if (!existing) {
      await permRepo.save(
        permRepo.create({
          key,
          module: meta.module,
          description: meta.description,
        }),
      );
    }
  }

  const roleDefs = [
    { code: SYSTEM_ROLES.OWNER, name: 'Owner', isSystem: true },
    { code: SYSTEM_ROLES.ADMIN, name: 'Admin', isSystem: true },
    { code: SYSTEM_ROLES.MEMBER, name: 'Member', isSystem: true },
    { code: SYSTEM_ROLES.VIEWER, name: 'Viewer', isSystem: true },
  ];

  for (const def of roleDefs) {
    let role = await roleRepo.findOne({ where: { code: def.code } });
    if (!role) {
      role = await roleRepo.save(roleRepo.create(def));
    }
    const keys = ROLE_PERMISSION_MAP[def.code] ?? [];
    for (const key of keys) {
      const permission = await permRepo.findOneOrFail({ where: { key } });
      const exists = await rpRepo.findOne({
        where: { role: { id: role.id }, permission: { id: permission.id } },
      });
      if (!exists) {
        await rpRepo.save(rpRepo.create({ role, permission }));
      }
    }
  }

  // The tenant every seeded row belongs to. Resolved before the users, since
  // `users.company_id` is NOT NULL.
  //
  // On a fresh database this company already exists: `BackfillDefaultCompany`
  // creates one named "Default" so that `users.company_id` could be made NOT
  // NULL. The branch below therefore never ran on a new installation, and
  // SEED_ORG_NAME was silently ignored — the workspace was always called
  // "Default" no matter what the operator configured. Adopting and renaming
  // the placeholder is what makes the setting mean something.
  // `||` rather than `??`: Docker Compose substitutes an unset variable as an
  // empty string, which `??` would accept as a deliberate empty name.
  const orgName = process.env.SEED_ORG_NAME?.trim() || 'tvoMOKA';
  let company = await companyRepo.findOne({ where: { isPlatform: false } });
  if (!company) {
    company = await companyRepo.save(
      companyRepo.create({
        name: orgName,
        slug: 'tvomoka',
        branding: { primaryColor: '#0f766e', logoUrl: null },
        defaultLocale: 'en',
        featureFlags: {},
      }),
    );
    console.log(`Seeded company ${company.slug}`);
  } else if (company.name === 'Default' && company.name !== orgName) {
    // Only the migration's placeholder is renamed. A company an operator has
    // already named is left alone, so re-seeding never overwrites it.
    company.name = orgName;
    company = await companyRepo.save(company);
    console.log(`Renamed the default company to "${orgName}"`);
  }

  const menuSeed: Array<{
    code: string;
    route: string;
    icon: string;
    labelKey: string;
    requiredPermission: string;
    sortOrder: number;
  }> = [
    {
      code: 'dashboard',
      route: '/app/dashboard',
      icon: 'pi pi-home',
      labelKey: 'menu.dashboard',
      requiredPermission: PERMISSIONS.MENU_READ,
      sortOrder: 10,
    },
    {
      code: 'users',
      route: '/app/users',
      icon: 'pi pi-users',
      labelKey: 'menu.users',
      requiredPermission: PERMISSIONS.USERS_READ,
      sortOrder: 20,
    },
    {
      code: 'roles',
      route: '/app/roles',
      icon: 'pi pi-shield',
      labelKey: 'menu.roles',
      requiredPermission: PERMISSIONS.ROLES_MANAGE,
      sortOrder: 30,
    },
    {
      code: 'settings',
      route: '/app/settings',
      icon: 'pi pi-cog',
      labelKey: 'menu.settings',
      requiredPermission: PERMISSIONS.SETTINGS_READ,
      sortOrder: 40,
    },
    {
      code: 'audit',
      route: '/app/audit',
      icon: 'pi pi-list',
      labelKey: 'menu.audit',
      requiredPermission: PERMISSIONS.AUDIT_READ,
      sortOrder: 50,
    },
  ];

  for (const item of menuSeed) {
    const existing = await menuRepo.findOne({ where: { code: item.code } });
    if (!existing) {
      await menuRepo.save(menuRepo.create({ ...item, parentId: null }));
    }
  }

  const ownerEmail = (
    process.env.SEED_OWNER_EMAIL?.trim() || 'owner@tvomoka.local'
  ).toLowerCase();
  const ownerPassword =
    process.env.SEED_OWNER_PASSWORD?.trim() || 'ChangeMe123!';
  if (ownerPassword === 'ChangeMe123!') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Refusing to seed with default SEED_OWNER_PASSWORD in production. Set a strong SEED_OWNER_PASSWORD.',
      );
    }
    console.warn(
      'WARNING: seeding with default owner password — change SEED_OWNER_PASSWORD before any shared environment',
    );
  }
  let owner = await userRepo.findOne({ where: { email: ownerEmail } });
  if (!owner) {
    owner = await userRepo.save(
      userRepo.create({
        email: ownerEmail,
        companyId: company.id,
        passwordHash: await argon2.hash(ownerPassword),
        firstName: 'Owner',
        lastName: 'Admin',
        emailVerified: true,
        status: UserStatus.ACTIVE,
      }),
    );
    const ownerRole = await roleRepo.findOneOrFail({
      where: { code: SYSTEM_ROLES.OWNER },
    });
    await userRoleRepo.save(
      userRoleRepo.create({
        user: owner,
        role: ownerRole,
        companyId: company.id,
      }),
    );
    console.log(`Seeded OWNER ${ownerEmail} (password not logged)`);
  } else {
    console.log(`Owner ${ownerEmail} already exists`);
  }

  // The platform account is part of a working installation, not an optional
  // extra: without it nobody can reach /platform on a fresh clone.
  //
  // Passed this transaction's manager so the ROOT rows commit or roll back with
  // everything else. Called without one it would open a second transaction and
  // block on the company rows this one still holds.
  await seedRoot(manager);
}

seed().catch(async (err) => {
  console.error(err);
  if (dataSource.isInitialized) await dataSource.destroy();
  process.exit(1);
});
