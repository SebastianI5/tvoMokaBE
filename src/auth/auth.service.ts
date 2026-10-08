import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import type { CookieOptions, Response } from 'express';
import * as argon2 from 'argon2';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { UsersService } from '../users/users.service';
import { User } from '../users/entities/user.entity';
import { Company } from '../companies/entities/company.entity';
import { UserStatus } from '../users/enums/user-status.enum';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { AuthToken } from './entities/auth-token.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { AuthTokenType } from './enums/auth-token-type.enum';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import {
  assertUserCanAuthenticate,
  assertUserCanVerifyEmail,
} from './auth-policy';
import { parseJwtTtlToMs } from './ttl.util';
import { SystemContextService } from '../tenancy/system-context';
import { TenantContextService } from '../tenancy/tenant-context';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly dataSource: DataSource,
    private readonly systemContext: SystemContextService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Token repositories come from the request's transaction.
   *
   * Injected repositories borrow their own pooled connection, where neither
   * the tenant nor the bypass has been set. Under RLS a write there fails the
   * WITH CHECK clause and a read returns nothing — which is how this
   * surfaced: every login died inserting its refresh token.
   */
  private get authTokensRepo(): Repository<AuthToken> {
    return this.tenantContext.manager().getRepository(AuthToken);
  }

  private get refreshTokensRepo(): Repository<RefreshToken> {
    return this.tenantContext.manager().getRepository(RefreshToken);
  }

  private hashToken(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }

  private cookieOptions(maxAgeMs: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get<boolean>('COOKIE_SECURE') ?? false,
      sameSite: 'lax',
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  private clearCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get<boolean>('COOKIE_SECURE') ?? false,
      sameSite: 'lax',
      path: '/',
    };
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
  ) {
    const refreshDays = this.config.get<number>('JWT_REFRESH_TTL_DAYS') ?? 30;
    const accessMaxAge = parseJwtTtlToMs(
      this.config.get<string>('JWT_ACCESS_TTL'),
    );
    res.cookie('access_token', accessToken, this.cookieOptions(accessMaxAge));
    res.cookie(
      'refresh_token',
      refreshToken,
      this.cookieOptions(refreshDays * 24 * 60 * 60 * 1000),
    );
  }

  clearAuthCookies(res: Response) {
    const opts = this.clearCookieOptions();
    res.clearCookie('access_token', opts);
    res.clearCookie('refresh_token', opts);
  }

  private assertUserCanAuthenticate(user: {
    status: UserStatus;
    emailVerified: boolean;
    lockedUntil: Date | null;
  }) {
    assertUserCanAuthenticate(user);
  }

  private dummyHashPromise: Promise<string> | null = null;

  private dummyPasswordHash(): Promise<string> {
    if (!this.dummyHashPromise) {
      this.dummyHashPromise = argon2.hash('__tvomoka_dummy_password__');
    }
    return this.dummyHashPromise;
  }

  /** Constant-time-ish password check when user is missing (anti-enumeration). */
  private async verifyPasswordOrDummy(
    passwordHash: string | null | undefined,
    password: string,
  ): Promise<boolean> {
    const hash = passwordHash ?? (await this.dummyPasswordHash());
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /**
   * Resolves the tenant a token belongs to.
   *
   * Looked up from the user rather than threaded through every call site: the
   * token-issuing helpers are reached from nine places, and a parameter that
   * has to be passed correctly nine times is a parameter that will eventually
   * be passed wrongly once.
   */
  private async companyIdForUser(
    userId: string,
    manager?: EntityManager,
  ): Promise<string> {
    // Must come from the request's transaction: an injected repository takes
    // a different pooled connection, where the tenant was never set and RLS
    // returns nothing — which surfaced as an unexplained 401 on every login.
    const repo = (manager ?? this.tenantContext.manager()).getRepository(User);
    const user = await repo.findOne({
      where: { id: userId },
      select: { id: true, companyId: true },
    });
    if (!user?.companyId) {
      throw new UnauthorizedException();
    }
    return user.companyId;
  }

  private async issueTokens(
    userId: string,
    res: Response,
    previous?: RefreshToken,
    manager?: EntityManager,
  ) {
    const refreshRepo = manager
      ? manager.getRepository(RefreshToken)
      : this.refreshTokensRepo;

    const companyId = await this.companyIdForUser(userId, manager);

    const accessToken = await this.jwtService.signAsync(
      { sub: userId, cid: companyId },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: (this.config.get<string>('JWT_ACCESS_TTL') ??
          '15m') as `${number}m`,
      },
    );

    const rawRefresh = randomBytes(48).toString('hex');
    const refreshHash = this.hashToken(rawRefresh);
    const refreshDays = this.config.get<number>('JWT_REFRESH_TTL_DAYS') ?? 30;
    const expiresAt = new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000);

    const created = await refreshRepo.save(
      refreshRepo.create({
        user: { id: userId } as never,
        companyId,
        tokenHash: refreshHash,
        expiresAt,
        revokedAt: null,
        replacedByHash: null,
      }),
    );

    if (previous) {
      previous.revokedAt = previous.revokedAt ?? new Date();
      previous.replacedByHash = refreshHash;
      await refreshRepo.save(previous);
    }

    this.setAuthCookies(res, accessToken, rawRefresh);
    return created;
  }

  private async createAuthToken(
    userId: string,
    type: AuthTokenType,
    hours: number,
  ) {
    // Invalidate previous unused tokens of the same type
    await this.authTokensRepo
      .createQueryBuilder()
      .update()
      .set({ usedAt: new Date() })
      .where('user_id = :userId AND type = :type AND used_at IS NULL', {
        userId,
        type,
      })
      .execute();

    const raw = randomBytes(32).toString('hex');
    const companyId = await this.companyIdForUser(userId);
    await this.authTokensRepo.save(
      this.authTokensRepo.create({
        user: { id: userId } as never,
        companyId,
        type,
        tokenHash: this.hashToken(raw),
        expiresAt: new Date(Date.now() + hours * 60 * 60 * 1000),
        usedAt: null,
      }),
    );
    return raw;
  }

  private appUrl(path: string) {
    const base = this.config
      .getOrThrow<string>('APP_PUBLIC_URL')
      .replace(/\/$/, '');
    return `${base}${path}`;
  }

  async invalidateUserSessions(userId: string) {
    const now = new Date();
    await this.refreshTokensRepo
      .createQueryBuilder()
      .update()
      .set({ revokedAt: now })
      .where('user_id = :userId AND revoked_at IS NULL', { userId })
      .execute();
    await this.authTokensRepo
      .createQueryBuilder()
      .update()
      .set({ usedAt: now })
      .where('user_id = :userId AND used_at IS NULL', { userId })
      .execute();
  }

  async register(dto: RegisterDto) {
    const registrationEnabled =
      this.config.get<boolean>('REGISTRATION_ENABLED') ?? true;
    if (!registrationEnabled) {
      await argon2.hash(dto.password);
      return {
        message: 'Registration successful. Check your email to verify.',
      };
    }

    const existing = await this.systemContext.runAsSystem(
      'auth.login_lookup',
      () => this.usersService.findByEmailForLogin(dto.email),
    );
    if (existing) {
      // Timing alignment with create path (argon2 hash cost)
      await argon2.hash(dto.password);
      return {
        message: 'Registration successful. Check your email to verify.',
      };
    }

    // Self-registration predates multi-tenancy and still joins the single
    // default company. Phase 7 replaces this endpoint with company
    // registration, which creates a tenant instead of joining one.
    const company = await this.systemContext.runAsSystem(
      'company.registration',
      (manager) =>
        manager.getRepository(Company).findOne({
          where: { isPlatform: false },
          order: { createdAt: 'ASC' },
          select: { id: true },
        }),
    );
    if (!company) {
      throw new BadRequestException('No company is configured');
    }

    // Enter the tenant before creating the row: the insert has to satisfy
    // that company's RLS policy, and everything after it — the verification
    // token, the audit entry — belongs to the same tenant.
    await this.tenantContext.enterCompany(company.id);

    const user = await this.usersService.createUser({
      email: dto.email,
      password: dto.password,
      firstName: dto.firstName,
      lastName: dto.lastName,
      roleCode: SYSTEM_ROLES.MEMBER,
      status: UserStatus.PENDING_VERIFICATION,
      companyId: company.id,
    });
    if (!user) throw new BadRequestException('Unable to create user');

    const token = await this.createAuthToken(
      user.id,
      AuthTokenType.EMAIL_VERIFY,
      24,
    );
    try {
      await this.mail.verifyEmail(
        user.email,
        this.appUrl(`/verify-email?token=${token}`),
      );
    } catch (err: unknown) {
      this.logger.error(
        {
          err: err instanceof Error ? err.message : String(err),
          userId: user.id,
        },
        'Failed to send verification email after registration',
      );
    }
    await this.audit.log({
      actorUserId: user.id,
      action: AUDIT_ACTIONS.AUTH_REGISTER,
      resourceType: 'user',
      resourceId: user.id,
    });

    return { message: 'Registration successful. Check your email to verify.' };
  }

  async verifyEmail(token: string) {
    const record = await this.consumeAuthToken(
      token,
      AuthTokenType.EMAIL_VERIFY,
    );
    // The token identified the account, so its tenant is now known and the
    // rest of the flow must run inside it.
    await this.tenantContext.enterCompany(record.user.companyId);
    assertUserCanVerifyEmail(record.user);
    await this.usersService.markEmailVerified(record.user.id);
    await this.audit.log({
      actorUserId: record.user.id,
      action: AUDIT_ACTIONS.AUTH_VERIFY_EMAIL,
      resourceType: 'user',
      resourceId: record.user.id,
    });
    return { message: 'Email verified' };
  }

  async resendVerification(email: string) {
    const user = await this.systemContext.runAsSystem('auth.login_lookup', () =>
      this.usersService.findByEmailForLogin(email),
    );
    if (user) {
      await this.tenantContext.enterCompany(user.companyId);
    }
    if (!user || user.emailVerified) {
      return {
        message: 'If the account exists, a verification email was sent.',
      };
    }
    const token = await this.createAuthToken(
      user.id,
      AuthTokenType.EMAIL_VERIFY,
      24,
    );
    await this.mail.verifyEmail(
      user.email,
      this.appUrl(`/verify-email?token=${token}`),
    );
    return { message: 'If the account exists, a verification email was sent.' };
  }

  async login(dto: LoginDto, res: Response, ip?: string) {
    // The tenant is unknown until the account is found, so this one lookup
    // runs with RLS bypassed. It reads a single row by its unique email and
    // nothing else; everything after it proceeds inside that user's tenant.
    const user = await this.systemContext.runAsSystem('auth.login_lookup', () =>
      this.usersService.findByEmailForLogin(dto.email),
    );
    // Everything from here on belongs to the account's tenant: the failed
    // login audit row, the refresh token, the session. Entering it now is
    // what lets those writes satisfy the RLS policies.
    if (user) {
      await this.tenantContext.enterCompany(user.companyId);
    }

    const passwordOk = await this.verifyPasswordOrDummy(
      user?.passwordHash,
      dto.password,
    );

    if (!user || !passwordOk) {
      if (user) {
        await this.usersService.recordFailedLogin(user.id);
        await this.audit.log({
          actorUserId: user.id,
          action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
          resourceType: 'user',
          resourceId: user.id,
          ipAddress: ip,
        });
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    try {
      this.assertUserCanAuthenticate(user);
    } catch {
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.usersService.resetLoginFailures(user.id);
    await this.issueTokens(user.id, res);
    await this.audit.log({
      actorUserId: user.id,
      action: AUDIT_ACTIONS.AUTH_LOGIN,
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: ip,
    });

    const fresh = await this.usersService.findByIdWithRoles(user.id);
    return this.usersService.toPublic(fresh!);
  }

  async refresh(refreshToken: string | undefined, res: Response) {
    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }
    const hash = this.hashToken(refreshToken);

    // Refresh identifies the session by hash alone, so it cannot be scoped to
    // a tenant beforehand. `runAsSystem` supplies both the bypass and the
    // transaction the pessimistic lock below needs.
    return this.systemContext.runAsSystem(
      'auth.refresh_lookup',
      async (manager) => {
        const refreshRepo = manager.getRepository(RefreshToken);
        const stored = await refreshRepo
          .createQueryBuilder('rt')
          .setLock('pessimistic_write')
          .innerJoinAndSelect('rt.user', 'user')
          .where('rt.token_hash = :hash', { hash })
          .getOne();

        // Reuse detection: revoked token presented again → revoke all sessions
        if (stored?.revokedAt) {
          await refreshRepo
            .createQueryBuilder()
            .update()
            .set({ revokedAt: new Date() })
            .where('user_id = :userId AND revoked_at IS NULL', {
              userId: stored.user.id,
            })
            .execute();
          this.clearAuthCookies(res);
          await this.audit.log({
            actorUserId: stored.user.id,
            action: AUDIT_ACTIONS.AUTH_REFRESH_REUSE_DETECTED,
            resourceType: 'user',
            resourceId: stored.user.id,
          });
          throw new UnauthorizedException('Invalid refresh token');
        }

        if (!stored || stored.expiresAt < new Date()) {
          this.clearAuthCookies(res);
          throw new UnauthorizedException('Invalid refresh token');
        }

        this.assertUserCanAuthenticate(stored.user);

        await this.issueTokens(stored.user.id, res, stored, manager);

        const user = await this.usersService.findByIdWithRoles(stored.user.id);
        return this.usersService.toPublic(user!);
      },
    );
  }

  async logout(
    refreshToken: string | undefined,
    res: Response,
    userId?: string,
  ) {
    let resolvedUserId = userId;
    if (!resolvedUserId && refreshToken) {
      const hash = this.hashToken(refreshToken);
      const stored = await this.systemContext.runAsSystem(
        'auth.refresh_lookup',
        (manager) =>
          manager.getRepository(RefreshToken).findOne({
            where: { tokenHash: hash },
            relations: { user: true },
          }),
      );
      resolvedUserId = stored?.user?.id;
    }

    if (resolvedUserId) {
      await this.refreshTokensRepo.update(
        { user: { id: resolvedUserId }, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
    } else if (refreshToken) {
      await this.refreshTokensRepo.update(
        { tokenHash: this.hashToken(refreshToken) },
        { revokedAt: new Date() },
      );
    }

    this.clearAuthCookies(res);
    return { message: 'Logged out' };
  }

  async forgotPassword(email: string) {
    const user = await this.systemContext.runAsSystem('auth.login_lookup', () =>
      this.usersService.findByEmailForLogin(email),
    );
    if (user) {
      await this.tenantContext.enterCompany(user.companyId);
    }
    if (user && user.status === UserStatus.ACTIVE) {
      const token = await this.createAuthToken(
        user.id,
        AuthTokenType.PASSWORD_RESET,
        2,
      );
      await this.mail.resetPassword(
        user.email,
        this.appUrl(`/reset-password?token=${token}`),
      );
    }
    return {
      message: 'If the email exists, password reset instructions were sent.',
    };
  }

  async resetPassword(token: string, password: string) {
    const record = await this.consumeAuthToken(
      token,
      AuthTokenType.PASSWORD_RESET,
    );
    await this.tenantContext.enterCompany(record.user.companyId);
    if (
      record.user.status === UserStatus.DISABLED ||
      record.user.status === UserStatus.PENDING_DELETION
    ) {
      throw new BadRequestException('Invalid or expired token');
    }
    await this.usersService.setPassword(record.user.id, password);
    await this.refreshTokensRepo
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :userId AND revoked_at IS NULL', {
        userId: record.user.id,
      })
      .execute();
    return { message: 'Password updated' };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.usersService.findByIdWithRoles(userId);
    if (!user) {
      throw new BadRequestException('User not found');
    }
    if (
      user.status === UserStatus.DISABLED ||
      user.status === UserStatus.PENDING_DELETION
    ) {
      throw new BadRequestException('Account cannot change password');
    }

    const ok = await this.verifyPasswordOrDummy(
      user.passwordHash,
      currentPassword,
    );
    if (!ok) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    await this.usersService.setPassword(userId, newPassword);
    await this.refreshTokensRepo
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :userId AND revoked_at IS NULL', { userId })
      .execute();

    return { message: 'Password updated' };
  }

  async requestAccountDeletion(userId: string) {
    if (await this.usersService.isSoleOwner(userId)) {
      throw new BadRequestException(
        'Cannot delete the last OWNER account. Assign OWNER to another user first.',
      );
    }
    const token = await this.createAuthToken(
      userId,
      AuthTokenType.ACCOUNT_DELETE_CONFIRM,
      24,
    );
    const user = await this.usersService.findByIdWithRoles(userId);
    if (!user) throw new BadRequestException('User not found');
    await this.mail.confirmDeletion(
      user.email,
      this.appUrl(`/confirm-deletion?token=${token}`),
    );
    return { message: 'Confirmation email sent' };
  }

  async confirmAccountDeletion(token: string, res: Response) {
    const record = await this.consumeAuthToken(
      token,
      AuthTokenType.ACCOUNT_DELETE_CONFIRM,
    );
    await this.tenantContext.enterCompany(record.user.companyId);
    if (await this.usersService.isSoleOwner(record.user.id)) {
      throw new BadRequestException(
        'Cannot delete the last OWNER account. Assign OWNER to another user first.',
      );
    }
    const days = this.config.get<number>('ACCOUNT_PURGE_DAYS') ?? 30;
    const purgeAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    await this.usersService.scheduleDeletion(record.user.id, purgeAt);
    await this.refreshTokensRepo
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :userId', { userId: record.user.id })
      .execute();

    // Issue a cancel token so the user can abort during grace without JWT
    const cancelToken = await this.createAuthToken(
      record.user.id,
      AuthTokenType.ACCOUNT_DELETE_CANCEL,
      days * 24,
    );

    this.clearAuthCookies(res);
    const cancelLink = this.appUrl(`/cancel-deletion?token=${cancelToken}`);
    await this.mail.deletionScheduled(record.user.email, cancelLink, purgeAt);
    await this.audit.log({
      actorUserId: record.user.id,
      action: AUDIT_ACTIONS.AUTH_ACCOUNT_DELETION_SCHEDULED,
      resourceType: 'user',
      resourceId: record.user.id,
      metadata: { purgeAt: purgeAt.toISOString() },
    });
    // cancelToken is email-only — never return it in the API body
    return {
      message: 'Account scheduled for deletion',
      purgeAt,
    };
  }

  /**
   * Cancel deletion during grace period using the cancel token from confirm-delete.
   * Does not require an active JWT (user is PENDING_DELETION).
   */
  async cancelAccountDeletionByToken(token: string) {
    const record = await this.consumeAuthToken(
      token,
      AuthTokenType.ACCOUNT_DELETE_CANCEL,
    );
    await this.tenantContext.enterCompany(record.user.companyId);
    if (record.user.status !== UserStatus.PENDING_DELETION) {
      throw new BadRequestException('Account is not pending deletion');
    }
    await this.usersService.cancelDeletion(record.user.id);
    await this.audit.log({
      actorUserId: record.user.id,
      action: AUDIT_ACTIONS.AUTH_ACCOUNT_DELETION_CANCELLED,
      resourceType: 'user',
      resourceId: record.user.id,
    });
    return { message: 'Account deletion cancelled' };
  }

  private async consumeAuthToken(raw: string, type: AuthTokenType) {
    const hash = this.hashToken(raw);

    // Email verification, password reset and deletion confirmation all arrive
    // as a bare token from an email link, with no session and no tenant.
    return this.systemContext.runAsSystem(
      'auth.token_lookup',
      async (manager) => {
        const repo = manager.getRepository(AuthToken);
        const record = await repo
          .createQueryBuilder('t')
          .setLock('pessimistic_write')
          .innerJoinAndSelect('t.user', 'user')
          .where('t.token_hash = :hash', { hash })
          .andWhere('t.type = :type', { type })
          .getOne();

        if (!record || record.usedAt || record.expiresAt < new Date()) {
          throw new BadRequestException('Invalid or expired token');
        }

        const result = await repo
          .createQueryBuilder()
          .update()
          .set({ usedAt: new Date() })
          .where('id = :id AND used_at IS NULL', { id: record.id })
          .execute();

        if (!result.affected) {
          throw new BadRequestException('Invalid or expired token');
        }

        return record;
      },
    );
  }

  async me(userId: string) {
    const user = await this.usersService.findByIdWithRoles(userId);
    if (!user) throw new UnauthorizedException();
    return this.usersService.toPublic(user);
  }
}
