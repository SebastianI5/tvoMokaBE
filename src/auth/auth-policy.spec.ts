import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  assertUserCanAuthenticate,
  assertUserCanVerifyEmail,
  INVALID_AUTH_TOKEN_MESSAGE,
  LOGIN_FAILURE_MESSAGE,
} from './auth-policy';
import { UserStatus } from '../users/enums/user-status.enum';

describe('auth-policy', () => {
  it('exposes a single login failure message for clients', () => {
    expect(LOGIN_FAILURE_MESSAGE).toBe('Invalid credentials');
  });

  it('rejects locked, disabled, pending deletion, and unverified users without leaking state', () => {
    const cases = [
      {
        status: UserStatus.ACTIVE,
        emailVerified: true,
        lockedUntil: new Date(Date.now() + 60_000),
      },
      {
        status: UserStatus.DISABLED,
        emailVerified: true,
        lockedUntil: null,
      },
      {
        status: UserStatus.PENDING_DELETION,
        emailVerified: true,
        lockedUntil: null,
      },
      {
        status: UserStatus.PENDING_VERIFICATION,
        emailVerified: false,
        lockedUntil: null,
      },
    ];

    for (const user of cases) {
      expect(() => assertUserCanAuthenticate(user)).toThrow(
        UnauthorizedException,
      );
      try {
        assertUserCanAuthenticate(user);
      } catch (err) {
        expect((err as UnauthorizedException).message).toBe('Unauthorized');
      }
    }
  });

  it('allows active verified unlocked users', () => {
    expect(() =>
      assertUserCanAuthenticate({
        status: UserStatus.ACTIVE,
        emailVerified: true,
        lockedUntil: null,
      }),
    ).not.toThrow();
  });

  it('rejects email verification for disabled or pending deletion accounts', () => {
    for (const status of [
      UserStatus.DISABLED,
      UserStatus.PENDING_DELETION,
    ] as const) {
      expect(() => assertUserCanVerifyEmail({ status })).toThrow(
        BadRequestException,
      );
      try {
        assertUserCanVerifyEmail({ status });
      } catch (err) {
        expect((err as BadRequestException).message).toBe(
          INVALID_AUTH_TOKEN_MESSAGE,
        );
      }
    }
  });

  it('allows email verification for pending verification and active users', () => {
    expect(() =>
      assertUserCanVerifyEmail({ status: UserStatus.PENDING_VERIFICATION }),
    ).not.toThrow();
    expect(() =>
      assertUserCanVerifyEmail({ status: UserStatus.ACTIVE }),
    ).not.toThrow();
  });
});
