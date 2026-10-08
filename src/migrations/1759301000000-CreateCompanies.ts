import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Introduces the tenant root table.
 *
 * Purely additive: nothing references `companies` yet and no existing table is
 * touched, so this is safe to deploy on its own ahead of the rest of the
 * multi-tenancy work.
 *
 * The settings columns (`branding`, `default_locale`, `feature_flags`) mirror
 * `organization_settings`, which is folded into this table in a later
 * migration once no code reads the old one.
 */
export class CreateCompanies1759301000000 implements MigrationInterface {
  name = 'CreateCompanies1759301000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "companies_status_enum" AS ENUM (
        'ACTIVE', 'SUSPENDED', 'PENDING_DELETION'
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "companies" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" varchar NOT NULL,
        "slug" varchar NOT NULL UNIQUE,
        "status" "companies_status_enum" NOT NULL DEFAULT 'ACTIVE',
        "is_platform" boolean NOT NULL DEFAULT false,
        "branding" jsonb NOT NULL DEFAULT '{}',
        "default_locale" varchar NOT NULL DEFAULT 'en',
        "feature_flags" jsonb NOT NULL DEFAULT '{}',
        "deleted_at" TIMESTAMPTZ,
        "purge_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // Exactly one platform company may exist: it owns the ROOT users and is
    // excluded from every tenant-facing listing. A partial unique index makes
    // that a database guarantee rather than a convention.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_companies_single_platform"
      ON "companies" ("is_platform") WHERE "is_platform" = true
    `);

    // Tenant listings in the platform admin area filter by status and exclude
    // the platform company.
    await queryRunner.query(`
      CREATE INDEX "idx_companies_status"
      ON "companies" ("status") WHERE "is_platform" = false
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_companies_status"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_companies_single_platform"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "companies"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "companies_status_enum"`);
  }
}
