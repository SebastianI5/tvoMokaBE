import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';
import { UsersService } from './users.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequestUser } from '../auth/types/request-user.type';
import { UserStatus } from './enums/user-status.enum';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { AuthService } from '../auth/auth.service';
import { IsStrongPassword } from '../common/decorators/is-strong-password.decorator';
import { mapPaginated } from '../common/pagination';
import { ListUsersQueryDto } from './dto/list-users-query.dto';

class UpdateProfileDto {
  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  locale?: string;
}

class CreateUserDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsStrongPassword()
  password!: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleCodes?: string[];

  /** When true, user is ACTIVE and emailVerified (admin-provisioned). */
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}

class UpdateUserStatusDto {
  @IsIn([UserStatus.ACTIVE, UserStatus.DISABLED])
  status!: UserStatus.ACTIVE | UserStatus.DISABLED;
}

class AssignRolesDto {
  @IsArray()
  @IsString({ each: true })
  roleCodes!: string[];
}

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly audit: AuditService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.USERS_READ)
  @CheckPolicies((ability) => ability.can('read', 'User'))
  async list(@Query() query: ListUsersQueryDto) {
    const result = await this.usersService.listUsers(query);
    return mapPaginated(result, (u) => this.usersService.toPublic(u));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.USERS_WRITE)
  @CheckPolicies((ability) => ability.can('create', 'User'))
  async create(@Body() dto: CreateUserDto, @CurrentUser() actor: RequestUser) {
    const activate = dto.activate === true;
    const user = await this.usersService.createUser({
      email: dto.email,
      password: dto.password,
      firstName: dto.firstName,
      lastName: dto.lastName,
      roleCodes: dto.roleCodes,
      status: activate ? UserStatus.ACTIVE : UserStatus.PENDING_VERIFICATION,
      emailVerified: activate,
    });
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.USERS_CREATED,
      resourceType: 'user',
      resourceId: user!.id,
      metadata: {
        email: dto.email.toLowerCase(),
        roleCodes: dto.roleCodes,
        activate,
      },
    });
    return this.usersService.toPublic(user!);
  }

  @Get('me')
  async me(@CurrentUser() user: RequestUser) {
    const full = await this.usersService.findByIdWithRoles(user.id);
    return this.usersService.toPublic(full!);
  }

  @Patch('me')
  async updateMe(
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateProfileDto,
  ) {
    const updated = await this.usersService.updateProfile(user.id, dto);
    const full = await this.usersService.findByIdWithRoles(updated.id);
    return this.usersService.toPublic(full!);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  @CheckPolicies((ability) => ability.can('read', 'User'))
  async getOne(@Param('id', ParseUUIDPipe) id: string) {
    const user = await this.usersService.findByIdWithRoles(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return this.usersService.toPublic(user);
  }

  @Post(':id/activate')
  @RequirePermissions(PERMISSIONS.USERS_WRITE)
  @CheckPolicies((ability) => ability.can('update', 'User'))
  async activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: RequestUser,
  ) {
    const user = await this.usersService.activateUser(id, actor.id);
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.USERS_ACTIVATED,
      resourceType: 'user',
      resourceId: id,
    });
    return this.usersService.toPublic(user);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.USERS_WRITE)
  @CheckPolicies((ability) => ability.can('update', 'User'))
  async setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
    @CurrentUser() actor: RequestUser,
  ) {
    const user = await this.usersService.setStatus(id, dto.status, actor.id);
    if (dto.status === UserStatus.DISABLED) {
      await this.authService.invalidateUserSessions(id);
    }
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.USERS_STATUS_UPDATED,
      resourceType: 'user',
      resourceId: id,
      metadata: { status: dto.status },
    });
    return this.usersService.toPublic(user);
  }

  @Put(':id/roles')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  async assignRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRolesDto,
    @CurrentUser() actor: RequestUser,
  ) {
    const user = await this.usersService.assignRoles(
      id,
      dto.roleCodes,
      actor.id,
      actor.roles,
    );
    await this.audit.log({
      actorUserId: actor.id,
      action: AUDIT_ACTIONS.USERS_ROLES_ASSIGNED,
      resourceType: 'user',
      resourceId: id,
      metadata: { roleCodes: dto.roleCodes },
    });
    return this.usersService.toPublic(user);
  }
}
