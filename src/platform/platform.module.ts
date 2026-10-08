import { Module } from '@nestjs/common';
import { PlatformService } from './platform.service';
import { PlatformController } from './platform.controller';
import { CompaniesModule } from '../companies/companies.module';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [CompaniesModule, AuditModule, UsersModule],
  providers: [PlatformService],
  controllers: [PlatformController],
})
export class PlatformModule {}
