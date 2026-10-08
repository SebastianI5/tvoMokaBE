import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  PERMISSION_META,
  PLATFORM_PERMISSION_KEYS,
  ROLE_PERMISSION_MAP,
  SYSTEM_ROLES,
} from '../rbac/permissions.catalog';

/**
 * Registers the platform capabilities and the ROOT role.
 *
 * No user is created here: ROOT accounts come from `npm run seed:root`, run
 * deliberately by whoever operates the platform. No API path assigns this
 * role, which is what keeps a company from ever minting a platform
 * administrator.
 *
 * It also narrows OWNER, which until now carried every permission in the
 * catalogue. Once platform capabilities exist, that would hand each company
 * owner the keys to the whole installation.
 */
export class SeedRootRole1759308000000 implements MigrationInterface {
  name = 'SeedRootRole1759308000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);

    for (const key of PLATFORM_PERMISSION_KEYS) {
      const meta = PERMISSION_META[key];
      await queryRunner.query(
        `INSERT INTO "permissions" ("key", "module", "description")
         VALUES ($1, $2, $3) ON CONFLICT ("key") DO NOTHING`,
        [key, meta.module, meta.description],
      );
    }

    // company_id IS NULL: a system role, shared and not owned by any tenant.
    await queryRunner.query(
      `INSERT INTO "roles" ("code", "name", "is_system", "company_id")
       VALUES ($1, 'Root', true, NULL)
       ON CONFLICT DO NOTHING`,
      [SYSTEM_ROLES.ROOT],
    );

    await this.syncRolePermissions(queryRunner, SYSTEM_ROLES.ROOT);
    // OWNER loses the platform keys it would otherwise inherit.
    await this.syncRolePermissions(queryRunner, SYSTEM_ROLES.OWNER);
  }

  private async syncRolePermissions(
    queryRunner: QueryRunner,
    roleCode: string,
  ): Promise<void> {
    const rows = (await queryRunner.query(
      `SELECT "id" FROM "roles" WHERE "code" = $1 AND "company_id" IS NULL`,
      [roleCode],
    )) as Array<{ id: string }>;
    const roleId = rows[0]?.id;
    if (!roleId) return;

    const keys = ROLE_PERMISSION_MAP[roleCode] ?? [];
    await queryRunner.query(
      `DELETE FROM "role_permissions" WHERE "role_id" = $1`,
      [roleId],
    );
    if (!keys.length) return;

    await queryRunner.query(
      `INSERT INTO "role_permissions" ("role_id", "permission_id", "company_id")
       SELECT $1, p."id", NULL FROM "permissions" p WHERE p."key" = ANY($2::text[])`,
      [roleId, keys],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);
    await queryRunner.query(
      `DELETE FROM "roles" WHERE "code" = $1 AND "company_id" IS NULL`,
      [SYSTEM_ROLES.ROOT],
    );
    await queryRunner.query(
      `DELETE FROM "permissions" WHERE "key" = ANY($1::text[])`,
      [PLATFORM_PERMISSION_KEYS],
    );
  }
}
