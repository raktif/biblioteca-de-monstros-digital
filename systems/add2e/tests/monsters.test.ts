import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import type { Add2EMonster } from '../web/generated/monster-v1';
import { createLibrary } from '../../../src/infrastructure/libraries';
import {
  createMonster, deleteMonsterPermanently, getMonster, listMonsters, queryMonsters, updateMonster,
  moveMonsterToTrash, restoreMonster, setMonsterArchived,
} from '../../../src/infrastructure/monsters';

describe('fichas AD&D no adaptador de navegador', () => {
  it('pesquisa searchText projetado não facetado e preserva secondaryLabel', async () => {
    const library = await createLibrary({ name: `Biblioteca de teste ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const source = structuredClone(fixture) as Add2EMonster;
    source.name = 'Criatura de teste';
    source.editorialCategory = 'Arquivo Élfico';
    const created = await createMonster(library.id, source, null);
    const result = await queryMonsters({ libraryId: library.id, status: 'active', search: '  ARQUIVO   elfíco  ' });

    expect(result.total).toBe(1);
    expect(result.items[0].secondaryLabel).toBe('Arquivo Élfico');
    expect(result.items[0].searchText).toContain('Arquivo Élfico');
    expect(result.items[0].id).toBe(created.document.id);
  });

  it('faz round-trip de perfis, psionismo, tabela e referências e percorre o ciclo de vida', async () => {
    const library = await createLibrary({ name: `Biblioteca de teste ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const source = structuredClone(fixture) as Add2EMonster;
    source.profiles[0].organization = 'colônia sazonal com três subgrupos';
    source.profiles[0].size = 'entre 2,1 m e 2,7 m';
    source.profiles[0].statistics.alignment = 'Leal e neutro (variação local)';
    const created = await createMonster(library.id, source, null);

    const createdDocument = created.document as Add2EMonster;
    expect(createdDocument.libraryId).toBe(library.id);
    expect(createdDocument.id).not.toBe(source.id);
    expect(createdDocument.profiles).toEqual(source.profiles);
    expect(createdDocument.auxiliaryTables).toEqual(source.auxiliaryTables);
    expect(createdDocument.sources).toEqual(source.sources);
    expect(createdDocument.profiles[0]).toMatchObject({
      organization: 'colônia sazonal com três subgrupos',
      size: 'entre 2,1 m e 2,7 m',
    });
    expect(createdDocument.profiles[0].statistics.alignment).toBe('Leal e neutro (variação local)');
    expect(createdDocument.profiles[0].statistics.psionics).toEqual(source.profiles[0].statistics.psionics);
    expect((await getMonster(createdDocument.id)).document).toEqual(createdDocument);

    const edited = await updateMonster(createdDocument.id, { ...createdDocument, name: 'Bugbear editado' }, null, false, createdDocument.rowVersion ?? 1);
    expect(edited.document.name).toBe('Bugbear editado');
    expect((await listMonsters(library.id, 'active')).map(({ name }) => name)).toEqual(['Bugbear editado']);

    const archived = await setMonsterArchived(createdDocument.id, true, edited.document.rowVersion ?? 2);
    expect(archived.document.status).toBe('archived');
    await moveMonsterToTrash(createdDocument.id, archived.document.rowVersion ?? 2);
    expect(await listMonsters(library.id, 'trashed')).toHaveLength(1);
    await restoreMonster(createdDocument.id);
    expect((await getMonster(createdDocument.id)).document.status).toBe('archived');
    await moveMonsterToTrash(createdDocument.id, (await getMonster(createdDocument.id)).document.rowVersion ?? 3);
    await deleteMonsterPermanently(createdDocument.id, edited.document.name);
    expect(await listMonsters(library.id, 'all')).toHaveLength(0);
  });
});
