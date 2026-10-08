import { AbilityFactory } from './ability.factory';
import { PERMISSIONS } from './permissions.catalog';
import { RequestUser } from '../auth/types/request-user.type';

describe('AbilityFactory', () => {
  const factory = new AbilityFactory();

  it('grants read User when users:read is present', () => {
    const user = Object.assign(new RequestUser(), {
      id: '1',
      email: 'a@b.c',
      status: 'ACTIVE',
      roles: ['MEMBER'],
      permissions: [PERMISSIONS.USERS_READ],
    });
    const ability = factory.createForUser(user);
    expect(ability.can('read', 'User')).toBe(true);
    expect(ability.can('delete', 'User')).toBe(false);
  });
});
