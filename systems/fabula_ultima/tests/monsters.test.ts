import { describe, expect, it } from 'vitest';
import domainSchema from '../contracts/domain/monster-v1.schema.json';
import portableSchema from '../contracts/portable/v2/monster-data-v1.schema.json';
import invalidChampion from '../fixtures/invalid-champion.json';
import invalidLevel from '../fixtures/invalid-level.json';
import fixture from '../fixtures/valid-monster.json';
import equipmentCatalog from '../catalogs/v1/equipment.json';
import { systemModule } from '../web';
import { validateMonsterV1, validatePortableFormat2DataV1 } from '../web/generated/validators';

describe('Fábula Última FU-1 contracts', () => {
  it('initializes draft timestamps from the creation context', () => {
    const draft = systemModule.createDraft({
      monsterId: '33333333-3333-4333-8333-333333333333',
      libraryId: '44444444-4444-4444-8444-444444444444',
      now: '2027-01-02T03:04:05.000Z',
      nextId: () => '55555555-5555-4555-8555-555555555555',
    });
    expect(draft.createdAt).toBe('2027-01-02T03:04:05.000Z');
    expect(draft.updatedAt).toBe('2027-01-02T03:04:05.000Z');
  });

  it('accepts the representative fixture and rejects level and rank boundary violations', () => {
    expect(validateMonsterV1(fixture)).toBe(true);
    expect(validateMonsterV1(invalidLevel)).toBe(false);
    expect(validateMonsterV1(invalidChampion)).toBe(false);
    expect(systemModule.validateDocument(fixture).valid).toBe(true);
  });

  it('keeps portable v2 data aligned with the domain data definition', () => {
    expect(portableSchema.title).toBe('Fábula Última portable data v1 for BMD v2');
    const core = new Set(['id', 'libraryId', 'systemCode', 'schemaKey', 'schemaVersion', 'name', 'status', 'image', 'contentHash', 'createdAt', 'updatedAt', 'rowVersion']);
    const domainProperties = Object.fromEntries(Object.entries(domainSchema.properties).filter(([key]) => !core.has(key)));
    expect(portableSchema.properties).toEqual(domainProperties);
    expect(portableSchema.required).toEqual(domainSchema.required.filter((key) => !core.has(key)));
    expect(portableSchema.$defs).toEqual(domainSchema.$defs);
  });

  it('keeps catalog entries versioned and limits mechanics to values supplied by the directive', () => {
    expect(equipmentCatalog.catalogVersion).toBe(1);
    expect(equipmentCatalog.items).toHaveLength(2);
    expect(equipmentCatalog.items[0]).toMatchObject({
      code: 'armor.brigandine.v1', kind: 'armor', name: 'Brigantina', initiativeModifier: -2,
      defense: { kind: 'fixed', value: 10 }, magicDefense: { kind: 'attribute', attribute: 'astucia' },
    });
    expect(equipmentCatalog.items[1]).toMatchObject({ code: 'basic.waraxe', kind: 'weapon', name: 'Waraxe' });
    expect(equipmentCatalog.items[1]).not.toHaveProperty('damage');
  });

  it('exports and imports portable v2 without losing system data or free text', () => {
    const exported = systemModule.portable.exportMonster(fixture, 'images/fu-test.webp') as any;
    expect(systemModule.portable.validatePortable(exported, 2).valid).toBe(true);
    expect(validatePortableFormat2DataV1(exported.monster.data)).toBe(true);
    const imported = systemModule.portable.importMonster(exported, {
      monsterId: '33333333-3333-4333-8333-333333333333',
      libraryId: '44444444-4444-4444-8444-444444444444',
      now: '2026-12-02T10:00:00.000Z',
      nextId: () => '55555555-5555-4555-8555-555555555555',
    });
    const reexported = systemModule.portable.exportMonster(imported, 'images/fu-test.webp') as any;
    expect(reexported.monster.data).toEqual(exported.monster.data);
    expect(imported.id).toBe('33333333-3333-4333-8333-333333333333');
    expect(imported.libraryId).toBe('44444444-4444-4444-8444-444444444444');
  });

  it('projects stable species, rank and affinity facets and indexes trait text for search', () => {
    const projection = systemModule.project(fixture);
    expect(projection.searchText).toContain('Corpo mecânico');
    expect(projection.searchText).toContain('Texto livre preservado sem interpretação mecânica nesta fase.');
    expect(projection.facets).toEqual([
      { key: 'species', value: 'construct' }, { key: 'rank', value: 'soldier' },
      { key: 'affinity', value: 'vulnerable' }, { key: 'affinity', value: 'immune' },
    ]);
    expect(systemModule.facets.map((facet) => facet.key)).toEqual(['species', 'rank', 'affinity']);
    expect(systemModule.facets[0]!.valuesFromSummary({ facets: { species: ['construct'] } })).toEqual(['construct']);
  });
});
