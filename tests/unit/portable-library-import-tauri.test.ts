import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock, isTauri: () => true }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));

import { executePortableImport, inspectPortableFile } from '../../src/portable/package-import';

const fixturePath = fileURLToPath(new URL('../../fixtures/portable-v2/valid/add2e-library-two-monsters-v2.zip', import.meta.url));

describe('importação nativa de bibliotecas portáteis', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('prepara as fichas com um libraryId válido antes da biblioteca ser criada no backend', async () => {
    const importedLibrary = { id: 'created-library-id', name: 'Biblioteca importada', systemCode: 'add2e' };
    let libraries: typeof importedLibrary[] = [];
    let submittedRecords: Array<{ document: { libraryId: string } }> = [];
    invokeMock.mockImplementation(async (command: string, args?: { records?: typeof submittedRecords }) => {
      if (command === 'library_list') return libraries;
      if (command === 'portable_import_batch') {
        submittedRecords = args?.records ?? [];
        libraries = [importedLibrary];
        return { libraryId: importedLibrary.id, monsters: [] };
      }
      throw new Error(`Comando inesperado: ${command}`);
    });
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));

    const bytes = await readFile(fixturePath);
    const file = new File([new Uint8Array(bytes)], 'library.zip', { type: 'application/zip' });
    const plan = await inspectPortableFile(file);
    await executePortableImport({ planId: plan.planId, createLibrary: true }, 'library');

    expect(submittedRecords).toHaveLength(2);
    for (const record of submittedRecords) expect(record.document.libraryId).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
