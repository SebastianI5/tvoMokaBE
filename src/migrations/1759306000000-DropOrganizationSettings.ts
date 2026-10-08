import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Removes `organization_settings`, whose columns now live on `companies`.
 *
 * Safe only once no code reads the old table: `SettingsService` was moved to
 * `companies` in the same change set. The data was already copied by the
 * backfill migration, so this drops a table that is no longer the source of
 * truth for anything.
 *
 * `down()` recreates the table and repopulates it from the first non-platform
 * company, so a rollback lands on a working schema rather than an empty one.
 */
export class DropOrganizationSettings1759306000000 implements MigrationInterface {
  name = 'DropOrganizationSettings1759306000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "organization_settings"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "organization_settings" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" varchar NOT NULL,
        "slug" varchar NOT NULL UNIQUE,
        "branding" jsonb NOT NULL DEFAULT '{}',
        "default_locale" varchar NOT NULL DEFAULT 'en',
        "feature_flags" jsonb NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      INSERT INTO "organization_settings"
        ("name", "slug", "branding", "default_locale", "feature_flags")
      SELECT "name", "slug", "branding", "default_locale", "feature_flags"
      FROM "companies"
      WHERE "is_platform" = false
      ORDER BY "created_at"
      LIMIT 1
    `);
  }
}
