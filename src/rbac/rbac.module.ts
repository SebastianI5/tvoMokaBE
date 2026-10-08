import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Role } from './entities/role.entity';
import { Permission } from './entities/permission.entity';
import { RolePermission } from './entities/role-permission.entity';
import { UserRole } from './entities/user-role.entity';
import { RbacService } from './rbac.service';
import { RbacController } from './rbac.controller';
import { AbilityFactory } from './ability.factory';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Role, Permission, RolePermission, UserRole]),
    AuditModule,
  ],
  providers: [RbacService, AbilityFactory],
  controllers: [RbacController],
  exports: [RbacService, AbilityFactory, TypeOrmModule],
})
export class RbacModule {}
