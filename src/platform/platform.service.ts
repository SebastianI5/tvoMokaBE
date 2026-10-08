import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Company } from '../companies/entities/company.entity';
import { CompanyStatus } from '../companies/enums/company-status.enum';
import { CompaniesService } from '../companies/companies.service';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { SystemContextService } from '../tenancy/system-context';
import { PaginatedResult, paginate } from '../common/pagination';
import { UsersService } from '../users/users.service';
import { UserStatus } from '../users/enums/user-status.enum';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import { TenantContextService } from '../tenancy/tenant-context';
import { CreateCompanyUserDto } from './dto/create-company-user.dto';
import {
  SetCompanyUserRolesDto,
  ToggleableUserStatus,
} from './dto/update-company-user.dto';
import { ListCompaniesQueryDto } from './dto/list-companies-query.dto';
import { ListPlatformAuditQueryDto } from './dto/list-platform-audit-query.dto';
import { CreateCompanyDto } from './dto/create-company.dto';
import { ToggleableStatus } from './dto/update-company-status.dto';

export interface CompanySummary {
  id: string;
  name: string;
  slug: string;
  status: CompanyStatus;
  userCount: number;
  createdAt: Date;
}

const COMPANIES_SORT_MAP = {
  createdAt: 'company.createdAt',
  name: 'company.name',
  slug: 'company.slug',
  status: 'company.status',
} as const;

const PLATFORM_AUDIT_SORT_MAP = {
  createdAt: 'audit.createdAt',
  action: 'audit.action',
} as const;

/**
 * Reads and writes across every tenant, which no other service does.
 *
 * Each method runs inside `runAsSystem`, the single sanctioned way to step
 * outside tenant isolation. The platform company is excluded from every
 * listing: it holds ROOT accounts, not a customer.
 */
@Injectable()
export class PlatformService {
  constructor(
    private readonly systemContext: SystemContextService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
    private readonly users: UsersService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Runs a callback inside a target tenant, as an operator acting on it.
   *
   * Account management reuses `UsersService`, which scopes every query to the
   * tenant in the context — for a ROOT that would be the platform company,
   * not the customer. Entering the target company first is what makes those
   * services do the right thing, and it means the rules they enforce (the
   * last-owner check, role validity, self-modification guards) apply here
   * exactly as they do for a company's own administrator, rather than being
   * reimplemented and drifting.
   */
  private async inCompany<T>(
    companyId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const company = await manager.getRepository(Company).findOne({
          where: { id: companyId, isPlatform: false },
          select: { id: true },
        });
        if (!company) throw new NotFoundException('Company not found');

        // Leaves bypass on: an operator is acting across the boundary, and
        // the audit trail is what accounts for it.
        this.tenantContext.set({
          ...this.tenantContext.get(),
          companyId,
          bypass: true,
          manager,
        });
        await manager.query(
          `SELECT set_config('app.current_company_id', $1, true)`,
          [companyId],
        );

        return fn();
      },
    );
  }

  /**
   * Roles a platform operator may hand out inside a tenant.
   *
   * OWNER is excluded because ownership transfer has its own rules — the
   * last-owner check exists so a company is never left unadministrable, and
   * a platform shortcut around it would defeat that. ROOT is excluded
   * because no API path may ever grant it.
   */
  private assertAssignableRoles(roleCodes: string[]): void {
    const reserved = roleCodes.filter((code) =>
      [SYSTEM_ROLES.ROOT, SYSTEM_ROLES.OWNER].includes(
        code.trim().toUpperCase() as never,
      ),
    );
    if (reserved.length) {
      throw new BadRequestException(
        `Not assignable from the platform area: ${reserved.join(', ')}. ` +
          'Ownership is transferred by the company itself.',
      );
    }
  }

  async listCompanyUsers(companyId: string) {
    return this.inCompany(companyId, async () => {
      const page = await this.users.listUsers({
        page: 1,
        limit: 200,
      } as never);
      return page.data.map((u) => this.users.toPublic(u));
    });
  }

  async createCompanyUser(
    companyId: string,
    dto: CreateCompanyUserDto,
    actorUserId: string,
  ) {
    const roleCodes = dto.roleCodes ?? [];
    this.assertAssignableRoles(roleCodes);

    return this.inCompany(companyId, async () => {
      const activate = dto.activate === true;
      const user = await this.users.createUser({
        email: dto.email,
        password: dto.password,
        firstName: dto.firstName,
        lastName: dto.lastName,
        roleCodes: roleCodes.length ? roleCodes : undefined,
        status: activate ? UserStatus.ACTIVE : UserStatus.PENDING_VERIFICATION,
        emailVerified: activate,
        companyId,
      });

      await this.audit.log({
        actorUserId,
        action: AUDIT_ACTIONS.USERS_CREATED,
        resourceType: 'user',
        resourceId: user?.id,
        metadata: {
          email: dto.email.toLowerCase(),
          roleCodes,
          activate,
          // Distinguishes this from a company administrator's own action.
          createdByPlatform: true,
        },
      });

      return user ? this.users.toPublic(user) : null;
    });
  }

  async setCompanyUserStatus(
    companyId: string,
    userId: string,
    status: ToggleableUserStatus,
    actorUserId: string,
  ) {
    return this.inCompany(companyId, async () => {
      // `actorUserId` is the ROOT, who is never the target, so the service's
      // self-modification guard cannot be tripped accidentally here.
      const user = await this.users.setStatus(userId, status, actorUserId);
      await this.audit.log({
        actorUserId,
        action: AUDIT_ACTIONS.USERS_STATUS_UPDATED,
        resourceType: 'user',
        resourceId: userId,
        metadata: { status, changedByPlatform: true },
      });
      return this.users.toPublic(user);
    });
  }

  async setCompanyUserRoles(
    companyId: string,
    userId: string,
    dto: SetCompanyUserRolesDto,
    actorUserId: string,
    actorRoles: string[],
  ) {
    this.assertAssignableRoles(dto.roleCodes);

    return this.inCompany(companyId, async () => {
      const user = await this.users.assignRoles(
        userId,
        dto.roleCodes,
        actorUserId,
        actorRoles,
      );
      await this.audit.log({
        actorUserId,
        action: AUDIT_ACTIONS.USERS_ROLES_ASSIGNED,
        resourceType: 'user',
        resourceId: userId,
        metadata: { roleCodes: dto.roleCodes, changedByPlatform: true },
      });
      return this.users.toPublic(user);
    });
  }

  async listCompanies(
    query: ListCompaniesQueryDto,
  ): Promise<PaginatedResult<CompanySummary>> {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const qb = manager
          .getRepository(Company)
          .createQueryBuilder('company')
          .where('company.is_platform = false');

        if (query.status) {
          qb.andWhere('company.status = :status', { status: query.status });
        }
        if (query.search) {
          qb.andWhere(
            '(company.name ILIKE :search OR company.slug ILIKE :search)',
            { search: `%${query.search}%` },
          );
        }

        const page = await paginate(qb, query, {
          sortMap: COMPANIES_SORT_MAP,
          defaultSort: 'createdAt',
        });

        // Counted in one grouped query rather than per row: a platform with
        // hundreds of tenants would otherwise issue hundreds of counts.
        const counts = await this.userCounts(
          manager,
          page.data.map((c) => c.id),
        );

        return {
          ...page,
          data: page.data.map((company) => ({
            id: company.id,
            name: company.name,
            slug: company.slug,
            status: company.status,
            createdAt: company.createdAt,
            userCount: counts.get(company.id) ?? 0,
          })),
        };
      },
    );
  }

  async getCompany(id: string) {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const company = await manager
          .getRepository(Company)
          .findOne({ where: { id, isPlatform: false } });
        if (!company) throw new NotFoundException('Company not found');

        // Metadata only: no impersonation in this release, so the operator
        // sees who belongs to the tenant, never the tenant's own data.
        const users = await manager.query<
          Array<{
            id: string;
            email: string;
            first_name: string | null;
            last_name: string | null;
            status: string;
            created_at: Date;
          }>
        >(
          `SELECT id, email, first_name, last_name, status, created_at
           FROM users WHERE company_id = $1 ORDER BY created_at ASC LIMIT 200`,
          [id],
        );

        return {
          ...company,
          users: users.map((u) => ({
            id: u.id,
            email: u.email,
            firstName: u.first_name,
            lastName: u.last_name,
            status: u.status,
            createdAt: u.created_at,
          })),
        };
      },
    );
  }

  async createCompany(dto: CreateCompanyDto, actorUserId: string) {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const existing = await manager.query<Array<{ id: string }>>(
          `SELECT id FROM users WHERE email = $1`,
          [dto.ownerEmail.toLowerCase()],
        );
        if (existing.length) {
          // Unlike public sign-up there is no enumeration concern here — the
          // caller is a platform operator — so this reports the real reason.
          throw new BadRequestException('That email already has an account');
        }

        const company = await this.companies.createCompany(
          manager,
          dto.companyName,
        );
        await this.companies.createOwner(manager, company, {
          companyName: dto.companyName,
          email: dto.ownerEmail,
          password: dto.ownerPassword,
          firstName: dto.ownerFirstName,
          lastName: dto.ownerLastName,
        });

        await this.audit.log({
          actorUserId,
          action: AUDIT_ACTIONS.COMPANY_REGISTERED,
          resourceType: 'company',
          resourceId: company.id,
          metadata: { slug: company.slug, createdByOperator: true },
        });

        return company;
      },
    );
  }

  /**
   * Suspending a company locks out every one of its users at the tenant
   * guard, so it is the heaviest action in the system. The audit entry names
   * both the actor and the tenant.
   */
  async setCompanyStatus(
    id: string,
    status: ToggleableStatus,
    actorUserId: string,
  ) {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const repo = manager.getRepository(Company);
        const company = await repo.findOne({
          where: { id, isPlatform: false },
        });
        if (!company) throw new NotFoundException('Company not found');

        company.status = status;
        const saved = await repo.save(company);

        await this.audit.log({
          actorUserId,
          action:
            status === CompanyStatus.SUSPENDED
              ? AUDIT_ACTIONS.COMPANY_SUSPENDED
              : AUDIT_ACTIONS.COMPANY_REINSTATED,
          resourceType: 'company',
          resourceId: company.id,
          metadata: { slug: company.slug, status },
        });

        return saved;
      },
    );
  }

  async listAudit(query: ListPlatformAuditQueryDto) {
    return this.systemContext.runAsSystem(
      'root.admin_action',
      async (manager) => {
        const qb = manager
          .getRepository(AuditLog)
          .createQueryBuilder('audit')
          .leftJoin(Company, 'company', 'company.id = audit.company_id')
          .addSelect(['company.name', 'company.slug']);

        if (query.companyId) {
          qb.andWhere('audit.company_id = :companyId', {
            companyId: query.companyId,
          });
        }
        if (query.action) {
          qb.andWhere('audit.action = :action', { action: query.action });
        }
        if (query.search) {
          qb.andWhere(
            '(audit.action ILIKE :search OR audit.resourceId ILIKE :search)',
            { search: `%${query.search}%` },
          );
        }

        return paginate(qb, query, {
          sortMap: PLATFORM_AUDIT_SORT_MAP,
          defaultSort: 'createdAt',
        });
      },
    );
  }

  private async userCounts(
    manager: EntityManager,
    companyIds: string[],
  ): Promise<Map<string, number>> {
    if (!companyIds.length) return new Map();
    const rows = await manager.query<
      Array<{ company_id: string; count: string }>
    >(
      `SELECT company_id, count(*)::text AS count FROM users
       WHERE company_id = ANY($1::uuid[]) GROUP BY company_id`,
      [companyIds],
    );
    return new Map(rows.map((r) => [r.company_id, Number(r.count)]));
  }
}
