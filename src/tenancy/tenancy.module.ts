import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { RlsPreflightService } from './rls-preflight';
import { SystemContextService } from './system-context';
import { TenantContextService } from './tenant-context';
import { TenantGuard } from './tenant.guard';
import { TenantTransactionMiddleware } from './tenant-transaction.middleware';

/**
 * Global so that any service can resolve the tenant context without every
 * module having to import this one. The context is request state, not a
 * feature: threading it through imports would add noise everywhere and invite
 * the shortcut of reaching for an injected repository instead.
 */
@Global()
@Module({
  providers: [
    TenantContextService,
    SystemContextService,
    TenantGuard,
    // Not exported: nothing should depend on it. It exists for its boot-time
    // side effect, which is to stop the process when isolation is not in force.
    RlsPreflightService,
  ],
  exports: [TenantContextService, SystemContextService, TenantGuard],
})
export class TenancyModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(TenantTransactionMiddleware)
      // Health probes run every few seconds and touch no tenant data. Wrapping
      // them in a transaction would hold a pooled connection purely to answer
      // a liveness check.
      .exclude('health', 'health/(.*)')
      .forRoutes('*');
  }
}
