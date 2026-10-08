import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SYSTEM_ROLES } from '../rbac/permissions.catalog';
import { RequestUser } from '../auth/types/request-user.type';

export const IS_PLATFORM_ROUTE = 'isPlatformRoute';

/**
 * Marks a controller as platform administration, reachable only by ROOT.
 *
 * Applied to the class rather than per-method so a handler added later is
 * protected by default — the opposite of having to remember a decorator on
 * every new endpoint.
 */
export const PlatformRoute = (): ClassDecorator => (target) => {
  Reflect.defineMetadata(IS_PLATFORM_ROUTE, true, target);
};

@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPlatform = this.reflector.getAllAndOverride<boolean>(
      IS_PLATFORM_ROUTE,
      [context.getHandler(), context.getClass()],
    );
    if (!isPlatform) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: RequestUser }>();
    const roles = request.user?.roles ?? [];

    // Checks the role, not merely the permissions. A tenant can create custom
    // roles, and although `platform:*` keys are rejected there, requiring the
    // role itself means a future hole in permission assignment still cannot
    // reach these endpoints.
    if (!roles.includes(SYSTEM_ROLES.ROOT)) {
      // 404 rather than 403: whether a platform area exists is not something
      // a tenant administrator needs confirmed.
      throw new NotFoundException();
    }

    if (!request.user) {
      throw new ForbiddenException();
    }

    return true;
  }
}
