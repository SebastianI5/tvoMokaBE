import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { UserStatus } from '../users/enums/user-status.enum';

export const INVALID_AUTH_TOKEN_MESSAGE = 'Invalid or expired token';

/** Mirrors AuthService.assertUserCanAuthenticate for unit testing. */
export function assertUserCanAuthenticate(user: {
  status: UserStatus;
  emailVerified: boolean;
  lockedUntil: Date | null;
}): void {
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new UnauthorizedException();
  }
  if (user.status === UserStatus.DISABLED) {
    throw new UnauthorizedException();
  }
  if (user.status === UserStatus.PENDING_DELETION) {
    throw new UnauthorizedException();
  }
  if (!user.emailVerified || user.status === UserStatus.PENDING_VERIFICATION) {
    throw new UnauthorizedException();
  }
}

export const LOGIN_FAILURE_MESSAGE = 'Invalid credentials';

/** Email verification must not reactivate disabled or pending-deletion accounts. */
export function assertUserCanVerifyEmail(user: { status: UserStatus }): void {
  if (
    user.status === UserStatus.DISABLED ||
    user.status === UserStatus.PENDING_DELETION
  ) {
    throw new BadRequestException(INVALID_AUTH_TOKEN_MESSAGE);
  }
}
