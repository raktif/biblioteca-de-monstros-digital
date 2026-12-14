import { describe, expect, it, vi } from 'vitest';
import fixture from '../../systems/add2e/fixtures/valid-monster.json';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import { createLibrary, getActiveBrowserLibrary } from '../../src/infrastructure/libraries';
import { createMonster } from '../../src/infrastructure/monsters';

describe('fallback de bibliotecas no adaptador de navegador', () => {
  it('usa a biblioteca em memória após falha de gravação mesmo com storage antigo legível', async () => {
    const oldLibrary = {
      id: 'stored-library',
      systemCode: 'add2e',
      systemName: 'Advanced Dungeons & Dragons 2ª Edição',
      name: 'Biblioteca anterior',
      imageDataUrl: null,
      cropX: 50,
      cropY: 50,
      activeMonsterCount: 0,
      totalMonsterCount: 0,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      deletedAt: null,
      purgeAfter: null,
      rowVersion: 1,
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === 'bmd.stage2.libraries' ? JSON.stringify([oldLibrary]) : null,
      setItem: () => { throw new Error('QuotaExceededError'); },
    });

    try {
      const library = await createLibrary({ name: 'Biblioteca nova em memória', systemCode: 'add2e' });
      expect(getActiveBrowserLibrary(library.id)).toEqual(library);

      const monster = await createMonster(library.id, structuredClone(fixture) as Add2EMonster, null);
      expect(monster.document.libraryId).toBe(library.id);
      expect(monster.document.systemCode).toBe('add2e');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
