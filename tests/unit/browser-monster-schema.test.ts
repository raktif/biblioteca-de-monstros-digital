// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemRegistry } from '../../src/core/systems/registry';
import type { RpgSystemModule, SystemDescriptor } from '../../src/core/systems/system-module';
import { createMonster, getMonster, setMonsterArchived, updateMonster } from '../../src/infrastructure/monsters';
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

function registryWith(overrides: Partial<RpgSystemModule<FixtureMonster>>, testDescriptor = descriptor) {
  const overriddenModule = { ...module, ...overrides, descriptor: testDescriptor };
  return new SystemRegistry([{ descriptor: testDescriptor, load: async () => overriddenModule as unknown as RpgSystemModule }]);
}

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
  localStorage.setItem('bmd.stage3.monsters', '[]');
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
    expect(JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]')).toEqual([]);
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
    expect(JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]')).toEqual([]);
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
    expect(JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]')).toEqual([]);
  });

  it('rejects a library that belongs to a different system', async () => {
    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: 'another_system', deletedAt: null }]));
    await expect(createMonster('library-1', source(2), null, registry))
      .rejects.toMatchObject({ code: 'MONSTER_SYSTEM_MISMATCH' });
    expect(JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]')).toEqual([]);
  });
});

describe('browser updateMonster schema migration', () => {
  async function createCurrent(imageDataUrl: string | null = null) {
    return createMonster('library-1', source(2), imageDataUrl, registry);
  }

  function overwriteStoredMonster(id: string, update: (document: FixtureMonster) => FixtureMonster) {
    const stored = JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]') as { document: FixtureMonster }[];
    const record = stored.find((item) => item.document.id === id);
    if (!record) throw new Error(`Missing stored monster ${id}`);
    record.document = update(record.document);
    localStorage.setItem('bmd.stage3.monsters', JSON.stringify(stored));
  }

  async function expectUpdateRejectedWithoutWrite(
    current: FixtureMonster,
    submitted: FixtureMonster,
    expected: { code?: string; message?: string } | RegExp,
    updateRegistry = registry,
    expectedRowVersion = current.rowVersion ?? 1,
  ) {
    const before = localStorage.getItem('bmd.stage3.monsters');
    const rejection = updateMonster(current.id, submitted, null, false, expectedRowVersion, updateRegistry);
    if (expected instanceof RegExp) await expect(rejection).rejects.toThrow(expected);
    else await expect(rejection).rejects.toMatchObject(expected);
    expect(localStorage.getItem('bmd.stage3.monsters')).toBe(before);
  }

  it('updates a current-version document and preserves record identity, status, image and version semantics', async () => {
    const originalImage = 'data:image/webp;base64,dGVzdA==';
    const created = await createCurrent(originalImage);
    const archived = await setMonsterArchived(created.document.id, true, created.document.rowVersion ?? 1);
    const storedBefore = archived.document as FixtureMonster;
    const submitted = { ...storedBefore, id: 'forged-id', libraryId: 'forged-library', status: 'active' as const, createdAt: '1999-01-01T00:00:00.000Z', rowVersion: 999, name: 'Edited current' };

    const updated = await updateMonster(storedBefore.id, submitted, null, false, storedBefore.rowVersion ?? 1, registry);

    expect(updated.document).toMatchObject({
      id: storedBefore.id,
      libraryId: storedBefore.libraryId,
      systemCode: descriptor.code,
      schemaKey: descriptor.monster.schemaKey,
      schemaVersion: 2,
      status: 'archived',
      createdAt: storedBefore.createdAt,
      rowVersion: (storedBefore.rowVersion ?? 1) + 1,
      name: 'Edited current',
      image: null,
    });
    expect(updated.imageDataUrl).toBe(originalImage);
    expect(migrations).toBe(0);
  });

  it('rejects choosing and removing an image in the same update without changing any stored state', async () => {
    const originalImage = 'data:image/webp;base64,b3JpZ2luYWw=';
    const created = await createCurrent(originalImage);
    const archived = await setMonsterArchived(created.document.id, true, created.document.rowVersion ?? 1);
    const current = archived.document as FixtureMonster;
    const before = localStorage.getItem('bmd.stage3.monsters');

    await expect(updateMonster(
      current.id,
      { ...current, name: 'Must not persist' },
      'data:image/webp;base64,bmV3',
      true,
      current.rowVersion ?? 1,
      registry,
    )).rejects.toMatchObject({
      code: 'INVALID_IMAGE_OPERATION',
      message: 'Escolha uma imagem nova ou remova a imagem atual, mas não faça as duas ações juntas.',
    });

    expect(localStorage.getItem('bmd.stage3.monsters')).toBe(before);
    const unchanged = await getMonster(current.id);
    expect(unchanged.document.name).toBe(current.name);
    expect(unchanged.document.status).toBe('archived');
    expect(unchanged.imageDataUrl).toBe(originalImage);
  });

  it('validates, migrates and stores an older persisted schema version on explicit edit', async () => {
    const created = await createCurrent();
    overwriteStoredMonster(created.document.id, (stored) => ({ ...stored, schemaVersion: 1, notes: 'legacy stored note' }));
    const current = (await getMonster(created.document.id)).document as FixtureMonster;
    const submitted = { ...current, name: 'Edited legacy' };

    const updated = await updateMonster(current.id, submitted, null, false, current.rowVersion ?? 1, registry);

    expect(updated.document).toMatchObject({
      id: current.id,
      libraryId: current.libraryId,
      schemaKey: descriptor.monster.schemaKey,
      schemaVersion: 2,
      rowVersion: (current.rowVersion ?? 1) + 1,
      createdAt: current.createdAt,
      name: 'Edited legacy',
    });
    expect((updated.document as FixtureMonster).notes).toBe('v2:legacy stored note');
    expect(migrations).toBe(1);
  });

  it('accepts an older supported submitted version when the stored record is current', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    const submitted = { ...current, schemaVersion: 1, notes: 'submitted legacy note' };

    const updated = await updateMonster(current.id, submitted, null, false, current.rowVersion ?? 1, registry);

    expect(updated.document).toMatchObject({
      id: current.id,
      schemaVersion: 2,
      rowVersion: (current.rowVersion ?? 1) + 1,
      notes: 'v2:submitted legacy note',
    });
    expect(migrations).toBe(1);
  });

  it('rejects unsupported and future versions without writing', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    await expectUpdateRejectedWithoutWrite(current, { ...current, schemaVersion: 99 }, { code: 'MONSTER_SCHEMA_INVALID' });

    overwriteStoredMonster(current.id, (stored) => ({ ...stored, schemaVersion: 99 }));
    const unsupportedStored = (await getMonster(current.id)).document as FixtureMonster;
    await expectUpdateRejectedWithoutWrite(unsupportedStored, unsupportedStored, { code: 'MONSTER_SCHEMA_INVALID' });
    expect(migrations).toBe(0);
  });

  it('rejects a stored version newer than the loaded module without writing', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    const olderModuleDescriptor: SystemDescriptor = {
      ...descriptor,
      monster: { schemaKey: descriptor.monster.schemaKey, currentSchemaVersion: 1, supportedSchemaVersions: [1, 2] },
    };

    await expectUpdateRejectedWithoutWrite(current, current, { code: 'MONSTER_SCHEMA_INVALID' }, registryWith({}, olderModuleDescriptor));
    expect(migrations).toBe(0);
  });

  it('rejects system and schema key changes relative to the stored record', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    await expectUpdateRejectedWithoutWrite(current, { ...current, systemCode: 'other_system' }, { code: 'MONSTER_SYSTEM_MISMATCH' });
    await expectUpdateRejectedWithoutWrite(current, { ...current, schemaKey: 'other.record' }, { code: 'MONSTER_SCHEMA_INVALID' });
    expect(migrations).toBe(0);
  });

  it('rejects updates when the parent library is missing, trashed or belongs to another system', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;

    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([]));
    await expectUpdateRejectedWithoutWrite(current, { ...current, name: 'No parent' }, { code: 'LIBRARY_NOT_FOUND' });

    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: descriptor.code, deletedAt: '2026-12-01T00:00:00.000Z' }]));
    await expectUpdateRejectedWithoutWrite(current, { ...current, name: 'Trashed parent' }, { code: 'LIBRARY_NOT_FOUND' });

    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: 'another_system', deletedAt: null }]));
    await expectUpdateRejectedWithoutWrite(current, { ...current, name: 'Mismatched parent' }, { code: 'MONSTER_SYSTEM_MISMATCH' });
  });

  it('rechecks parent library activity after asynchronous registry loading', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    let finishLoad!: (loaded: RpgSystemModule) => void;
    const delayedRegistry = new SystemRegistry([{
      descriptor,
      load: () => new Promise<RpgSystemModule>((resolve) => { finishLoad = resolve; }),
    }]);
    const before = localStorage.getItem('bmd.stage3.monsters');

    const update = updateMonster(current.id, { ...current, name: 'Library trashed during load' }, null, false, current.rowVersion ?? 1, delayedRegistry);
    expect(finishLoad).toBeTypeOf('function');
    localStorage.setItem('bmd.stage2.libraries', JSON.stringify([{ id: 'library-1', systemCode: descriptor.code, deletedAt: '2026-12-01T00:00:00.000Z' }]));
    finishLoad(module as unknown as RpgSystemModule);

    await expect(update).rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' });
    expect(localStorage.getItem('bmd.stage3.monsters')).toBe(before);
  });

  it('preserves row-version conflict behavior and performs no write', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    await expectUpdateRejectedWithoutWrite(current, { ...current, name: 'Stale edit' }, { code: 'CONFLICT_ROW_VERSION' }, registry, (current.rowVersion ?? 1) - 1);
  });

  it('rechecks the row version after asynchronous registry loading before writing', async () => {
    const created = await createCurrent();
    const current = created.document as FixtureMonster;
    let finishLoad!: (loaded: RpgSystemModule) => void;
    const delayedRegistry = new SystemRegistry([{
      descriptor,
      load: () => new Promise<RpgSystemModule>((resolve) => { finishLoad = resolve; }),
    }]);

    const firstUpdate = updateMonster(current.id, { ...current, name: 'Stale first edit' }, null, false, current.rowVersion ?? 1, delayedRegistry);
    expect(finishLoad).toBeTypeOf('function');

    const second = await updateMonster(current.id, { ...current, name: 'Winning second edit' }, null, false, current.rowVersion ?? 1, registry);
    const winningSnapshot = localStorage.getItem('bmd.stage3.monsters');
    finishLoad(module as unknown as RpgSystemModule);

    await expect(firstUpdate).rejects.toMatchObject({ code: 'CONFLICT_ROW_VERSION' });
    expect(localStorage.getItem('bmd.stage3.monsters')).toBe(winningSnapshot);
    expect((await getMonster(current.id)).document.name).toBe('Winning second edit');
    expect(second.document.rowVersion).toBe((current.rowVersion ?? 1) + 1);
  });

  it('does not write when the migrator throws, returns an invalid value or produces invalid current data', async () => {
    const created = await createCurrent();
    overwriteStoredMonster(created.document.id, (stored) => ({ ...stored, schemaVersion: 1 }));
    const current = (await getMonster(created.document.id)).document as FixtureMonster;

    const throwingRegistry = registryWith({ migrateDocument: () => { throw new Error('migration exploded'); } });
    await expectUpdateRejectedWithoutWrite(current, current, /migration exploded/u, throwingRegistry);

    const invalidReturnRegistry = registryWith({ migrateDocument: () => null as unknown as FixtureMonster });
    await expectUpdateRejectedWithoutWrite(current, current, { code: 'MONSTER_SCHEMA_INVALID' }, invalidReturnRegistry);

    const invalidDocumentRegistry = registryWith({
      migrateDocument: (value) => ({ ...(value as FixtureMonster), schemaVersion: 2, notes: 42 } as unknown as FixtureMonster),
    });
    await expectUpdateRejectedWithoutWrite(current, current, { code: 'MONSTER_SCHEMA_INVALID' }, invalidDocumentRegistry);
    expect(migrations).toBe(0);
  });

  it('rejects a migrator that changes system or schema key without writing', async () => {
    const created = await createCurrent();
    overwriteStoredMonster(created.document.id, (stored) => ({ ...stored, schemaVersion: 1 }));
    const current = (await getMonster(created.document.id)).document as FixtureMonster;

    const changedSystemRegistry = registryWith({
      migrateDocument: (value) => ({ ...(value as FixtureMonster), systemCode: 'other_system', schemaVersion: 2 }),
    });
    await expectUpdateRejectedWithoutWrite(current, current, { code: 'MONSTER_SCHEMA_INVALID' }, changedSystemRegistry);
    const changedSchemaRegistry = registryWith({
      migrateDocument: (value) => ({ ...(value as FixtureMonster), schemaKey: 'other.record', schemaVersion: 2 }),
    });
    await expectUpdateRejectedWithoutWrite(current, current, { code: 'MONSTER_SCHEMA_INVALID' }, changedSchemaRegistry);
  });
});
