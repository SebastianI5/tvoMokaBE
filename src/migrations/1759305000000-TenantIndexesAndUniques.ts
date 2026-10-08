import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reworks uniqueness and indexing around the tenant.
 *
 * Two rules drive everything here:
 *
 *  1. Every index on a tenant table leads with `company_id`. Under RLS the
 *     planner sees an extra predicate on that column for every query; an
 *     index that does not lead with it cannot serve those queries well.
 *  2. Every uniqueness constraint that was global becomes per-tenant, except
 *     `users.email`, which stays globally unique so that login can resolve an
 *     account before any tenant is known (ADR 0004 §C.4).
 */
export class TenantIndexesAndUniques1759305000000 implements MigrationInterface {
  name = 'TenantIndexesAndUniques1759305000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);

    // --- users -------------------------------------------------------------
    // The global unique constraint is replaced by an explicit index of the
    // same shape plus a per-tenant one. Keeping both is not redundancy: the
    // composite serves scoped queries and the planner, the global one serves
    // the login lookup, which has no tenant yet.
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_email_key"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_email_global" ON "users" ("email")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_company_email" ON "users" ("company_id", "email")`,
    );

    // --- roles -------------------------------------------------------------
    // Two *partial* indexes rather than one UNIQUE(company_id, code). A plain
    // composite would permit several system roles sharing a code, because in
    // SQL NULL is never equal to NULL — precisely the mistake this split
    // exists to prevent.
    await queryRunner.query(
      `ALTER TABLE "roles" DROP CONSTRAINT IF EXISTS "roles_code_key"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_roles_system_code"
      ON "roles" ("code") WHERE "company_id" IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_roles_company_code"
      ON "roles" ("company_id", "code") WHERE "company_id" IS NOT NULL
    `);

    // --- menu_items --------------------------------------------------------
    await queryRunner.query(
      `ALTER TABLE "menu_items" DROP CONSTRAINT IF EXISTS "menu_items_code_key"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_menu_items_global_code"
      ON "menu_items" ("code") WHERE "company_id" IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_menu_items_company_code"
      ON "menu_items" ("company_id", "code") WHERE "company_id" IS NOT NULL
    `);

    // --- tenant-leading replacements for the pagination indexes ------------
    const replacements: Array<[string, string]> = [
      [
        'idx_users_created_at',
        '"users" ("company_id", "created_at" DESC, "id" DESC)',
      ],
      ['idx_users_status', '"users" ("company_id", "status")'],
      [
        'idx_users_status_purge_at',
        '"users" ("company_id", "status", "purge_at")',
      ],
      ['idx_user_roles_role_id', '"user_roles" ("company_id", "role_id")'],
      [
        'idx_audit_logs_created_at',
        '"audit_logs" ("company_id", "created_at" DESC, "id" DESC)',
      ],
      ['idx_audit_logs_action', '"audit_logs" ("company_id", "action")'],
      [
        'idx_audit_logs_actor_user_id',
        '"audit_logs" ("company_id", "actor_user_id")',
      ],
      [
        'idx_audit_logs_resource_type',
        '"audit_logs" ("company_id", "resource_type")',
      ],
      [
        'idx_menu_items_parent_sort',
        '"menu_items" ("company_id", "parent_id", "sort_order")',
      ],
    ];
    for (const [name, definition] of replacements) {
      // Dropped by name and recreated: `IF NOT EXISTS` matches on the name
      // alone, so recreating in place would silently keep the old shape.
      await queryRunner.query(`DROP INDEX IF EXISTS "${name}"`);
      await queryRunner.query(`CREATE INDEX "${name}" ON ${definition}`);
    }

    // Supports the token lookups that run before a tenant is known, and the
    // per-tenant reads that follow.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_refresh_tokens_company"
      ON "refresh_tokens" ("company_id", "user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_auth_tokens_company"
      ON "auth_tokens" ("company_id", "user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_role_permissions_company"
      ON "role_permissions" ("company_id", "role_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL app.bypass_rls = 'on'`);

    for (const name of [
      'idx_role_permissions_company',
      'idx_auth_tokens_company',
      'idx_refresh_tokens_company',
      'uq_menu_items_company_code',
      'uq_menu_items_global_code',
      'uq_roles_company_code',
      'uq_roles_system_code',
      'uq_users_company_email',
      'uq_users_email_global',
    ]) {
      await queryRunner.query(`DROP INDEX IF EXISTS "${name}"`);
    }

    const originals: Array<[string, string]> = [
      ['idx_users_created_at', '"users" ("created_at" DESC, "id" DESC)'],
      ['idx_users_status', '"users" ("status")'],
      ['idx_users_status_purge_at', '"users" ("status", "purge_at")'],
      ['idx_user_roles_role_id', '"user_roles" ("role_id")'],
      [
        'idx_audit_logs_created_at',
        '"audit_logs" ("created_at" DESC, "id" DESC)',
      ],
      ['idx_audit_logs_action', '"audit_logs" ("action")'],
      ['idx_audit_logs_actor_user_id', '"audit_logs" ("actor_user_id")'],
      ['idx_audit_logs_resource_type', '"audit_logs" ("resource_type")'],
      [
        'idx_menu_items_parent_sort',
        '"menu_items" ("parent_id", "sort_order")',
      ],
    ];
    for (const [name, definition] of originals) {
      await queryRunner.query(`DROP INDEX IF EXISTS "${name}"`);
      await queryRunner.query(`CREATE INDEX "${name}" ON ${definition}`);
    }

    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "users_email_key" UNIQUE ("email")`,
    );
    await queryRunner.query(
      `ALTER TABLE "roles" ADD CONSTRAINT "roles_code_key" UNIQUE ("code")`,
    );
    await queryRunner.query(
      `ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_code_key" UNIQUE ("code")`,
    );
  }
}
