import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  PermissionKey,
  SYSTEM_ROLES,
  isTenantAssignable,
} from './permissions.catalog';

/** Role codes a company may never create, however it spells the request. */
const RESERVED_ROLE_CODES: string[] = [SYSTEM_ROLES.ROOT, SYSTEM_ROLES.OWNER];

/**
 * Rejects capabilities a tenant cannot hold at all.
 *
 * Separate from the escalation check below because the two catch different
 * mistakes: this one stops a platform capability leaking into a tenant role
 * even when the actor happens to hold it (a ROOT user acting inside a
 * company), while the escalation check stops an actor handing out more than
 * they have.
 */
export function assertTenantAssignable(permissionKeys: string[]): void {
  const forbidden = permissionKeys.filter((key) => !isTenantAssignable(key));
  if (forbidden.length) {
    throw new BadRequestException(
      `Not assignable to a company role: ${forbidden.join(', ')}`,
    );
  }
}

/**
 * Rejects granting capabilities the actor does not themselves hold.
 *
 * Without this, an admin with `roles:manage` could mint a role carrying
 * `users:delete`, assign it to themselves, and acquire a capability nobody
 * granted them — `roles:manage` would silently become equivalent to every
 * permission in the catalogue.
 */
export function assertNoPrivilegeEscalation(
  actorPermissions: readonly PermissionKey[],
  requestedPermissions: readonly string[],
): void {
  const held = new Set<string>(actorPermissions);
  const exceeded = requestedPermissions.filter((key) => !held.has(key));
  if (exceeded.length) {
    throw new ForbiddenException(
      `Cannot grant permissions you do not hold: ${exceeded.join(', ')}`,
    );
  }
}

/**
 * Rejects a custom role impersonating a system one.
 *
 * The partial unique indexes on `roles` would happily accept a tenant role
 * called OWNER — it does not collide with the global one, whose `company_id`
 * is NULL — so this has to be an application check. A company-local "OWNER"
 * would be indistinguishable from the real thing in most UI.
 */
export function assertRoleCodeAllowed(code: string): void {
  if (RESERVED_ROLE_CODES.includes(code.trim().toUpperCase())) {
    throw new BadRequestException(`Reserved role code: ${code}`);
  }
}

/** A system role (company_id IS NULL) is shared, so no tenant may edit it. */
export function assertRoleIsTenantOwned(role: {
  companyId: string | null;
  code: string;
}): void {
  if (role.companyId === null) {
    throw new ForbiddenException(
      `${role.code} is a system role and cannot be modified`,
    );
  }
}
