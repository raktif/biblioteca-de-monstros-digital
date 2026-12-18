import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const descriptor = {
    manifestVersion: 1,
    code: 'fixture_system',
    displayName: 'Fixture System',
    moduleVersion: '1.0.0',
    monster: { schemaKey: 'fixture_system.monster', currentSchemaVersion: 1, supportedSchemaVersions: [1] },
    portable: { readFormatVersions: [2], writeFormatVersion: 2, contracts: {} },
  };
  return {
    descriptor,
    references: [] as Array<{ id: string; name: string; status: 'active' | 'archived'; createdAt: string; updatedAt: string; rowVersion: number }>,
    libraries: [] as Array<Record<string, unknown>>,
    mutateOnReadId: null as string | null,
    recordReads: {} as Record<string, number>,
    fakeModule: {
      descriptor,
      validateDocument: () => ({ valid: true, issues: [] }),
      migrateDocument: (value: unknown) => value,
      portable: {
        validatePortable: () => ({ valid: true, issues: [] }),
        exportMonster: (document: { name: string; status: string }) => ({
          format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster',
          systemCode: descriptor.code, schemaKey: descriptor.monster.schemaKey, schemaVersion: 1,
          monster: { name: document.name, status: document.status, image: null, data: { rating: 1, notes: 'synthetic', tags: [] } },
        }),
      },
    },
  };
});

vi.mock('../../src/generated/system-registry', () => ({
  registeredSystems: [{ descriptor: state.descriptor, load: async () => state.fakeModule }],
}));
vi.mock('../../src/infrastructure/monsters', () => ({
  listMonsterExportReferences: async () => state.references,
  getMonster: async (id: string) => {
    const reference = state.references.find((item) => item.id === id)!;
    const reads = state.recordReads[id] = (state.recordReads[id] ?? 0) + 1;
    const changed = reads > 1 && state.mutateOnReadId === id;
    return { imageDataUrl: null, document: {
      id, libraryId: 'synthetic-library', systemCode: state.descriptor.code, schemaKey: state.descriptor.monster.schemaKey,
      schemaVersion: 1, name: reference.name, status: reference.status, image: null, rowVersion: reference.rowVersion,
      rating: 1, notes: 'synthetic', tags: [], createdAt: reference.createdAt, updatedAt: changed ? `${reference.updatedAt}-changed` : reference.updatedAt,
      ...(changed ? { rowVersion: reference.rowVersion + 1 } : {}),
    } };
  },
}));
vi.mock('../../src/infrastructure/libraries', () => ({ listLibraries: async () => state.libraries }));

import type { Library } from '../../src/infrastructure/libraries';
import { buildLibraryPackageParts, exportLibrary } from '../../src/portable/package-export';
import { cancelPortableImport, inspectPortableFile } from '../../src/portable/package-import';

const library = { id: 'synthetic-library', systemCode: state.descriptor.code, name: 'Synthetic archive', imageDataUrl: null } as Library;

afterEach(() => { state.references = []; state.libraries = []; state.mutateOnReadId = null; state.recordReads = {}; vi.unstubAllGlobals(); });

describe('exportação de acervos particionados', () => {
  it.each([100, 1_000, 10_000, 10_001])('mede e valida exportação sintética de %i fichas', async (count) => {
    state.references = Array.from({ length: count }, (_, index) => ({
      id: `monster-${String(index).padStart(6, '0')}`,
      name: `Synthetic monster ${String(index).padStart(6, '0')}`,
      status: index % 9 === 0 ? 'archived' : 'active',
      createdAt: new Date(1_700_000_000_000 + index).toISOString(),
      updatedAt: new Date(1_700_000_000_000 + index).toISOString(),
      rowVersion: 1,
    }));

    const nodeProcess = (globalThis as typeof globalThis & { process?: { memoryUsage: () => { rss: number; heapUsed: number } } }).process;
    const before = nodeProcess?.memoryUsage() ?? { rss: 0, heapUsed: 0 };
    const parts: Array<{ partIndex: number; partCount: number; monsterCount: number; zipBytes: number }> = [];
    let exportedMonsters = 0;
    let totalBytes = 0;
    let elapsedMs = 0;
    const generator = buildLibraryPackageParts(library);
    while (true) {
      const generationStarted = performance.now();
      const next = await generator.next();
      elapsedMs += performance.now() - generationStarted;
      if (next.done) break;
      const part = next.value;
      const record = { partIndex: part.partIndex, partCount: part.partCount, monsterCount: part.monsterCount, zipBytes: part.bytes.byteLength };
      parts.push(record);
      exportedMonsters += part.monsterCount;
      totalBytes += part.bytes.byteLength;
      const result = await inspectPortableFile(new File([Uint8Array.from(part.bytes)], part.filename, { type: 'application/zip' }));
      try {
        expect(result.inspection.errors).toEqual([]);
        expect(result.inspection.packageKind).toBe('library');
        expect(result.inspection.monsterCount).toBe(part.monsterCount);
      } finally {
        cancelPortableImport(result.planId);
      }
    }
    const after = nodeProcess?.memoryUsage() ?? { rss: 0, heapUsed: 0 };
    console.info(`COR-11 benchmark ${JSON.stringify({ monsters: count, parts: parts.length, zipBytes: parts.map((part) => part.zipBytes), totalZipBytes: totalBytes, elapsedMs: Math.round(elapsedMs), rssBefore: before.rss, rssAfter: after.rss, heapBefore: before.heapUsed, heapAfter: after.heapUsed })}`);

    expect(exportedMonsters).toBe(count);
    expect(parts.every((part) => part.monsterCount <= 10_000)).toBe(true);
    expect(parts.map((part) => part.partIndex)).toEqual(parts.map((_, index) => index + 1));
    expect(parts.every((part) => part.partCount === parts.length)).toBe(true);
    if (count > 10_000) expect(parts.length).toBeGreaterThan(1);
  }, 180_000);

  it('mantém as partes salvas e reporta cancelamento entre partes para retomada', async () => {
    state.references = Array.from({ length: 1_500 }, (_, index) => ({ id: `cancel-${index}`, name: `Cancel ${index}`, status: 'active' as const, createdAt: new Date(1_700_000_000_000 + index).toISOString(), updatedAt: new Date(1_700_000_000_000 + index).toISOString(), rowVersion: 1 }));
    state.libraries = [library as unknown as Record<string, unknown>];
    const controller = new AbortController();
    const showSaveFilePicker = vi.fn(async () => ({
      name: 'synthetic.parte-00001.library.zip',
      createWritable: async () => ({ write: async () => {}, close: async () => { controller.abort(); } }),
    }));
    vi.stubGlobal('window', { showSaveFilePicker });

    const report = await exportLibrary(library.id, undefined, controller.signal);
    expect(report.cancelled).toBe(true);
    expect(report.partCount).toBeGreaterThan(1);
    expect(report.savedParts).toHaveLength(1);
    expect(showSaveFilePicker).toHaveBeenCalledOnce();
  }, 60_000);

  it('preserva partes já salvas e informa recuperação se uma parte posterior falhar', async () => {
    state.references = Array.from({ length: 1_500 }, (_, index) => ({ id: `failure-${index}`, name: `Failure ${index}`, status: 'active' as const, createdAt: new Date(1_700_000_000_000 + index).toISOString(), updatedAt: new Date(1_700_000_000_000 + index).toISOString(), rowVersion: 1 }));
    state.libraries = [library as unknown as Record<string, unknown>];
    let saves = 0;
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn(async () => {
      saves += 1;
      if (saves > 1) throw new Error('synthetic picker failure');
      return { name: 'synthetic.parte-00001.library.zip', createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
    }) });

    await expect(exportLibrary(library.id)).rejects.toMatchObject({
      name: 'LibraryExportError',
      partIndex: 2,
      savedParts: [{ filename: 'synthetic.parte-00001.library.zip' }],
    });
  }, 60_000);
  it('stops if a monster changes between preflight and build and reports the active part', async () => {
    state.references = Array.from({ length: 1_500 }, (_, index) => ({ id: `changed-${index}`, name: `Changed ${index}`, status: 'active' as const, createdAt: new Date(1_700_000_000_000 + index).toISOString(), updatedAt: new Date(1_700_000_000_000 + index).toISOString(), rowVersion: 1 }));
    state.libraries = [library as unknown as Record<string, unknown>];
    state.mutateOnReadId = 'changed-1200';
    let saves = 0;
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn(async () => {
      saves += 1;
      return { name: `synthetic.part-${saves}.library.zip`, createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
    }) });

    await expect(exportLibrary(library.id)).rejects.toMatchObject({
      name: 'LibraryExportError',
      partIndex: 2,
      savedParts: [{ filename: 'synthetic.part-1.library.zip' }],
      message: expect.stringContaining('PACKAGE_EXPORT_SOURCE_CHANGED'),
    });
    expect(saves).toBe(1);
  }, 60_000);
});
