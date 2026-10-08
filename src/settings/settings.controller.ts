import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { RequestUser } from '../auth/types/request-user.type';
import { IsObject, IsOptional, IsString } from 'class-validator';

class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  defaultLocale?: string;

  @IsOptional()
  @IsObject()
  branding?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  featureFlags?: Record<string, unknown>;
}

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  /** Name and language for every signed-in user. Shown in the shell. */
  @Get('workspace')
  workspace() {
    return this.settingsService.workspace();
  }

  @Get()
  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  @CheckPolicies((ability) => ability.can('read', 'Settings'))
  get() {
    return this.settingsService.get();
  }

  @Patch()
  @RequirePermissions(PERMISSIONS.SETTINGS_WRITE)
  @CheckPolicies((ability) => ability.can('update', 'Settings'))
  update(@Body() dto: UpdateSettingsDto, @CurrentUser() user: RequestUser) {
    return this.settingsService.update(dto, user.id);
  }
}
