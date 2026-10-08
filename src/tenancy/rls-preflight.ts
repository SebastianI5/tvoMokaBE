import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { HYBRID_TABLES, TENANT_TABLES } from './tenant-tables.registry';

/**
 * Refuses to serve traffic when row-level security would not actually apply.
 *
 * Every other safeguard in `src/tenancy` assumes the runtime connection is
 * subject to the policies. That assumption is a property of the *database
 * role*, not of this code, and nothing in the application can detect its
 * absence at the point of use: a superuser sees every tenant's rows and every
 * query still looks correct. The isolation tests do not catch it either —
 * they connect through `test/vitest-setup.ts`, which pins the application
 * role deliberately, so a developer's `.env` can drift to the bootstrap
 * superuser while the whole suite stays green.
 *
 * That is exactly what happened in this repository: `.env` pointed at
 * `tvomoka` (superuser, BYPASSRLS) while `.env.example` documented
 * `tvomoka_app`. Local development ran with isolation enforced by application
 * filters alone, and nothing anywhere reported it.
 *
 * So the check runs at boot, against the live connection, and stops the
 * process. A misconfigured deployment failing to start is recoverable in
 * minutes; one that starts and serves tenants each other's data is not.
 */
@Injectable()
export class RlsPreflightService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RlsPreflightService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Skipping under `test` keeps unit suites that boot the module without a
    // database from failing here; the e2e suites run the full check via
    // tenancy-conformance.e2e-spec.ts against a real connection.
    if (this.config.get<string>('NODE_ENV') === 'test') {
      return;
    }

    await this.assertRoleIsSubjectToRls();
    await this.assertPoliciesArePresent();
  }

  /**
   * Public so the e2e suite can drive it against a deliberately unsafe
   * connection. A guard whose failure path has never been executed is not
   * known to work, and this one cannot be exercised by booting the app with a
   * bad DB_USERNAME: ConfigModule reads `.env` from disk and overrides it.
   *
   * A superuser, or any role with BYPASSRLS, is exempt from every policy.
   *
   * Checked against `pg_roles` rather than by probing for leaked rows: the
   * probe would need two tenants' data to exist, which is not true of a fresh
   * database, and would then report "safe" for the wrong reason.
   */
  async assertRoleIsSubjectToRls(): Promise<void> {
    const rows = await this.dataSource.query<
      Array<{ rolsuper: boolean; rolbypassrls: boolean; role: string }>
    >(
      `SELECT r.rolsuper, r.rolbypassrls, current_user AS role
         FROM pg_roles r
        WHERE r.rolname = current_user`,
    );

    const role = rows[0];
    if (!role) {
      throw new Error(
        'RLS preflight could not resolve the current database role. Refusing ' +
          'to start rather than assume tenant isolation is in force.',
      );
    }

    if (role.rolsuper || role.rolbypassrls) {
      throw new Error(
        `Tenant isolation is not in force: the API is connected as ` +
          `"${role.role}", which bypasses row-level security ` +
          `(${role.rolsuper ? 'superuser' : 'BYPASSRLS'}). Every tenant ` +
          'policy would be inert and a forgotten filter would return other ' +
          "companies' rows.\n" +
          'Point DB_USERNAME/DB_PASSWORD at the application role created by ' +
          'tvoMokaSETUP/initdb/01-roles.sh (default: tvomoka_app) and keep ' +
          'DB_MIGRATION_USERNAME for the schema owner. See ADR 0004.',
      );
    }

    this.logger.log(
      `Tenant isolation active: connected as "${role.role}" (subject to RLS).`,
    );
  }

  /**
   * Catches the other half of the failure: the right role against a database
   * where the policies were never applied — a restored dump, or a volume
   * created before `EnableRls` ran. The role alone proves nothing if the
   * tables carry no policy.
   */
  async assertPoliciesArePresent(): Promise<void> {
    const scoped = [...TENANT_TABLES, ...HYBRID_TABLES] as string[];

    const rows = await this.dataSource.query<
      Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>
    >(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relname = ANY($1::text[])`,
      [scoped],
    );

    // A table absent from the catalogue has not been created yet — a database
    // still awaiting `migration:run`. Reporting that as an isolation failure
    // would be misleading, and the migration itself is what fixes it.
    const present = new Set(rows.map((r) => r.relname));
    const unprotected = rows
      .filter((r) => !r.relrowsecurity || !r.relforcerowsecurity)
      .map((r) => r.relname);

    if (unprotected.length) {
      throw new Error(
        `Row-level security is not enabled and forced on: ` +
          `${unprotected.join(', ')}. The tables exist but carry no effective ` +
          'policy, so tenants are not isolated at the database level. Run ' +
          '`npm run migration:run` against this database. See ADR 0004.',
      );
    }

    const missing = scoped.filter((t) => !present.has(t));
    if (missing.length) {
      this.logger.warn(
        `Tenant tables not yet created: ${missing.join(', ')}. ` +
          'Run `npm run migration:run`.',
      );
    }
  }
}
