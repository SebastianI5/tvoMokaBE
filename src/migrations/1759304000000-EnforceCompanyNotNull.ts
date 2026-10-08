import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes the tenant discriminator mandatory on the strictly tenant-owned
 * tables.
 *
 * This is the safety gate of the migration sequence rather than a formality:
 * `SET NOT NULL` fails outright if the backfill left any row behind, so a
 * partial migration stops here instead of reaching production as a table where
 * some rows belong to no tenant and are therefore invisible under RLS.
 *
 * The hybrid tables (`roles`, `role_permissions`, `menu_items`, `audit_logs`)
 * are deliberately excluded: NULL is meaningful there and always will be.
 */
const NOT_NULL_TABLES = [
  'users',
  'user_roles',
  'refresh_tokens',
  'auth_tokens',
] as const;

export class EnforceCompanyNotNull1759304000000 implements MigrationInterface {
  name = 'EnforceCompanyNotNull1759304000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of NOT_NULL_TABLES) {
      // Checked explicitly so the failure names the table and the row count,
      // rather than surfacing as a bare constraint violation.
      const rows = (await queryRunner.query(
        `SELECT count(*)::text AS count FROM "${table}" WHERE "company_id" IS NULL`,
      )) as Array<{ count: string }>;
      const orphaned = Number(rows[0]?.count ?? '0');
      if (orphaned > 0) {
        throw new Error(
          `Cannot enforce NOT NULL on ${table}.company_id: ${orphaned} row(s) ` +
            'still have no company. Run BackfillDefaultCompany1759303000000 ' +
            'first, then investigate any rows it could not attribute.',
        );
      }

      await queryRunner.query(
        `ALTER TABLE "${table}" ALTER COLUMN "company_id" SET NOT NULL`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...NOT_NULL_TABLES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ALTER COLUMN "company_id" DROP NOT NULL`,
      );
    }
  }
}
