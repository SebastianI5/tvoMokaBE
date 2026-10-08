import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Indexes backing the paginated list endpoints.
 *
 * `audit_logs` grows without bound and is now filtered and sorted from the
 * admin UI, so every supported filter needs an index or each page turn becomes
 * a sequential scan over the whole history.
 */
export class PaginationIndexes1758572000000 implements MigrationInterface {
  name = 'PaginationIndexes1758572000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Default ordering of GET /audit (created_at DESC, id DESC tie-breaker).
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_created_at"
      ON "audit_logs" ("created_at" DESC, "id" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_action"
      ON "audit_logs" ("action")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_actor_user_id"
      ON "audit_logs" ("actor_user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_resource_type"
      ON "audit_logs" ("resource_type")
    `);

    // GET /users default ordering and status filter.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_users_created_at"
      ON "users" ("created_at" DESC, "id" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_users_status"
      ON "users" ("status")
    `);

    // Speeds up the EXISTS sub-query behind the role filter.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_user_roles_role_id"
      ON "user_roles" ("role_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_roles_role_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_users_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_users_created_at"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_audit_logs_resource_type"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_audit_logs_actor_user_id"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_action"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_created_at"`);
  }
}
