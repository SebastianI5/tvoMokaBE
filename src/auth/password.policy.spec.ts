import { BadRequestException } from '@nestjs/common';
import {
  assertPasswordPolicy,
  isPasswordPolicyValid,
  PASSWORD_POLICY_MESSAGE,
} from './password.policy';

describe('password.policy', () => {
  it('accepts enterprise-friendly passwords', () => {
    expect(isPasswordPolicyValid('abcdefghij1')).toBe(true);
    expect(isPasswordPolicyValid('ChangeMe123!')).toBe(true);
  });

  it('rejects too short, too long, or missing letter/digit', () => {
    expect(isPasswordPolicyValid('short1')).toBe(false);
    expect(isPasswordPolicyValid('a'.repeat(129))).toBe(false);
    expect(isPasswordPolicyValid('1234567890')).toBe(false);
    expect(isPasswordPolicyValid('abcdefghij')).toBe(false);
  });

  it('assertPasswordPolicy throws BadRequestException with clear message', () => {
    expect(() => assertPasswordPolicy('bad')).toThrow(BadRequestException);
    try {
      assertPasswordPolicy('bad');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).message).toBe(PASSWORD_POLICY_MESSAGE);
    }
  });
});
