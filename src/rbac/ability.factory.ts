import {
  AbilityBuilder,
  createMongoAbility,
  MongoAbility,
} from '@casl/ability';
import { Injectable } from '@nestjs/common';
import { RequestUser } from '../auth/types/request-user.type';
import { PERMISSIONS } from './permissions.catalog';

type Actions = 'manage' | 'create' | 'read' | 'update' | 'delete';
type Subjects = 'User' | 'Role' | 'Menu' | 'Settings' | 'Audit' | 'all';

export type AppAbility = MongoAbility<[Actions, Subjects]>;

@Injectable()
export class AbilityFactory {
  createForUser(user: RequestUser): AppAbility {
    const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

    if (user.permissions.includes(PERMISSIONS.USERS_READ)) {
      can('read', 'User');
    }
    if (user.permissions.includes(PERMISSIONS.USERS_WRITE)) {
      can('create', 'User');
      can('update', 'User');
    }
    if (user.permissions.includes(PERMISSIONS.USERS_DELETE)) {
      can('delete', 'User');
    }
    if (user.permissions.includes(PERMISSIONS.ROLES_MANAGE)) {
      can('manage', 'Role');
    }
    if (user.permissions.includes(PERMISSIONS.MENU_MANAGE)) {
      can('manage', 'Menu');
    }
    if (user.permissions.includes(PERMISSIONS.SETTINGS_READ)) {
      can('read', 'Settings');
    }
    if (user.permissions.includes(PERMISSIONS.SETTINGS_WRITE)) {
      can('update', 'Settings');
    }
    if (user.permissions.includes(PERMISSIONS.AUDIT_READ)) {
      can('read', 'Audit');
    }

    return build();
  }
}
