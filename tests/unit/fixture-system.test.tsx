import { webcrypto } from 'node:crypto';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { inspectPortableFile, preparePortableMonsterRecord } from '../../src/portable/package-import';
import { buildMonsterPackageFromRecord } from '../../src/portable/package-export';
import { registeredSystems } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';
import type { RpgSystemModule } from '../../src/core/systems/system-module';
import { descriptor, systemModule, type FixtureMonster } from '../fixtures/systems/fixture_system/web';
import portableImportDocument from '../fixtures/systems/fixture_system/fixtures/portable-import-document.json';

const runtimeModule = systemModule as unknown as RpgSystemModule;
const registry = new SystemRegistry([{ descriptor, load: async () => runtimeModule }]);
const source: FixtureMonster = {
  id: '10000000-0000-4000-8000-000000000001',
  libraryId: '10000000-0000-4000-8000-000000000002',
  systemCode: 'fixture_system',
  schemaKey: 'fixture_system.monster',
  schemaVersion: 1,
  name: 'Criatura de Teste',
  status: 'active',
  image: null,
  contentHash: '0'.repeat(64),
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
  rowVersion: 1,
  rating: 7,
  notes: 'texto',
  tags: ['alpha'],
};

beforeAll(() => vi.stubGlobal('crypto', webcrypto));
afterAll(() => vi.unstubAllGlobals());

describe('fixture_system module', () => {
  it('registra o módulo somente no registry explicitamente injetado', async () => {
    expect(registry.list().map((item) => item.code)).toEqual(['fixture_system']);
    expect(registeredSystems.some((system) => system.descriptor.code === 'fixture_system')).toBe(false);
    expect((await registry.load('fixture_system')).descriptor.code).toBe('fixture_system');
    expect(systemModule.validateDocument(source).valid).toBe(true);
    expect(systemModule.validateDocument({ ...source, tags: [''] }).valid).toBe(false);
  });

  it('exporta e importa Portable v2 preservando os dados específicos', async () => {
    const envelope = systemModule.portable.exportMonster(source, 'images/fixture/main.webp');
    expect(envelope).toEqual({
      format: 'biblioteca-de-monstros-digital.monster',
      formatVersion: 2,
      kind: 'monster',
      systemCode: 'fixture_system',
      schemaKey: 'fixture_system.monster',
      schemaVersion: 1,
      monster: {
        name: 'Criatura de Teste',
        status: 'active',
        image: null,
        data: { rating: 7, notes: 'texto', tags: ['alpha'] },
      },
    });
    expect(systemModule.portable.validatePortable(envelope, 2).valid).toBe(true);
    const restored = systemModule.portable.importMonster(envelope, {
      monsterId: '20000000-0000-4000-8000-000000000001',
      libraryId: '20000000-0000-4000-8000-000000000002',
      now: source.createdAt,
      nextId: () => 'next-id',
    });
    expect({ rating: restored.rating, notes: restored.notes, tags: restored.tags }).toEqual({
      rating: source.rating,
      notes: source.notes,
      tags: source.tags,
    });
  });

  it('atravessa os pipelines comuns de ZIP v2 para inspecionar e exportar o fixture', async () => {
    const portableSource = portableImportDocument as FixtureMonster;
    const bytes = await buildMonsterPackageFromRecord({
      document: portableSource,
      imageDataUrl: null,
    }, registry);
    const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'fixture-system.zip', { type: 'application/zip' });
    const inspected = await inspectPortableFile(file, undefined, registry);
    expect(inspected.inspection.systemCode).toBe('fixture_system');
    const envelope = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['monster.json']));
    const prepared = preparePortableMonsterRecord(envelope, runtimeModule, {
      monsterId: portableSource.id,
      libraryId: portableSource.libraryId,
      now: portableSource.createdAt,
      nextId: () => 'next-id',
    }, null);
    const restored = prepared.document as FixtureMonster;
    expect(restored).toEqual(portableSource);
    expect({ name: restored.name, status: restored.status, rating: restored.rating, notes: restored.notes, tags: restored.tags }).toEqual({
      name: portableSource.name,
      status: portableSource.status,
      rating: portableSource.rating,
      notes: portableSource.notes,
      tags: portableSource.tags,
    });
  });

});
