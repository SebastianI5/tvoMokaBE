import { ForbiddenException } from '@nestjs/common';
import { SYSTEM_ROLES } from './permissions.catalog';

/**
 * Pure policy helpers for OWNER role assignment — unit-tested without DB.
 */
export function assertOwnerRoleMutationAllowed(input: {
  actorRoles: string[];
  targetHasOwner: boolean;
  nextRoleCodes: string[];
  ownerCount: number;
}): void {
  const actorIsOwner = input.actorRoles.includes(SYSTEM_ROLES.OWNER);
  const assigningOwner = input.nextRoleCodes.includes(SYSTEM_ROLES.OWNER);
  const removingOwner = input.targetHasOwner && !assigningOwner;

  if ((assigningOwner || removingOwner) && !actorIsOwner) {
    throw new ForbiddenException('Only OWNER can assign or revoke OWNER');
  }

  if (removingOwner && input.ownerCount <= 1) {
    throw new ForbiddenException('Cannot remove the last OWNER');
  }
}
