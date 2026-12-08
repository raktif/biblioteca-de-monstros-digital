// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemRegistry } from '../../src/core/systems/registry';
import type { RpgSystemModule, SystemDescriptor } from '../../src/core/systems/system-module';
import { createMonster, updateMonster } from '../../src/infrastructure/monsters';
import { systemModule, type FixtureMonster } from '../fixtures/systems/fixture_system/web';

const tauriState = vi.hoisted(() => ({ enabled: false }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => tauriState.enabled }));
import { invoke } from '@tauri-apps/api/core';

const descriptor: SystemDescriptor = {
  ...systemModule.descriptor,
  code: 'custom_schema_system',
  monster: { schemaKey: 'creatures.record', currentSchemaVersion: 2, supportedSchemaVersions: [1, 2] },
};
let migrations = 0;
let validationOverride: ReturnType<RpgSystemModule<FixtureMonster>['validateDocument']> | null = null;
const module: RpgSystemModule<FixtureMonster> = {
  ...systemModule,
  descriptor,
  migrateDocument: (value, fromVersion) => {
    migrations += 1;
    if (fromVersion !== 1) throw new Error(`Unexpected source version ${fromVersion}`);
    return { ...(value as FixtureMonster), schemaKey: descriptor.monster.schemaKey, schemaVersion: 2, notes: `v2:${(value as FixtureMonster).notes}` };
  },
  validateDocument: (value) => {
    if (validationOverride) return validationOverride;
    const document = value as FixtureMonster;
    const valid = document.systemCode === descriptor.code
      && document.schemaKey === descriptor.monster.schemaKey
      && descriptor.monster.supportedSchemaVersions.includes(document.schemaVersion)
      && typeof document.notes === 'string';
    return { valid, issues: valid ? [] : [{ code: 'INVALID_SCHEMA', path: '/schemaVersion', message: 'Invalid custom schema.' }] };
  },
};
const registry = new SystemRegistry([{ descriptor, load: async () => module as unknown as RpgSystemModule }]);

function source(schemaVersion: number): FixtureMonster {
  return {
    id: 'draft-id', libraryId: 'draft-library', systemCode: descriptor.code,
    schemaKey: descriptor.monster.schemaKey, schemaVersion, name: 'Creature', status: 'active',
    image: null, contentHash: '0'.repeat(64), createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z', rowVersion: 1, rating: 4, notes: 'legacy note', tags: ['test'],
  };
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  migrations = 0;
  validationOverride = null;
  tauriState.enabled = false;
  vi.mocked(invoke).mockClear();
  localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: descriptor.code, deletedAt: null }]));
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('browser createMonster schema descriptor', () => {
  it('migrates older supported documents and stores the descriptor key and current version', async () => {
    const result = await createMonster('library-1', source(1), null, registry);
    expect(result.document.schemaKey).toBe('creatures.record');
    expect(result.document.schemaVersion).toBe(2);
    expect((result.document as FixtureMonster).notes).toBe('v2:legacy note');
    expect(migrations).toBe(1);
  });

  it('preserves a document already migrated to v2 without migrating it again', async () => {
    const current = { ...source(2), notes: 'already v2' };
    const result = await createMonster('library-1', current, null, registry);
    expect(result.document.schemaKey).toBe('creatures.record');
    expect(result.document.schemaVersion).toBe(2);
    expect((result.document as FixtureMonster).notes).toBe('already v2');
    expect(migrations).toBe(0);
  });

  it('rejects a header key that conflicts with the descriptor', async () => {
    await expect(createMonster('library-1', { ...source(2), schemaKey: 'custom_schema_system.monster' }, null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SCHEMA_INVALID' });
    expect(migrations).toBe(0);
  });

  it('rejects an invalid source document before attempting migration', async () => {
    const invalidSource = { ...source(1), notes: 42 } as unknown as FixtureMonster;
    await expect(createMonster('library-1', invalidSource, null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SCHEMA_INVALID' });
    expect(migrations).toBe(0);
    expect(localStorage.getItem('bmd.stage3.monsters')).toBeNull();
  });

  it('allows creating a document with warning-only validation', async () => {
    validationOverride = {
      valid: true,
      issues: [{ code: 'UNUSUAL_VALUE', path: '/notes', message: 'A revisão pode ser útil.', severity: 'warning' }],
    };

    await expect(createMonster('library-1', source(2), null, registry)).resolves.toMatchObject({ document: { name: 'Creature' }, validationNotices: ['Aviso /notes: A revisão pode ser útil.'] });
    expect(localStorage.getItem('bmd.stage3.monsters')).not.toBeNull();
  });

  it('returns non-blocking validation notices after update', async () => {
    const created = await createMonster('library-1', source(2), null, registry);
    validationOverride = {
      valid: true,
      issues: [{ code: 'REVIEW', path: '/notes', message: 'Revise a anotação.', severity: 'info' }],
    };

    await expect(updateMonster(created.document.id, created.document, null, false, 1, registry))
      .resolves.toMatchObject({ validationNotices: ['Informação /notes: Revise a anotação.'] });
  });

  it('blocks an explicit error even if a module mistakenly reports valid true', async () => {
    validationOverride = {
      valid: true,
      issues: [{ code: 'INVALID_VALUE', path: '/notes', message: 'Valor inválido.', severity: 'error' }],
    };

    await expect(createMonster('library-1', source(2), null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SCHEMA_INVALID' });
    expect(localStorage.getItem('bmd.stage3.monsters')).toBeNull();
  });

  it.each([
    { label: 'valid false', validation: { valid: false, issues: [] } },
    { label: 'severity error with valid true', validation: { valid: true, issues: [{ code: 'INVALID', path: '/notes', message: 'Invalid.', severity: 'error' as const }] } },
  ])('blocks Tauri create before invoke when contract is $label', async ({ validation }) => {
    tauriState.enabled = true;
    validationOverride = validation;

    await expect(createMonster('library-1', source(2), null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SCHEMA_INVALID' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'valid false', validation: { valid: false, issues: [] } },
    { label: 'severity error with valid true', validation: { valid: true, issues: [{ code: 'INVALID', path: '/notes', message: 'Invalid.', severity: 'error' as const }] } },
  ])('blocks Tauri update before invoke when contract is $label', async ({ validation }) => {
    tauriState.enabled = true;
    validationOverride = validation;

    await expect(updateMonster('monster-1', source(2), null, false, 1, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SCHEMA_INVALID' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('rejects a missing library without creating an orphan monster', async () => {
    await expect(createMonster('missing-library', source(2), null, registry))
      .rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' });
    expect(localStorage.getItem('bmd.stage3.monsters')).toBeNull();
  });

  it('rejects a library that belongs to a different system', async () => {
    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: 'another_system', deletedAt: null }]));
    await expect(createMonster('library-1', source(2), null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SYSTEM_MISMATCH' });
    expect(localStorage.getItem('bmd.stage3.monsters')).toBeNull();
  });
});
