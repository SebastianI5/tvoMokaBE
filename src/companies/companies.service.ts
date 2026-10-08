import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { EntityManager } from 'typeorm';
import { Company } from './entities/company.entity';
import { CompanyStatus } from './enums/company-status.enum';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../rbac/entities/user-role.entity';
import { Role } from '../rbac/entities/role.entity';
import { UserStatus } from '../users/enums/user-status.enum';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import { SystemContextService } from '../tenancy/system-context';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';

export interface RegisterCompanyInput {
  companyName: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
}

@Injectable()
export class CompaniesService {
  private readonly logger = new Logger(CompaniesService.name);

  constructor(
    private readonly systemContext: SystemContextService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Creates a tenant and its first administrator in one transaction.
   *
   * Necessarily runs outside every tenant — there is none yet — so the whole
   * thing happens in a system context. Partial success is the failure to
   * avoid: a company with no owner is unreachable, and an owner with no
   * company violates the NOT NULL that every RLS policy depends on.
   *
   * Returns the same message whether or not the email was already taken,
   * matching the anti-enumeration behaviour of the rest of the auth surface.
   */
  async register(input: RegisterCompanyInput): Promise<{ message: string }> {
    const generic = {
      message: 'Registration received. Check your email to verify the account.',
    };

    if (this.config.get<boolean>('COMPANY_REGISTRATION_ENABLED') === false) {
      // Hash anyway so a disabled endpoint is not distinguishable by timing.
      await argon2.hash(input.password);
      return generic;
    }

    return this.systemContext.runAsSystem(
      'company.registration',
      async (manager) => {
        const existing = await manager.getRepository(User).findOne({
          where: { email: input.email.toLowerCase() },
          select: { id: true },
        });
        if (existing) {
          await argon2.hash(input.password);
          return generic;
        }

        const company = await this.createCompany(manager, input.companyName);
        const user = await this.createOwner(manager, company, input);

        await this.audit.log({
          actorUserId: user.id,
          action: AUDIT_ACTIONS.COMPANY_REGISTERED,
          resourceType: 'company',
          resourceId: company.id,
          metadata: { slug: company.slug },
        });

        this.logger.log(`Registered company ${company.slug}`);
        return generic;
      },
    );
  }

  /**
   * Shared with the platform controller so operator-driven onboarding and
   * public sign-up cannot drift apart on slug derivation or defaults.
   */
  async createCompany(manager: EntityManager, name: string): Promise<Company> {
    const repo = manager.getRepository(Company);
    const base = this.slugify(name);

    // Slugs are globally unique, so a busy platform will collide. Suffixing
    // on conflict keeps registration succeeding rather than asking the user
    // to pick a different company name.
    for (let attempt = 0; attempt < 25; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const taken = await repo.findOne({
        where: { slug },
        select: { id: true },
      });
      if (taken) continue;
      return repo.save(
        repo.create({ name: name.trim(), slug, status: CompanyStatus.ACTIVE }),
      );
    }

    throw new BadRequestException(
      'Could not derive a unique identifier for that company name',
    );
  }

  async createOwner(
    manager: EntityManager,
    company: Company,
    input: RegisterCompanyInput,
  ): Promise<User> {
    const users = manager.getRepository(User);
    const user = await users.save(
      users.create({
        companyId: company.id,
        email: input.email.toLowerCase(),
        passwordHash: await argon2.hash(input.password),
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        status: UserStatus.PENDING_VERIFICATION,
        locale: company.defaultLocale,
      }),
    );

    // The shared OWNER role, not a per-company copy: copying the system roles
    // into every tenant would multiply rows for no benefit and make the
    // permission map impossible to evolve centrally.
    const ownerRole = await manager.getRepository(Role).findOneOrFail({
      where: { code: SYSTEM_ROLES.OWNER },
    });
    await manager.getRepository(UserRole).save(
      manager.getRepository(UserRole).create({
        user,
        role: ownerRole,
        companyId: company.id,
      }),
    );

    return user;
  }

  private slugify(name: string): string {
    const slug = name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return slug.length >= 2 ? slug : `company-${Date.now().toString(36)}`;
  }
}
