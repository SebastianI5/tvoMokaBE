import { BadRequestException } from '@nestjs/common';

export const PASSWORD_POLICY_MESSAGE =
  'Password must be 10–128 characters and contain at least one letter and one digit';

export function isPasswordPolicyValid(password: string): boolean {
  if (password.length < 10 || password.length > 128) {
    return false;
  }
  if (!/[a-zA-Z]/.test(password)) {
    return false;
  }
  if (!/\d/.test(password)) {
    return false;
  }
  return true;
}

export function assertPasswordPolicy(password: string): void {
  if (!isPasswordPolicyValid(password)) {
    throw new BadRequestException(PASSWORD_POLICY_MESSAGE);
  }
}
