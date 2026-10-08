import { ForbiddenException } from '@nestjs/common';
import { assertOwnerRoleMutationAllowed } from './owner-policy';
import { SYSTEM_ROLES } from './permissions.catalog';

describe('assertOwnerRoleMutationAllowed', () => {
  it('blocks ADMIN from assigning OWNER', () => {
    expect(() =>
      assertOwnerRoleMutationAllowed({
        actorRoles: [SYSTEM_ROLES.ADMIN],
        targetHasOwner: false,
        nextRoleCodes: [SYSTEM_ROLES.OWNER],
        ownerCount: 1,
      }),
    ).toThrow(ForbiddenException);
  });

  it('blocks removing the last OWNER', () => {
    expect(() =>
      assertOwnerRoleMutationAllowed({
        actorRoles: [SYSTEM_ROLES.OWNER],
        targetHasOwner: true,
        nextRoleCodes: [SYSTEM_ROLES.ADMIN],
        ownerCount: 1,
      }),
    ).toThrow(ForbiddenException);
  });

  it('allows OWNER to grant OWNER when another owner remains safe', () => {
    expect(() =>
      assertOwnerRoleMutationAllowed({
        actorRoles: [SYSTEM_ROLES.OWNER],
        targetHasOwner: false,
        nextRoleCodes: [SYSTEM_ROLES.OWNER, SYSTEM_ROLES.ADMIN],
        ownerCount: 1,
      }),
    ).not.toThrow();
  });

  it('allows OWNER to revoke OWNER when more than one exists', () => {
    expect(() =>
      assertOwnerRoleMutationAllowed({
        actorRoles: [SYSTEM_ROLES.OWNER],
        targetHasOwner: true,
        nextRoleCodes: [SYSTEM_ROLES.ADMIN],
        ownerCount: 2,
      }),
    ).not.toThrow();
  });
});
