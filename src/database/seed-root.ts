import 'reflect-metadata';
import * as argon2 from 'argon2';
import type { EntityManager } from 'typeorm';
import dataSource from './data-source';
import { Company } from '../companies/entities/company.entity';
import { User } from '../users/entities/user.entity';
import { Role } from '../rbac/entities/role.entity';
import { UserRole } from '../rbac/entities/user-role.entity';
import { UserStatus } from '../users/enums/user-status.enum';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import { isPasswordPolicyValid } from '../auth/password.policy';

/**
 * Creates a platform administrator.
 *
 * Runs as part of `npm run seed`, so a fresh installation always has a
 * platform account. No API path assigns ROOT — seeding is the only way one
 * comes into existence, which is what keeps a company from ever minting a
 * platform administrator for itself.
 *
 * Idempotent: an existing account with the same email is left untouched, so
 * re-seeding never resets a password someone has since changed.
 *
 * The ROOT user lives in the reserved platform company, which keeps
 * `users.company_id` NOT NULL and spares every RLS policy a nullable case.
 */
/**
 * Development defaults, so a fresh clone has a platform account ready.
 *
 * These are published with the boilerplate and therefore known to everyone
 * who downloads it. A ROOT account reaches every tenant's data, so leaving
 * them in place anywhere real would be the same failure as a router shipped
 * with `admin/admin` — which is why `assertNotDefaultInProduction` below
 * refuses to run with them under NODE_ENV=production.
 */
const DEFAULT_ROOT_EMAIL = 'root@tvomoka.com';
const DEFAULT_ROOT_PASSWORD = '123QWEasd!';

function assertNotDefaultInProduction(email: string, password: string): void {
  if (process.env.NODE_ENV !== 'production') return;

  const usingDefaults =
    email === DEFAULT_ROOT_EMAIL || password === DEFAULT_ROOT_PASSWORD;

  if (usingDefaults) {
    throw new Error(
      'Refusing to seed the default ROOT account under NODE_ENV=production.\n' +
        'These credentials ship with the boilerplate, so everyone who has a ' +
        'copy knows them, and a ROOT account can read every tenant.\n' +
        'Set SEED_ROOT_EMAIL and SEED_ROOT_PASSWORD to values of your own.',
    );
  }
}

/**
 * @param existing When the main seed is driving, its transaction manager. The
 * ROOT rows then commit or roll back with the rest of the seed, and no second
 * transaction is opened to block on the company rows the first one holds.
 * Omitted when run as `npm run seed:root`, which owns its own connection.
 */
export async function seedRoot(existing?: EntityManager): Promise<void> {
  // Blank counts as unset, not as an empty email.
  //
  // Docker Compose substitutes an unset variable as an empty string rather than
  // omitting it, so `??` alone would take "" as a deliberate choice and seed an
  // account with no address. Anything passing through compose has to treat the
  // two the same way.
  const email = process.env.SEED_ROOT_EMAIL?.trim() || DEFAULT_ROOT_EMAIL;
  const password =
    process.env.SEED_ROOT_PASSWORD?.trim() || DEFAULT_ROOT_PASSWORD;

  assertNotDefaultInProduction(email, password);

  // Enforced in every environment, not just production: a weak password on a
  // ROOT account is a weak password on every tenant's data.
  if (!isPasswordPolicyValid(password)) {
    throw new Error(
      'SEED_ROOT_PASSWORD does not meet the password policy. A ROOT account ' +
        'can reach every tenant, so this is not relaxed for development.',
    );
  }

  if (existing) {
    // The caller has already set the bypass for its transaction.
    await seedRootWithin(existing, email, password);
    return;
  }

  const ownsConnection = !dataSource.isInitialized;
  if (ownsConnection) {
    await dataSource.initialize();
  }

  try {
    await dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
      await seedRootWithin(manager, email, password);
    });
  } finally {
    // Left open when the main seed is driving, which closes it itself.
    if (ownsConnection) {
      await dataSource.destroy();
    }
  }
}

async function seedRootWithin(
  manager: EntityManager,
  email: string,
  password: string,
): Promise<void> {
  const companies = manager.getRepository(Company);
  let platform = await companies.findOne({ where: { isPlatform: true } });
  if (!platform) {
    platform = await companies.save(
      companies.create({
        name: 'Platform',
        slug: '__platform__',
        isPlatform: true,
      }),
    );
  }

  const users = manager.getRepository(User);
  const existing = await users.findOne({
    where: { email: email.toLowerCase() },
  });
  if (existing) {
    console.log(`ROOT ${email} already exists — nothing to do`);
    return;
  }

  const rootRole = await manager.getRepository(Role).findOne({
    where: { code: SYSTEM_ROLES.ROOT },
  });
  if (!rootRole) {
    throw new Error(
      'The ROOT role is missing. Run migrations before seeding a root user.',
    );
  }

  const user = await users.save(
    users.create({
      email: email.toLowerCase(),
      companyId: platform.id,
      passwordHash: await argon2.hash(password),
      firstName: 'Platform',
      lastName: 'Root',
      emailVerified: true,
      status: UserStatus.ACTIVE,
    }),
  );

  await manager.getRepository(UserRole).save(
    manager.getRepository(UserRole).create({
      user,
      role: rootRole,
      companyId: platform.id,
    }),
  );

  console.log(`Seeded ROOT ${email} (password not logged)`);
}

// Only when run as `npm run seed:root`; importing it from the main seed must
// not trigger a second execution.
if (require.main === module) {
  seedRoot().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
