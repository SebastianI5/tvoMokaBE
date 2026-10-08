import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { Company } from '../companies/entities/company.entity';
import { TenantContextService } from '../tenancy/tenant-context';

/**
 * Organisation settings are the tenant's own columns on `companies`.
 *
 * The separate `organization_settings` table held a single row for the whole
 * installation; under multi-tenancy that becomes a mandatory 1:1 with the
 * company, which the tenant guard already loads on every request. Folding the
 * columns in turns two reads into one and removes a table whose RLS policy
 * would otherwise have to be maintained.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly audit: AuditService,
    private readonly tenantContext: TenantContextService,
  ) {}

  private repo() {
    return this.tenantContext.manager().getRepository(Company);
  }

  /**
   * The previous implementation read `find({ take: 1 })`, which without an
   * ORDER BY returns an arbitrary row — harmless with a single organisation,
   * silently wrong once there are several. Addressing the company by id is
   * what makes this correct rather than lucky.
   */
  async get(): Promise<Company> {
    return this.repo().findOneOrFail({
      where: { id: this.tenantContext.requireCompanyId() },
    });
  }

  async workspace() {
    const company = await this.get();
    return {
      name: company.name,
      defaultLocale: company.defaultLocale,
    };
  }

  async update(data: Partial<Company>, actorUserId: string) {
    if (
      data.defaultLocale !== undefined &&
      data.defaultLocale !== 'en' &&
      data.defaultLocale !== 'it'
    ) {
      throw new BadRequestException('Unsupported locale');
    }

    const current = await this.get();

    // An allowlist rather than a blocklist: a column added to Company later
    // is then not writable through this endpoint by default. Tenant identity
    // and lifecycle are deliberately absent — a company must not be able to
    // change its own slug, status or platform flag through settings.
    const MUTABLE = [
      'name',
      'branding',
      'defaultLocale',
      'featureFlags',
    ] as const;

    for (const key of MUTABLE) {
      if (data[key] !== undefined) {
        Object.assign(current, { [key]: data[key] });
      }
    }
    const saved = await this.repo().save(current);

    await this.audit.log({
      actorUserId,
      action: AUDIT_ACTIONS.SETTINGS_UPDATED,
      resourceType: 'company',
      resourceId: saved.id,
    });
    return saved;
  }
}
