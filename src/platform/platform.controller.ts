import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PlatformService } from './platform.service';
import { PlatformRoute } from './platform.guard';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequestUser } from '../auth/types/request-user.type';
import { PLATFORM_PERMISSIONS } from '../rbac/permissions.catalog';
import { ListCompaniesQueryDto } from './dto/list-companies-query.dto';
import { ListPlatformAuditQueryDto } from './dto/list-platform-audit-query.dto';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyStatusDto } from './dto/update-company-status.dto';
import { CreateCompanyUserDto } from './dto/create-company-user.dto';
import {
  SetCompanyUserRolesDto,
  UpdateCompanyUserStatusDto,
} from './dto/update-company-user.dto';

/**
 * Platform administration, reachable only by ROOT.
 *
 * Excluded from the OpenAPI document: `openapi.json` is the contract the
 * tenant frontend is generated against, and these routes are not part of it.
 * Every call here is recorded by `PlatformAuditInterceptor`.
 */
@ApiExcludeController()
@PlatformRoute()
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('companies')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_READ)
  listCompanies(@Query() query: ListCompaniesQueryDto) {
    return this.platform.listCompanies(query);
  }

  @Get('companies/:id')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_READ)
  getCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.platform.getCompany(id);
  }

  @Post('companies')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_WRITE)
  createCompany(
    @Body() dto: CreateCompanyDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.platform.createCompany(dto, actor.id);
  }

  @Patch('companies/:id/status')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_SUSPEND)
  setCompanyStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCompanyStatusDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.platform.setCompanyStatus(id, dto.status, actor.id);
  }

  /**
   * Account management inside a tenant.
   *
   * Grouped under the company rather than exposed as a flat user API: a
   * platform operator always acts on a named tenant, and putting the company
   * in the path keeps that explicit in the route, the audit entry and the
   * permission check.
   *
   * These require `platform:companies:write` — the same capability as
   * creating a company. Managing who can sign in to a tenant is the same
   * order of authority as creating the tenant itself.
   */
  @Get('companies/:id/users')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_READ)
  listCompanyUsers(@Param('id', ParseUUIDPipe) id: string) {
    return this.platform.listCompanyUsers(id);
  }

  @Post('companies/:id/users')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_WRITE)
  createCompanyUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCompanyUserDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.platform.createCompanyUser(id, dto, actor.id);
  }

  @Patch('companies/:id/users/:userId/status')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_WRITE)
  setCompanyUserStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateCompanyUserStatusDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.platform.setCompanyUserStatus(id, userId, dto.status, actor.id);
  }

  @Put('companies/:id/users/:userId/roles')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_COMPANIES_WRITE)
  setCompanyUserRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: SetCompanyUserRolesDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.platform.setCompanyUserRoles(
      id,
      userId,
      dto,
      actor.id,
      actor.roles,
    );
  }

  @Get('audit')
  @RequirePermissions(PLATFORM_PERMISSIONS.PLATFORM_AUDIT_READ)
  listAudit(@Query() query: ListPlatformAuditQueryDto) {
    return this.platform.listAudit(query);
  }
}
