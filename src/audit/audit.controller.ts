import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuditService } from './audit.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CheckPolicies } from '../common/decorators/check-policies.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ListAuditQueryDto } from './dto/list-audit-query.dto';
import { ALL_AUDIT_ACTIONS, AUDIT_ACTION_META } from './audit-actions.catalog';

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  @CheckPolicies((ability) => ability.can('read', 'Audit'))
  list(@Query() query: ListAuditQueryDto) {
    return this.auditService.list(query);
  }

  /** Action catalog powering the audit filter dropdown. */
  @Get('actions')
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  @CheckPolicies((ability) => ability.can('read', 'Audit'))
  actions() {
    return ALL_AUDIT_ACTIONS.map((action) => ({
      action,
      ...AUDIT_ACTION_META[action],
    }));
  }
}
