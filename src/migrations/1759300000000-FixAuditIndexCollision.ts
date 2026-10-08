import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Repairs a name collision between two earlier migrations.
 *
 * `AuthIndexesAndCancelToken1758571000000` created `idx_audit_logs_created_at`
 * on `("created_at" DESC)`. `PaginationIndexes1758572000000` then tried to
 * create the same *name* on `("created_at" DESC, "id" DESC)` using
 * `IF NOT EXISTS`, so Postgres kept the existing single-column index and
 * skipped the new definition without raising anything.
 *
 * The result is that the tie-breaker column GET /audit actually orders by has
 * never been indexed: the planner falls back to a sort over the whole history
 * on every page turn. Dropping the index by name and recreating it with the
 * intended definition is the only way to converge, since `IF NOT EXISTS`
 * matches on name rather than on the indexed expression.
 */
export class FixAuditIndexCollision1759300000000 implements MigrationInterface {
  name = 'FixAuditIndexCollision1759300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_created_at"`);
    await queryRunner.query(`
      CREATE INDEX "idx_audit_logs_created_at"
      ON "audit_logs" ("created_at" DESC, "id" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restore the single-column definition the two earlier migrations leave behind.
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_created_at"`);
    await queryRunner.query(`
      CREATE INDEX "idx_audit_logs_created_at"
      ON "audit_logs" ("created_at" DESC)
    `);
  }
}
