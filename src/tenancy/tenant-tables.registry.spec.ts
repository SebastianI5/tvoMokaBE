import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { ENTITIES } from '../database/entities';
import {
  GLOBAL_TABLES,
  HYBRID_TABLES,
  INDEX_EXCEPTIONS,
  TENANT_TABLES,
} from './tenant-tables.registry';

/**
 * Guards the registry itself. The database-level conformance test arrives with
 * RLS in a later phase; these checks need no database and so run on every
 * commit, catching a table classified twice or forgotten entirely.
 */
describe('tenant tables registry', () => {
  const classified = [...GLOBAL_TABLES, ...HYBRID_TABLES, ...TENANT_TABLES];

  /** Nothing pending: organization_settings was folded into companies. */
  const PENDING_REMOVAL: string[] = [];

  const entityTables = ENTITIES.map((entity) => {
    const table = getMetadataArgsStorage().tables.find(
      (t) => t.target === entity,
    );
    if (!table?.name) {
      throw new Error(
        `Could not resolve a table name for entity ${String(
          (entity as unknown as { name?: string }).name,
        )}. ` +
          'The registry check depends on it, so failing loudly beats silently ' +
          'verifying nothing.',
      );
    }
    return table.name;
  });

  it('resolves a table name for every registered entity', () => {
    expect(entityTables.length).toBe(ENTITIES.length);
    expect(entityTables).toContain('companies');
  });

  it('classifies each table exactly once', () => {
    const duplicates = classified.filter((t, i) => classified.indexOf(t) !== i);
    expect(duplicates).toEqual([]);
  });

  it('covers every table mapped by an entity', () => {
    const known = new Set<string>([...classified, ...PENDING_REMOVAL]);
    const missing = entityTables.filter((t) => !known.has(t));
    expect(missing).toEqual([]);
  });

  it('documents a reason for every index exception', () => {
    const entries = Object.entries(INDEX_EXCEPTIONS);
    expect(entries.length).toBeGreaterThan(0);
    for (const [index, reason] of entries) {
      expect(index.length).toBeGreaterThan(0);
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});
