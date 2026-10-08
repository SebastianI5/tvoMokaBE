import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { MenusService } from './menus.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequestUser } from '../auth/types/request-user.type';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';

class UpsertMenuDto {
  @IsString()
  code!: string;

  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsOptional()
  @IsString()
  route?: string | null;

  @IsOptional()
  @IsString()
  icon?: string | null;

  @IsString()
  labelKey!: string;

  @IsOptional()
  @IsString()
  requiredPermission?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class UpdateMenuDto {
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsOptional()
  @IsString()
  route?: string | null;

  @IsOptional()
  @IsString()
  icon?: string | null;

  @IsOptional()
  @IsString()
  labelKey?: string;

  @IsOptional()
  @IsString()
  requiredPermission?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ApiTags('menus')
@Controller('menus')
export class MenusController {
  constructor(private readonly menusService: MenusService) {}

  @Get('me')
  @RequirePermissions(PERMISSIONS.MENU_READ)
  myMenu(@CurrentUser() user: RequestUser) {
    return this.menusService.treeForPermissions(user.permissions);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.MENU_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Menu'))
  all() {
    return this.menusService.findAll();
  }

  @Post()
  @RequirePermissions(PERMISSIONS.MENU_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Menu'))
  create(@Body() dto: UpsertMenuDto) {
    return this.menusService.create(dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.MENU_MANAGE)
  @CheckPolicies((ability) => ability.can('manage', 'Menu'))
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMenuDto) {
    return this.menusService.update(id, dto);
  }
}
