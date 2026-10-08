import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { In, IsNull, Repository } from 'typeorm';
import * as argon2 from 'argon2';
import { User } from './entities/user.entity';
import { UserStatus } from './enums/user-status.enum';
import { Role } from '../rbac/entities/role.entity';
import { UserRole } from '../rbac/entities/user-role.entity';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import { assertOwnerRoleMutationAllowed } from '../rbac/owner-policy';
import { SettingsService } from '../settings/settings.service';
import { PaginatedResult, paginate } from '../common/pagination';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { TenantContextService } from '../tenancy/tenant-context';

/** Sortable columns exposed to `?sort=` on GET /users. */
const USERS_SORT_MAP = {
  createdAt: 'user.createdAt',
  email: 'user.email',
  firstName: 'user.firstName',
  lastName: 'user.lastName',
  status: 'user.status',
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly settings: SettingsService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Repositories come from the request's transaction, not from injection.
   *
   * An injected repository is bound to the DataSource and borrows its own
   * pooled connection — one where this request's tenant was never set. Under
   * RLS those queries return nothing, and writes escape the request's
   * transaction. Accessors keep the call sites unchanged while moving every
   * query onto the right connection.
   */
  private get usersRepo(): Repository<User> {
    return this.tenantContext.manager().getRepository(User);
  }

  private get rolesRepo(): Repository<Role> {
    return this.tenantContext.manager().getRepository(Role);
  }

  private get userRolesRepo(): Repository<UserRole> {
    return this.tenantContext.manager().getRepository(UserRole);
  }

  /**
   * Resolves an account for authentication, before any tenant is known.
   *
   * Callers must be inside `SystemContextService.runAsSystem`, since RLS would
   * otherwise hide every row: login has no tenant to scope to yet. The reason
   * this is a separate method from the tenant-scoped lookup is that the two
   * are easy to confuse and the failure is silent — a login path that lost
   * its bypass would see `null`, conclude the account does not exist, and
   * return the same anti-enumeration message as a genuine miss. Nobody would
   * notice until users stopped receiving email.
   */
  findByEmailForLogin(email: string) {
    return this.usersRepo.findOne({
      where: { email: email.toLowerCase() },
      relations: {
        userRoles: { role: { rolePermissions: { permission: true } } },
      },
    });
  }

  /** Looks up an account inside the caller's tenant. */
  findByEmailInCompany(email: string, companyId?: string) {
    return this.usersRepo.findOne({
      where: {
        email: email.toLowerCase(),
        companyId: companyId ?? this.tenantContext.requireCompanyId(),
      },
      relations: {
        userRoles: { role: { rolePermissions: { permission: true } } },
      },
    });
  }

  findByIdWithRoles(id: string) {
    return this.usersRepo.findOne({
      where: { id },
      // Deliberately not tenant-scoped: JwtStrategy calls this to resolve the
      // authenticated user before the tenant guard has run. RLS constrains it
      // once policies are in place, and the guard then verifies the token's
      // `cid` against the row it returns.
      relations: {
        userRoles: { role: { rolePermissions: { permission: true } } },
      },
    });
  }

  async createUser(input: {
    email: string;
    password: string;
    firstName?: string;
    lastName?: string;
    status?: UserStatus;
    roleCode?: string;
    roleCodes?: string[];
    emailVerified?: boolean;
    /**
     * Explicit for callers that create a user outside any tenant context —
     * company registration, the seed — and taken from the request's tenant
     * otherwise. Never defaulted: a user with the wrong company is worse than
     * a failed creation.
     */
    companyId?: string;
  }) {
    const email = input.email.toLowerCase();
    const existing = await this.usersRepo.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    const companyId = input.companyId ?? this.tenantContext.requireCompanyId();

    const passwordHash = await argon2.hash(input.password);
    const user = this.usersRepo.create({
      email,
      companyId,
      passwordHash,
      firstName: input.firstName ?? null,
      lastName: input.lastName ?? null,
      status: input.status ?? UserStatus.PENDING_VERIFICATION,
      emailVerified: input.emailVerified ?? false,
      locale: await this.workspaceLocale(),
    });
    const saved = await this.usersRepo.save(user);

    const roleCodes = [
      ...new Set(
        (input.roleCodes?.length
          ? input.roleCodes
          : [input.roleCode ?? SYSTEM_ROLES.MEMBER]
        )
          .map((c) => c.trim())
          .filter(Boolean),
      ),
    ];
    if (roleCodes.includes(SYSTEM_ROLES.OWNER)) {
      throw new ForbiddenException('Cannot assign OWNER via user creation');
    }
    const roles = await this.rolesRepo.find({
      where: [
        { code: In(roleCodes), companyId: IsNull() },
        { code: In(roleCodes), companyId },
      ],
    });
    if (roles.length !== roleCodes.length) {
      throw new BadRequestException('One or more roles are invalid');
    }
    await this.userRolesRepo.save(
      roles.map((role) =>
        this.userRolesRepo.create({ user: saved, role, companyId }),
      ),
    );

    return this.findByIdWithRoles(saved.id);
  }

  /** Admin force-activate: mark email verified and set ACTIVE when pending. */
  async activateUser(userId: string, actorUserId: string) {
    if (userId === actorUserId) {
      throw new ForbiddenException('Cannot activate yourself this way');
    }
    const user = await this.findByIdWithRoles(userId);
    if (!user) throw new NotFoundException('User not found');
    if (user.status === UserStatus.PENDING_DELETION) {
      throw new BadRequestException('User is pending deletion');
    }
    if (user.status === UserStatus.DISABLED) {
      throw new BadRequestException('Enable the user before verifying email');
    }
    await this.markEmailVerified(userId);
    return this.findByIdWithRoles(userId) as Promise<User>;
  }

  async listUsers(query: ListUsersQueryDto): Promise<PaginatedResult<User>> {
    const qb = this.usersRepo
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.userRoles', 'userRole')
      .leftJoinAndSelect('userRole.role', 'role')
      .where('user.company_id = :companyId', {
        companyId: this.tenantContext.requireCompanyId(),
      });

    if (query.status) {
      qb.andWhere('user.status = :status', { status: query.status });
    }

    if (query.emailVerified !== undefined) {
      qb.andWhere('user.emailVerified = :emailVerified', {
        emailVerified: query.emailVerified,
      });
    }

    if (query.role) {
      // Filter through a separate EXISTS rather than constraining the joined
      // `role` alias: the join above is what populates each row's role list,
      // so filtering on it would hide a user's other roles from the response.
      qb.andWhere(
        `EXISTS (
           SELECT 1 FROM user_roles ur
           INNER JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = user.id AND r.code = :roleCode
         )`,
        { roleCode: query.role },
      );
    }

    if (query.search) {
      qb.andWhere(
        `(user.email ILIKE :search
          OR user.firstName ILIKE :search
          OR user.lastName ILIKE :search)`,
        { search: `%${query.search}%` },
      );
    }

    // `distinct` because the to-many role join multiplies rows: without it the
    // total would count role assignments instead of users.
    return paginate(qb, query, {
      sortMap: USERS_SORT_MAP,
      defaultSort: 'createdAt',
      distinct: true,
    });
  }

  async updateProfile(
    userId: string,
    data: { firstName?: string; lastName?: string; locale?: string },
  ) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (data.firstName !== undefined) user.firstName = data.firstName;
    if (data.lastName !== undefined) user.lastName = data.lastName;
    if (data.locale !== undefined) user.locale = data.locale;
    return this.usersRepo.save(user);
  }

  async setStatus(
    userId: string,
    status: UserStatus.ACTIVE | UserStatus.DISABLED,
    actorUserId: string,
  ) {
    if (userId === actorUserId) {
      throw new ForbiddenException('Cannot change your own status');
    }
    const user = await this.findByIdWithRoles(userId);
    if (!user) throw new NotFoundException('User not found');
    if (user.status === UserStatus.PENDING_DELETION) {
      throw new BadRequestException('User is pending deletion');
    }
    const isOwner = (user.userRoles ?? []).some(
      (ur) => ur.role.code === SYSTEM_ROLES.OWNER,
    );
    if (isOwner && status === UserStatus.DISABLED) {
      throw new ForbiddenException('Cannot disable the OWNER account');
    }
    user.status = status;
    await this.usersRepo.save(user);
    return this.findByIdWithRoles(userId) as Promise<User>;
  }

  async assignRoles(
    userId: string,
    roleCodes: string[],
    actorUserId: string,
    actorRoles: string[],
  ) {
    const user = await this.findByIdWithRoles(userId);
    if (!user) throw new NotFoundException('User not found');

    const uniqueCodes = [
      ...new Set(roleCodes.map((c) => c.trim()).filter(Boolean)),
    ];
    if (!uniqueCodes.length) {
      throw new BadRequestException('At least one role is required');
    }

    const targetIsOwner = (user.userRoles ?? []).some(
      (ur) => ur.role.code === SYSTEM_ROLES.OWNER,
    );
    const assigningOwner = uniqueCodes.includes(SYSTEM_ROLES.OWNER);
    const removingOwner = targetIsOwner && !assigningOwner;

    let ownerCount = 0;
    if (removingOwner) {
      ownerCount = await this.userRolesRepo
        .createQueryBuilder('ur')
        .innerJoin('ur.role', 'role')
        .where('role.code = :code', { code: SYSTEM_ROLES.OWNER })
        .getCount();
    }

    assertOwnerRoleMutationAllowed({
      actorRoles,
      targetHasOwner: targetIsOwner,
      nextRoleCodes: uniqueCodes,
      ownerCount: removingOwner ? ownerCount : 2,
    });

    const roles = await this.rolesRepo.find({
      where: [
        { code: In(uniqueCodes), companyId: IsNull() },
        { code: In(uniqueCodes), companyId: user.companyId },
      ],
    });
    if (roles.length !== uniqueCodes.length) {
      throw new BadRequestException('One or more roles are invalid');
    }

    await this.userRolesRepo.delete({ user: { id: userId } });
    await this.userRolesRepo.save(
      roles.map((role) =>
        // Taken from the user being changed, not from the request context:
        // an admin acting on their own tenant gives the same answer, and
        // deriving it from the row keeps the two sides of the assignment
        // consistent by construction.
        this.userRolesRepo.create({ user, role, companyId: user.companyId }),
      ),
    );
    return this.findByIdWithRoles(userId) as Promise<User>;
  }

  async setPassword(userId: string, password: string) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    user.passwordHash = await argon2.hash(password);
    return this.usersRepo.save(user);
  }

  async markEmailVerified(userId: string) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    if (
      user.status === UserStatus.DISABLED ||
      user.status === UserStatus.PENDING_DELETION
    ) {
      throw new BadRequestException('Invalid or expired token');
    }

    if (user.status === UserStatus.PENDING_VERIFICATION) {
      await this.usersRepo.update(userId, {
        emailVerified: true,
        status: UserStatus.ACTIVE,
      });
      return;
    }

    if (user.status === UserStatus.ACTIVE) {
      if (!user.emailVerified) {
        await this.usersRepo.update(userId, { emailVerified: true });
      }
      return;
    }

    throw new BadRequestException('Invalid or expired token');
  }

  async recordFailedLogin(userId: string) {
    const user = await this.usersRepo.findOne({ where: { id: userId } });
    if (!user) return;
    user.failedLoginAttempts += 1;
    if (user.failedLoginAttempts >= 5) {
      user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      user.failedLoginAttempts = 0;
    }
    await this.usersRepo.save(user);
  }

  async resetLoginFailures(userId: string) {
    await this.usersRepo.update(userId, {
      failedLoginAttempts: 0,
      lockedUntil: null,
    });
  }

  async scheduleDeletion(userId: string, purgeAt: Date) {
    await this.usersRepo.update(userId, {
      status: UserStatus.PENDING_DELETION,
      deletedAt: new Date(),
      purgeAt,
    });
  }

  async cancelDeletion(userId: string) {
    await this.usersRepo.update(userId, {
      status: UserStatus.ACTIVE,
      deletedAt: null,
      purgeAt: null,
    });
  }

  findDueForPurge(now = new Date()) {
    return this.usersRepo
      .createQueryBuilder('u')
      .where('u.status = :status', { status: UserStatus.PENDING_DELETION })
      .andWhere('u.purge_at IS NOT NULL AND u.purge_at <= :now', { now })
      .getMany();
  }

  async anonymizeAndDelete(userId: string) {
    await this.usersRepo.delete(userId);
  }

  /**
   * Counts owners within one company.
   *
   * Counting globally was correct while there was a single organisation, but
   * under multi-tenancy it lets a company remove its last owner as long as
   * some other company still has one — leaving a tenant that nobody can
   * administer. RLS would mask this once policies are in place; correctness
   * here must not depend on that.
   */
  async countOwners(companyId: string): Promise<number> {
    return this.userRolesRepo
      .createQueryBuilder('ur')
      .innerJoin('ur.role', 'role')
      .where('role.code = :code', { code: SYSTEM_ROLES.OWNER })
      .andWhere('ur.company_id = :companyId', { companyId })
      .getCount();
  }

  async isSoleOwner(userId: string): Promise<boolean> {
    const user = await this.findByIdWithRoles(userId);
    if (!user) return false;
    const isOwner = (user.userRoles ?? []).some(
      (ur) => ur.role.code === SYSTEM_ROLES.OWNER,
    );
    if (!isOwner) return false;
    return (await this.countOwners(user.companyId)) <= 1;
  }

  private async workspaceLocale(): Promise<string> {
    try {
      const { defaultLocale } = await this.settings.workspace();
      if (defaultLocale === 'it' || defaultLocale === 'en')
        return defaultLocale;
    } catch {
      /* settings row missing during first boot */
    }
    return 'en';
  }

  toPublic(user: User) {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      status: user.status,
      emailVerified: user.emailVerified,
      locale: user.locale,
      companyId: user.companyId,
      roles: (user.userRoles ?? []).map((ur) => ur.role.code),
      permissions: Array.from(
        new Set(
          (user.userRoles ?? []).flatMap((ur) =>
            (ur.role?.rolePermissions ?? []).map((rp) => rp.permission.key),
          ),
        ),
      ),
    };
  }
}
