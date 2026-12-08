import { webcrypto } from 'node:crypto';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { executePortableImport, importPortableMonster, inspectPortableFile, preparePortableMonsterRecord } from '../../src/portable/package-import';
import { buildLibraryPackageParts, buildMonsterPackageFromRecord } from '../../src/portable/package-export';
import { createLibrary, deleteLibraryPermanently, listLibraries, moveLibraryToTrash } from '../../src/infrastructure/libraries';
import { createMonster } from '../../src/infrastructure/monsters';
import type { PortableMonsterEnvelopeV2 } from '../../src/portable/types';
import { registeredSystems } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';
import type { RpgSystemModule } from '../../src/core/systems/system-module';
import { descriptor, systemModule, type FixtureMonster } from '../fixtures/systems/fixture_system/web';
import portableImportDocument from '../fixtures/systems/fixture_system/fixtures/portable-import-document.json';

const nativeState = vi.hoisted(() => ({ enabled: false }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => ({ libraryId: 'native-library', monsters: [] })), isTauri: () => nativeState.enabled }));
import { invoke } from '@tauri-apps/api/core';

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

  it('permite warnings na validação dos codecs ao importar e exportar ZIP', async () => {
    const warningResult = {
      valid: true,
      issues: [{ code: 'CUSTOM_REVIEW', path: '/notes', message: 'Revisar anotação.', severity: 'warning' as const }],
    };
    const warningModule: RpgSystemModule = {
      ...runtimeModule,
      validateDocument: () => warningResult,
      portable: {
        ...runtimeModule.portable,
        validatePortable: () => warningResult,
      },
    };
    const envelope = runtimeModule.portable.exportMonster(source, 'images/fixture/main.webp') as PortableMonsterEnvelopeV2;
    const context = {
      monsterId: '20000000-0000-4000-8000-000000000001',
      libraryId: '20000000-0000-4000-8000-000000000002',
      now: source.createdAt,
      nextId: () => 'next-id',
    };

    expect(importPortableMonster(envelope, warningModule, context)).toMatchObject({ rating: source.rating });
    const warningRegistry = new SystemRegistry([{ descriptor, load: async () => warningModule }]);
    const bytes = await buildMonsterPackageFromRecord({ document: source, imageDataUrl: null }, warningRegistry);
    const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'fixture-warning.zip', { type: 'application/zip' });
    const inspected = await inspectPortableFile(file, undefined, warningRegistry);
    expect(inspected.inspection.systemCode).toBe('fixture_system');
    expect(inspected.inspection.warnings).toEqual(['monster.json: Aviso /notes: Revisar anotação.']);
    const target = await createLibrary({ name: 'Destino de teste', systemCode: 'fixture_system' as never });
    const report = await executePortableImport({ planId: inspected.planId, targetLibraryId: target.id }, 'monster');
    expect(report.warnings).toEqual(['monster.json: Aviso /notes: Revisar anotação.']);
    expect(report.warningCount).toBe(1);
    await moveLibraryToTrash(target);
    await deleteLibraryPermanently(target.id, target.name);

    const errorModule: RpgSystemModule = {
      ...warningModule,
      portable: {
        ...warningModule.portable,
        validatePortable: () => ({
          valid: true,
          issues: [...warningResult.issues, { code: 'INVALID_DATA', path: '/rating', message: 'Valor inválido.', severity: 'error' }],
        }),
      },
    };
    const errorRegistry = new SystemRegistry([{ descriptor, load: async () => errorModule }]);
    await expect(inspectPortableFile(file, undefined, errorRegistry))
      .rejects.toThrow('PACKAGE_CODEC_VALIDATION_FAILED');
  });

  it('retorna infos sem somá-las a warningCount no relatório de importação', async () => {
    const infoResult = {
      valid: true,
      issues: [{ code: 'CONTEXT', path: '/notes', message: 'Contexto adicional.', severity: 'info' as const }],
    };
    const infoModule: RpgSystemModule = {
      ...runtimeModule,
      validateDocument: () => infoResult,
      portable: { ...runtimeModule.portable, validatePortable: () => infoResult },
    };
    const infoRegistry = new SystemRegistry([{ descriptor, load: async () => infoModule }]);
    const bytes = await buildMonsterPackageFromRecord({ document: source, imageDataUrl: null }, infoRegistry);
    const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'fixture-info.zip', { type: 'application/zip' });
    const inspected = await inspectPortableFile(file, undefined, infoRegistry);
    expect(inspected.inspection.warnings).toEqual([]);
    expect(inspected.inspection.infos).toEqual(['monster.json: Informação /notes: Contexto adicional.']);
    const target = await createLibrary({ name: 'Destino informativo', systemCode: 'fixture_system' as never });
    const report = await executePortableImport({ planId: inspected.planId, targetLibraryId: target.id }, 'monster');
    expect(report.warningCount).toBe(0);
    expect(report.warnings).toEqual([]);
    expect(report.infos).toEqual(['monster.json: Informação /notes: Contexto adicional.']);
    await moveLibraryToTrash(target);
    await deleteLibraryPermanently(target.id, target.name);
  });

  it('preserva caminhos distintos quando dois monstros têm warnings e infos iguais', async () => {
    const notices = {
      valid: true,
      issues: [
        { code: 'REVIEW', path: '/notes', message: 'Revisar anotação.', severity: 'warning' as const },
        { code: 'CONTEXT', path: '/tags', message: 'Contexto adicional.', severity: 'info' as const },
      ],
    };
    const noticesModule: RpgSystemModule = {
      ...runtimeModule,
      validateDocument: () => notices,
      portable: { ...runtimeModule.portable, validatePortable: () => notices },
    };
    const noticesRegistry = new SystemRegistry([{ descriptor, load: async () => noticesModule }]);
    const sourceLibrary = await createLibrary({ name: 'Biblioteca com dois monstros', systemCode: 'fixture_system' as never });
    await createMonster(sourceLibrary.id, { ...source, name: 'Primeiro' }, null, noticesRegistry);
    await createMonster(sourceLibrary.id, { ...source, name: 'Segundo' }, null, noticesRegistry);
    const parts = buildLibraryPackageParts(sourceLibrary, undefined, undefined, true, noticesRegistry);
    const part = await parts.next();
    expect(part.done).toBe(false);
    const file = new File([new Uint8Array(part.value!.bytes).buffer as ArrayBuffer], 'fixture-two-monsters.zip', { type: 'application/zip' });
    const inspection = await inspectPortableFile(file, undefined, noticesRegistry);
    expect(inspection.inspection.warnings).toEqual([
      'monsters/000001.monster.json: Aviso /notes: Revisar anotação.',
      'monsters/000002.monster.json: Aviso /notes: Revisar anotação.',
    ]);
    expect(inspection.inspection.infos).toEqual([
      'monsters/000001.monster.json: Informação /tags: Contexto adicional.',
      'monsters/000002.monster.json: Informação /tags: Contexto adicional.',
    ]);

    const report = await executePortableImport({ planId: inspection.planId, createLibrary: true }, 'library');
    expect(report.warningCount).toBe(2);
    expect(report.warnings).toEqual(inspection.inspection.warnings);
    expect(report.infos).toEqual(inspection.inspection.infos);
    const importedLibrary = (await listLibraries()).find((library) => library.id === report.createdLibraryId);
    if (importedLibrary) {
      await moveLibraryToTrash(importedLibrary);
      await deleteLibraryPermanently(importedLibrary.id, importedLibrary.name);
    }
    await moveLibraryToTrash(sourceLibrary);
    await deleteLibraryPermanently(sourceLibrary.id, sourceLibrary.name);
  });

  it.each([
    { label: 'valid false', validation: { valid: false, issues: [] } },
    { label: 'severity error with valid true', validation: { valid: true, issues: [{ code: 'INVALID_DATA', path: '/rating', message: 'Valor inválido.', severity: 'error' as const }] } },
  ])('bloqueia batch Tauri antes do invoke quando contrato documental está $label', async ({ validation }) => {
    const warningResult = { valid: true, issues: [{ code: 'REVIEW', path: '/notes', message: 'Review.', severity: 'warning' as const }] };
    const invalidModule: RpgSystemModule = {
      ...runtimeModule,
      validateDocument: () => validation,
      portable: { ...runtimeModule.portable, validatePortable: () => warningResult },
    };
    const invalidRegistry = new SystemRegistry([{ descriptor, load: async () => invalidModule }]);
    const bytes = await buildMonsterPackageFromRecord({ document: source, imageDataUrl: null }, registry);
    const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'fixture-native-invalid.zip', { type: 'application/zip' });
    const inspected = await inspectPortableFile(file, undefined, invalidRegistry);
    nativeState.enabled = true;
    vi.mocked(invoke).mockClear();
    try {
      await expect(executePortableImport({ planId: inspected.planId, targetLibraryId: 'native-library' }, 'monster'))
        .rejects.toThrow('PACKAGE_MONSTER_INVALID');
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      nativeState.enabled = false;
    }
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
