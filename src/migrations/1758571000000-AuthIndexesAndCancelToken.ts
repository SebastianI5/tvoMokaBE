import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthIndexesAndCancelToken1758571000000 implements MigrationInterface {
  name = 'AuthIndexesAndCancelToken1758571000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TYPE "auth_tokens_type_enum" ADD VALUE IF NOT EXISTS 'ACCOUNT_DELETE_CANCEL'
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_refresh_tokens_token_hash"
      ON "refresh_tokens" ("token_hash")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_auth_tokens_token_hash"
      ON "auth_tokens" ("token_hash")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_users_status_purge_at"
      ON "users" ("status", "purge_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_created_at"
      ON "audit_logs" ("created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_menu_items_parent_sort"
      ON "menu_items" ("parent_id", "sort_order")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_menu_items_parent_sort"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_users_status_purge_at"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_auth_tokens_token_hash"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_refresh_tokens_token_hash"`,
    );
    // Enum values cannot be removed safely in Postgres
  }
}
