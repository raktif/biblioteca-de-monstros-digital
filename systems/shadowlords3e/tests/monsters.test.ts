import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import type { ShadowlordsMonster } from '../web/generated/monster-v1';
import { sizeOptions, terrainOptions } from '../web/vocabularies';
import { createLibrary } from '../../../src/infrastructure/libraries';
import { createMonster, deleteMonsterPermanently, getMonster, listMonsters, moveMonsterToTrash, restoreMonster, setMonsterArchived, updateMonster } from '../../../src/infrastructure/monsters';

describe('fichas Shadowlords no adaptador de navegador', () => {
  it('preserva códigos técnicos, rótulos e notas narrativas de porte no ciclo persistido', async () => {
    const library = await createLibrary({ name: `Biblioteca Shadowlords ${crypto.randomUUID()}`, systemCode: 'shadowlords3e' });
    const source = structuredClone(fixture) as ShadowlordsMonster;
    source.profiles[0].terrains = [{ code: 'lakes', other: null }];
    source.profiles[0].size = 'immense';
    source.profiles[0].kind = 'leader';
    source.profiles[0].profileNotes = 'Porte imenso, acima da escala comum.';

    const saved = (await createMonster(library.id, source, null)).document as ShadowlordsMonster;
    const readBack = (await getMonster(saved.id)).document as ShadowlordsMonster;
    expect(readBack.profiles[0]).toMatchObject({
      kind: 'leader', size: 'immense', profileNotes: 'Porte imenso, acima da escala comum.',
      terrains: [{ code: 'lakes', other: null }],
    });
    expect(terrainOptions.find(([code]) => code === readBack.profiles[0].terrains[0].code)).toEqual(['lakes', 'Lagos']);
    expect(sizeOptions.find(([code]) => code === readBack.profiles[0].size)).toEqual(['immense', 'Imenso']);
  });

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

    const archived = await setMonsterArchived(saved.id, true, edited.document.rowVersion ?? 2);
    expect(archived.document.status).toBe('archived');
    const unarchived = await setMonsterArchived(saved.id, false, archived.document.rowVersion ?? 3);
    expect(unarchived.document.status).toBe('active');

    await moveMonsterToTrash(saved.id, unarchived.document.rowVersion ?? 4);
    expect(await listMonsters(library.id, 'trashed')).toHaveLength(1);
    await restoreMonster(saved.id);
    expect((await getMonster(saved.id)).document.status).toBe('active');
    await moveMonsterToTrash(saved.id, (await getMonster(saved.id)).document.rowVersion ?? 3);
    await deleteMonsterPermanently(saved.id, edited.document.name);
    expect(await listMonsters(library.id, 'all')).toHaveLength(0);
  });
});
