import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { AuditModule } from '../audit/audit.module';

/**
 * No `TypeOrmModule.forFeature` here: the service resolves its repository
 * from the request's tenant context, so that queries run on the transaction
 * that carries the tenant rather than on an arbitrary pooled connection.
 */
@Module({
  imports: [AuditModule],
  providers: [SettingsService],
  controllers: [SettingsController],
  exports: [SettingsService],
})
export class SettingsModule {}
