import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';
import { UsersService } from '../../users/users.service';
import { UserStatus } from '../../users/enums/user-status.enum';
import { RequestUser } from '../types/request-user.type';
import { PermissionKey } from '../../rbac/permissions.catalog';
import { SystemContextService } from '../../tenancy/system-context';

/**
 * `cid` lets the tenant guard avoid a lookup, but it is never trusted on its
 * own: `validate` re-reads the user and rejects a token whose `cid` disagrees
 * with the stored company. It is an optimisation with a verification, not a
 * source of truth.
 *
 * Optional during rollout — access tokens issued before this change carry no
 * `cid`, and they stay valid for their remaining few minutes.
 */
type JwtPayload = { sub: string; cid?: string };

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly usersService: UsersService,
    private readonly systemContext: SystemContextService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) =>
          (req?.cookies as Record<string, string> | undefined)?.access_token ??
          null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: JwtPayload): Promise<RequestUser> {
    // Resolving the caller necessarily precedes knowing their tenant: this is
    // what establishes it. The lookup therefore runs with RLS bypassed, reads
    // one user by primary key, and the tenant guard immediately afterwards
    // scopes the rest of the request to the company it returns — after
    // checking that company against the token's `cid` below.
    const user = await this.systemContext.runAsSystem('auth.login_lookup', () =>
      this.usersService.findByIdWithRoles(payload.sub),
    );
    if (!user) {
      throw new UnauthorizedException();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException();
    }
    if (
      user.status === UserStatus.DISABLED ||
      user.status === UserStatus.PENDING_DELETION ||
      user.status === UserStatus.PENDING_VERIFICATION ||
      !user.emailVerified
    ) {
      throw new UnauthorizedException();
    }

    const permissions = Array.from(
      new Set(
        (user.userRoles ?? []).flatMap((ur) =>
          (ur.role?.rolePermissions ?? []).map(
            (rp) => rp.permission.key as PermissionKey,
          ),
        ),
      ),
    );

    const roles = (user.userRoles ?? []).map((ur) => ur.role.code);

    // A token naming a different company than the account currently belongs to
    // is either stale or forged; neither should be honoured.
    if (payload.cid && user.companyId && payload.cid !== user.companyId) {
      throw new UnauthorizedException();
    }

    return Object.assign(new RequestUser(), {
      id: user.id,
      email: user.email,
      status: user.status,
      companyId: user.companyId,
      permissions,
      roles,
    });
  }
}
