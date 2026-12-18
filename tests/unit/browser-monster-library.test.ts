import { afterEach, describe, expect, it, vi } from 'vitest';
import add2eFixture from '../../systems/add2e/fixtures/valid-monster.json';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import { createLibrary, listLibraries, listTrashedLibraries, moveLibraryToTrash } from '../../src/infrastructure/libraries';
import { createMonster, listMonsters } from '../../src/infrastructure/monsters';

describe('resolução de biblioteca do adapter de navegador', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cria ficha usando o armazenamento em memória quando localStorage está indisponível', async () => {
    vi.stubGlobal('localStorage', undefined);
    const library = await createLibrary({ name: `Fallback em memória ${crypto.randomUUID()}`, systemCode: 'add2e' });

    const created = await createMonster(library.id, structuredClone(add2eFixture) as Add2EMonster, null);

    expect(created.document.libraryId).toBe(library.id);
    expect((await listMonsters(library.id, 'active')).map(({ id }) => id)).toEqual([created.document.id]);
    expect((await listLibraries()).find(({ id }) => id === library.id)?.totalMonsterCount).toBe(1);
  });

  it('rejeita biblioteca na lixeira e não persiste ficha', async () => {
    const library = await createLibrary({ name: `Biblioteca removida ${crypto.randomUUID()}`, systemCode: 'add2e' });
    await moveLibraryToTrash(library);

    await expect(createMonster(library.id, structuredClone(add2eFixture) as Add2EMonster, null))
      .rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' });

    expect(await listMonsters(library.id, 'all')).toEqual([]);
    expect((await listTrashedLibraries()).find(({ id }) => id === library.id)?.totalMonsterCount).toBe(0);
  });

  it('rejeita sistema diferente e não persiste ficha', async () => {
    const library = await createLibrary({ name: `Sistema incompatível ${crypto.randomUUID()}`, systemCode: 'shadowlords3e' });

    await expect(createMonster(library.id, structuredClone(add2eFixture) as Add2EMonster, null))
      .rejects.toMatchObject({ code: 'MONSTER_SYSTEM_MISMATCH' });

    expect(await listMonsters(library.id, 'all')).toEqual([]);
    expect((await listLibraries()).find(({ id }) => id === library.id)?.totalMonsterCount).toBe(0);
  });
});
