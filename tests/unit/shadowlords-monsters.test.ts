import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/shadowlords3e/valid-monster.json';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import { createLibrary } from '../../src/infrastructure/libraries';
import { createMonster, deleteMonsterPermanently, getMonster, listMonsters, moveMonsterToTrash, restoreMonster, updateMonster } from '../../src/infrastructure/monsters';

describe('fichas Shadowlords no adaptador de navegador', () => {
  it('faz round-trip da ficha Bugbear e permite criar uma ficha de biblioteca Shadowlords', async () => {
    const library = await createLibrary({ name: `Biblioteca Shadowlords ${crypto.randomUUID()}`, systemCode: 'shadowlords3e' });
    const created = await createMonster(library.id, structuredClone(fixture) as ShadowlordsMonster, null);
    const saved = created.document as ShadowlordsMonster;

    expect(saved.systemCode).toBe('shadowlords3e');
    expect(saved.libraryId).toBe(library.id);
    expect(saved.profiles).toHaveLength(2);
    expect(saved.profiles[0].statistics.defense.final).toBe(11);
    expect(saved.profiles[0].statistics.damageReductions[0].value).toBe(2);
    expect(saved.profiles[0].statistics.attacks[0].damageFormula).toBe('1d6+1');
    expect(saved.profiles[0].statistics.skills[0].name).toBe('Rastreamento');
    expect(saved.profiles[0].statistics.traits[0].name).toBe('Visão no brejo');
    expect(saved.profiles[0].statistics.spells[0].name).toBe('Sinal de alerta');
    expect((await getMonster(saved.id)).document).toEqual(saved);

    const edited = await updateMonster(saved.id, { ...saved, name: 'Bugbear editado' }, null, false, saved.rowVersion ?? 1);
    expect(edited.document.name).toBe('Bugbear editado');
    expect((await listMonsters(library.id, 'active')).map(({ name }) => name)).toEqual(['Bugbear editado']);

    await moveMonsterToTrash(saved.id, edited.document.rowVersion ?? 2);
    expect(await listMonsters(library.id, 'trashed')).toHaveLength(1);
    await restoreMonster(saved.id);
    expect((await getMonster(saved.id)).document.status).toBe('active');
    await moveMonsterToTrash(saved.id, (await getMonster(saved.id)).document.rowVersion ?? 3);
    await deleteMonsterPermanently(saved.id, edited.document.name);
    expect(await listMonsters(library.id, 'all')).toHaveLength(0);
  });
});
