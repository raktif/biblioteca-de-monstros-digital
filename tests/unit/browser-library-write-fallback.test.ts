import { afterEach, describe, expect, it, vi } from 'vitest';
import add2eFixture from '../../systems/add2e/fixtures/valid-monster.json';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import { createLibrary, listLibraries } from '../../src/infrastructure/libraries';
import { createMonster, listMonsters } from '../../src/infrastructure/monsters';

describe('fallback do adapter quando localStorage rejeita gravações', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('usa memória após gravação falha sobre storage vazio e persiste novamente quando a escrita volta a funcionar', async () => {
    let persistedLibraries = '[]';
    let persistedMonsters: string | null = null;
    let rejectWrites = true;
    const storage = {
      getItem: vi.fn((key: string) => key === 'bmd.stage2.libraries' ? persistedLibraries : persistedMonsters),
      setItem: vi.fn((key: string, value: string) => {
        if (rejectWrites && ['bmd.stage2.libraries', 'bmd.stage3.monsters'].includes(key)) throw new DOMException('Quota excedida.', 'QuotaExceededError');
        if (key === 'bmd.stage2.libraries') persistedLibraries = value;
        else persistedMonsters = value;
      }),
    };
    vi.stubGlobal('localStorage', storage);

    const firstLibrary = await createLibrary({ name: `Fallback persistente ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const created = await createMonster(firstLibrary.id, structuredClone(add2eFixture) as Add2EMonster, null);

    expect(storage.getItem).toHaveBeenCalledWith('bmd.stage2.libraries');
    expect(storage.setItem).toHaveBeenCalledWith('bmd.stage2.libraries', expect.any(String));
    expect(storage.getItem).toHaveBeenCalledWith('bmd.stage3.monsters');
    expect(storage.setItem).toHaveBeenCalledWith('bmd.stage3.monsters', expect.any(String));
    expect(created.document.libraryId).toBe(firstLibrary.id);
    expect((await listLibraries()).find(({ id }) => id === firstLibrary.id)?.totalMonsterCount).toBe(1);
    expect((await listMonsters(firstLibrary.id, 'active')).map(({ id }) => id)).toEqual([created.document.id]);
    expect(persistedLibraries).toBe('[]');

    rejectWrites = false;
    const secondLibrary = await createLibrary({ name: `Storage restaurado ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const secondCreated = await createMonster(secondLibrary.id, structuredClone(add2eFixture) as Add2EMonster, null);

    expect(JSON.parse(persistedLibraries).map((library: { id: string }) => library.id)).toEqual([firstLibrary.id, secondLibrary.id]);
    expect(JSON.parse(persistedMonsters!).map((monster: { document: { id: string } }) => monster.document.id)).toEqual([created.document.id, secondCreated.document.id]);
    expect((await listLibraries()).map(({ id }) => id)).toContain(firstLibrary.id);
    expect((await listLibraries()).map(({ id }) => id)).toContain(secondLibrary.id);
    expect((await listMonsters(firstLibrary.id, 'active')).map(({ id }) => id)).toEqual([created.document.id]);
    expect((await listMonsters(secondLibrary.id, 'active')).map(({ id }) => id)).toEqual([secondCreated.document.id]);
  });
});
