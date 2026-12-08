import { afterEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => {
  const descriptor = { code: 'export_reference_test' };
  const project = vi.fn(() => ({ secondaryLabel: null, searchText: [], facets: [] }));
  return {
    descriptor,
    project,
    tauri: false,
    invoke: vi.fn(async (_command: string, _args: unknown): Promise<{ items: Array<{ id: string; name: string; status: string; createdAt: string; updatedAt: string; rowVersion: number }>; total: number; page: number; pageSize: number }> => ({ items: [], total: 0, page: 0, pageSize: 100 })),
    module: { descriptor, project, facets: [] },
  };
});

vi.mock('../../src/generated/system-registry', () => ({
  registeredSystems: [{ descriptor: fixtures.descriptor, load: async () => fixtures.module }],
}));
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => fixtures.tauri,
  invoke: fixtures.invoke,
}));

import { listMonsterExportReferences } from '../../src/infrastructure/monsters';

afterEach(() => {
  vi.unstubAllGlobals();
  fixtures.project.mockClear();
  fixtures.invoke.mockReset();
  fixtures.tauri = false;
});

describe('referências de exportação browser', () => {
  it.each([100, 1_000, 10_000, 10_001])('varre uma vez e retorna somente metadados para %i fichas', async (count) => {
    const imageDataUrl = `data:image/webp;base64,${'QUJD'.repeat(128)}`;
    const stored: Array<{ document: Record<string, unknown>; imageDataUrl: string; previousStatus: string | null }> = Array.from({ length: count }, (_, index) => {
      const timestamp = new Date(1_700_000_000_000 + index).toISOString();
      return {
        document: {
          id: `export-${String(index).padStart(6, '0')}`,
          libraryId: 'library-target',
          systemCode: fixtures.descriptor.code,
          schemaKey: 'export_reference_test.monster',
          schemaVersion: 1,
          name: `Monster ${String(index).padStart(6, '0')}`,
          status: index === 0 ? 'archived' : 'active',
          image: null,
          createdAt: timestamp,
          updatedAt: timestamp,
          rowVersion: 1,
        },
        imageDataUrl,
        previousStatus: null,
      };
    });
    stored.push({
      document: { id: 'trashed', libraryId: 'library-target', status: 'trashed', name: 'Trash', createdAt: '', updatedAt: '', rowVersion: 1 },
      imageDataUrl,
      previousStatus: 'active',
    });
    stored.push({
      document: { id: 'other-library', libraryId: 'library-other', status: 'active', name: 'Other', createdAt: '', updatedAt: '', rowVersion: 1 },
      imageDataUrl,
      previousStatus: null,
    });

    const getItem = vi.fn((key: string) => key === 'bmd.stage3.monsters' ? JSON.stringify(stored) : null);
    vi.stubGlobal('localStorage', { getItem });
    const startedAt = performance.now();
    const references = await listMonsterExportReferences('library-target');
    const elapsedMs = performance.now() - startedAt;

    expect(references).toHaveLength(count);
    expect(getItem).toHaveBeenCalledOnce();
    expect(fixtures.project).not.toHaveBeenCalled();
    expect(references.every((reference) => Object.keys(reference).sort().join(',') === 'createdAt,id,name,rowVersion,status,updatedAt')).toBe(true);
    expect(references.some((reference) => 'imageDataUrl' in reference)).toBe(false);
    expect(references.some((reference) => String(reference.status) === 'trashed')).toBe(false);
    console.info(`COR-11 browser reference scan ${JSON.stringify({ monsters: count, references: references.length, storageReads: getItem.mock.calls.length, elapsedMs: Math.round(elapsedMs) })}`);
  }, 30_000);

  it('pagina o bridge Tauri com consultas limitadas que retornam somente referências', async () => {
    fixtures.tauri = true;
    fixtures.invoke.mockImplementation(async (command, params) => {
      expect(command).toBe('monster_export_reference_page');
      const query = (params as { query: { status: string; page: number; pageSize: number } }).query;
      expect(query.pageSize).toBe(100);
      const total = query.status === 'active' ? 101 : 2;
      const start = query.page * query.pageSize;
      const count = Math.min(query.pageSize, Math.max(0, total - start));
      const items = Array.from({ length: count }, (_, index) => ({
        id: `${query.status}-${start + index}`,
        name: `${query.status} ${start + index}`,
        status: query.status,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-02T00:00:00Z',
        rowVersion: 1,
      }));
      return { items, total, page: query.page, pageSize: query.pageSize };
    });

    const references = await listMonsterExportReferences('library-native');
    expect(references).toHaveLength(103);
    expect(fixtures.invoke).toHaveBeenCalledTimes(3);
    expect(fixtures.project).not.toHaveBeenCalled();
    expect(references.every((reference) => !('imageDataUrl' in reference))).toBe(true);
  });

  it('para a coleta Tauri após cancelamento da primeira página sem pedir as páginas seguintes', async () => {
    fixtures.tauri = true;
    const controller = new AbortController();
    fixtures.invoke.mockImplementation(async () => {
      controller.abort();
      return { items: [], total: 250, page: 0, pageSize: 100 };
    });

    await expect(listMonsterExportReferences('library-native', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fixtures.invoke).toHaveBeenCalledOnce();
  });

  it('checa cancelamento antes e depois da leitura síncrona do armazenamento browser', async () => {
    const alreadyCancelled = new AbortController();
    alreadyCancelled.abort();
    const getItem = vi.fn(() => '[]');
    vi.stubGlobal('localStorage', { getItem });
    await expect(listMonsterExportReferences('library-browser', alreadyCancelled.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(getItem).not.toHaveBeenCalled();

    const controller = new AbortController();
    getItem.mockImplementation(() => {
      controller.abort();
      return '[]';
    });

    await expect(listMonsterExportReferences('library-browser', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(getItem).toHaveBeenCalledOnce();
  });
});
