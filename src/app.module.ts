import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from './config/env.validation';
import { ProblemJsonFilter } from './common/filters/problem-json.filter';
import { CsrfGuard } from './common/guards/csrf.guard';
import { RedisThrottlerStorage } from './common/throttler/redis-throttler.storage';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { PermissionsGuard } from './auth/guards/permissions.guard';
import { PoliciesGuard } from './auth/guards/policies.guard';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RbacModule } from './rbac/rbac.module';
import { MenusModule } from './menus/menus.module';
import { SettingsModule } from './settings/settings.module';
import { MailModule } from './mail/mail.module';
import { AuditModule } from './audit/audit.module';
import { HealthModule } from './health/health.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { CompaniesModule } from './companies/companies.module';
import { PlatformModule } from './platform/platform.module';
import { PlatformGuard } from './platform/platform.guard';
import { PlatformAuditInterceptor } from './platform/platform-audit.interceptor';
import { TenantGuard } from './tenancy/tenant.guard';
import { ENTITIES } from './database/entities';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        transport:
          process.env.NODE_ENV !== 'production'
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
      },
    }),
    // Counters live in Redis, not in each process's memory. With the default
    // in-memory store every limit here is multiplied by the number of replicas
    // and reset by every deploy, which would make the brute-force protection on
    // /auth/login decorative in any real deployment.
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [{ ttl: 60000, limit: 100 }],
        storage: new RedisThrottlerStorage(config),
      }),
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.getOrThrow<string>('DB_HOST'),
        port: config.getOrThrow<number>('DB_PORT'),
        username: config.getOrThrow<string>('DB_USERNAME'),
        password: config.getOrThrow<string>('DB_PASSWORD'),
        database: config.getOrThrow<string>('DB_DATABASE'),
        entities: ENTITIES,
        // Every request holds a pooled connection for the duration of its
        // transaction, so the default of 10 is too tight: a handful of
        // concurrent logins (argon2 is deliberately slow) would queue behind
        // each other. Configurable so deployments can match their database.
        extra: {
          max: config.get<number>('DB_POOL_MAX') ?? 20,
        },
        synchronize: false,
        migrations: ['dist/migrations/*.js'],
        migrationsRun: false,
      }),
    }),
    AuthModule,
    UsersModule,
    RbacModule,
    MenusModule,
    SettingsModule,
    MailModule,
    AuditModule,
    HealthModule,
    QueueModule,
    StorageModule,
    TenancyModule,
    CompaniesModule,
    PlatformModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ProblemJsonFilter },
    { provide: APP_INTERCEPTOR, useClass: PlatformAuditInterceptor },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Before authentication: a forged cross-site request should be refused on
    // its origin, without the cookie it carries being honoured first.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Must sit between authentication and authorisation: it needs the decoded
    // user, and the permission guards must already run inside the tenant.
    { provide: APP_GUARD, useClass: TenantGuard },
    // After the tenant is resolved (ROOT lives in the platform company) and
    // before the permission guards, so a non-ROOT never reaches them.
    { provide: APP_GUARD, useClass: PlatformGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: PoliciesGuard },
  ],
})
export class AppModule {}
