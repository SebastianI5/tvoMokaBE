import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { RbacService } from './rbac.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { PERMISSIONS } from './permissions.catalog';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequestUser } from '../auth/types/request-user.type';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';

class SetRolePermissionsDto {
  @IsArray()
  @IsString({ each: true })
  permissionKeys!: string[];
}

class CreateRoleDto {
  /** Upper-case identifier; reserved codes are rejected by the service. */
  @IsString()
  @MinLength(2)
  @MaxLength(32)
  @Matches(/^[A-Za-z][A-Za-z0-9_]*$/, {
    message: 'code must be alphanumeric and start with a letter',
  })
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(64)
  name!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissionKeys?: string[];
}

class UpdateRoleDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  name?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissionKeys?: string[];
}

@ApiTags('rbac')
@Controller('rbac')
export class RbacController {
  constructor(
    private readonly rbacService: RbacService,
    private readonly audit: AuditService,
  ) {}

  @Get('roles')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  roles() {
    return this.rbacService.listRoles();
  }

  @Get('permissions')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  permissions() {
    return this.rbacService.listPermissions();
  }

  @Put('roles/:id/permissions')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  async setRolePermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetRolePermissionsDto,
    @CurrentUser() actor: RequestUser,
  ) {
    // The actor's own permissions bound what they may grant, so they are
    // passed down rather than re-read: the guard has already resolved them.
    const role = await this.rbacService.setRolePermissions(
      id,
      dto.permissionKeys,
      actor.permissions,
    );
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.RBAC_ROLE_PERMISSIONS_UPDATED,
      resourceType: 'role',
      resourceId: id,
      metadata: { permissionKeys: dto.permissionKeys },
    });
    return role;
  }

  @Post('roles')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  async createRole(
    @Body() dto: CreateRoleDto,
    @CurrentUser() actor: RequestUser,
  ) {
    const role = await this.rbacService.createRole(dto, actor.permissions);
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.RBAC_ROLE_CREATED,
      resourceType: 'role',
      resourceId: role?.id,
      metadata: { code: dto.code, permissionKeys: dto.permissionKeys ?? [] },
    });
    return role;
  }

  @Patch('roles/:id')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  async updateRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() actor: RequestUser,
  ) {
    const role = await this.rbacService.updateRole(id, dto, actor.permissions);
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.RBAC_ROLE_UPDATED,
      resourceType: 'role',
      resourceId: id,
    });
    return role;
  }

  @Delete('roles/:id')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  async deleteRole(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: RequestUser,
  ) {
    const result = await this.rbacService.deleteRole(id);
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.RBAC_ROLE_DELETED,
      resourceType: 'role',
      resourceId: id,
    });
    return result;
  }
}
