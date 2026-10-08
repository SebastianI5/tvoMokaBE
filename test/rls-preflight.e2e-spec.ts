import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { RlsPreflightService } from '../src/tenancy/rls-preflight';

/**
 * Proves the boot-time guard actually refuses a connection that bypasses RLS.
 *
 * Without this, the guard is an assertion nobody has watched fail — the same
 * class of problem it exists to prevent, since the misconfiguration it catches
 * is invisible at the point of use.
 *
 * The negative case drives the service against a second DataSource opened as
 * the bootstrap superuser, rather than by re-booting AppModule with a
 * different DB_USERNAME. Two reasons: ConfigModule loads `.env` from disk, so
 * mutating `process.env` here is overridden and the app would quietly connect
 * as the correct role and pass for the wrong reason (it did, while this test
 * was being written); and a failed `app.init()` makes Nest attach the module
 * graph to the error, which exhausts the heap when a matcher serialises it.
 */
describe('RLS preflight (e2e)', () => {
  it('passes when connected as a role subject to RLS', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();

    const role = await app
      .get(DataSource)
      .query<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
      );
    expect(role[0].rolsuper).toBe(false);
    expect(role[0].rolbypassrls).toBe(false);

    // The suite's own connection is the safe one, so the service must accept
    // it. NODE_ENV is 'test' during the run, which the service skips, so the
    // check is invoked directly rather than through the lifecycle hook.
    const preflight = new RlsPreflightService(
      app.get(DataSource),
      app.get(ConfigService),
    );
    await expect(preflight.assertRoleIsSubjectToRls()).resolves.toBeUndefined();
    await expect(preflight.assertPoliciesArePresent()).resolves.toBeUndefined();

    await app.close();
  });

  it('refuses a superuser connection, which bypasses every policy', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();

    const appDataSource = app.get(DataSource);
    const options = appDataSource.options as {
      host: string;
      port: number;
      database: string;
    };

    // The bootstrap role created from POSTGRES_USER: superuser and BYPASSRLS.
    // Pointing the API at it is precisely the drift this guard exists to stop,
    // and it is what this repository's own .env did.
    const superuser = new DataSource({
      type: 'postgres',
      host: options.host,
      port: options.port,
      database: options.database,
      username: process.env.RLS_TEST_SUPERUSER ?? 'tvomoka',
      password: process.env.RLS_TEST_SUPERUSER_PASSWORD ?? 'tvomoka',
    });
    await superuser.initialize();

    try {
      const preflight = new RlsPreflightService(
        superuser,
        app.get(ConfigService),
      );

      let message: string | null = null;
      try {
        await preflight.assertRoleIsSubjectToRls();
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }

      expect(message).toMatch(/Tenant isolation is not in force/i);
      // The operator has to be told what to change, not merely that it broke.
      expect(message).toMatch(/DB_USERNAME/);
    } finally {
      await superuser.destroy();
      await app.close();
    }
  });
});
