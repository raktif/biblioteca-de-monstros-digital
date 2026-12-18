import { describe, expect, it } from 'vitest';
import domainSchema from '../contracts/domain/monster-v1.schema.json';
import portableSchema from '../contracts/portable/v2/monster-data-v1.schema.json';
import domainSchemaV2 from '../contracts/domain/monster-v2.schema.json';
import portableSchemaV2 from '../contracts/portable/v2/monster-data-v2.schema.json';
import invalidChampion from '../fixtures/invalid-champion.json';
import invalidLevel from '../fixtures/invalid-level.json';
import fixture from '../fixtures/valid-monster.json';
import equipmentCatalog from '../catalogs/v1/equipment.json';
import { systemModule } from '../web';
import { validateMonsterV1, validatePortableFormat2DataV1 } from '../web/generated/validators';
import { validateMonsterV2, validatePortableFormat2DataV2 } from '../web/generated/validators';
import currentFixture from '../fixtures/valid-monster-v2.json';
import { migrateFabulaUltimaDocument } from '../web/migration';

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

  it('migrates v1 without reclassifying or losing ambiguous trait and attack text', () => {
    const migrated = migrateFabulaUltimaDocument(fixture, 1);
    expect(validateMonsterV2(migrated)).toBe(true);
    expect(migrated.traits).toEqual([]);
    expect(migrated.legacyTraits).toEqual(fixture.traits);
    expect(migrated.powers).toEqual([]);
    expect(migrated.attacks[0]?.text).toBe(fixture.attacks[0]?.text);
    expect(migrated.attacks[0]?.damageFormula).toBeNull();
    expect(migrated.spells).toEqual([]);
  });

  it('imports a historical portable v1 package through the conservative v1 to v2 migration', () => {
    const { id: _id, libraryId: _libraryId, systemCode: _systemCode, schemaKey: _schemaKey, schemaVersion: _schemaVersion,
      contentHash: _hash, createdAt: _created, updatedAt: _updated, rowVersion: _rowVersion, name, status, image, ...data } = structuredClone(fixture);
    const legacyPackage = { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: 'fabula_ultima',
      schemaKey: 'fabula_ultima.monster', schemaVersion: 1, monster: { name, status, image: null, data } };
    expect(systemModule.portable.validatePortable(legacyPackage, 2).valid).toBe(true);
    const imported = systemModule.portable.importMonster(legacyPackage, {
      monsterId: '33333333-3333-4333-8333-333333333333', libraryId: '44444444-4444-4444-8444-444444444444',
      now: '2026-12-02T10:00:00.000Z', nextId: () => '55555555-5555-4555-8555-555555555555',
    });
    expect(imported.schemaVersion).toBe(2);
    expect(imported.legacyTraits).toEqual(fixture.traits);
    expect(imported.attacks[0]?.text).toBe(fixture.attacks[0]?.text);
  });

  it('validates v2 portable data and round-trips structured powers', () => {
    const source = structuredClone(currentFixture) as any;
    source.powers = [{ name: 'Escudo arcano', text: 'Reduz o dano recebido.', budgetCost: 2 }];
    const exported = systemModule.portable.exportMonster(source, 'images/fu-test.webp') as any;
    expect(systemModule.portable.validatePortable(exported, 2).valid).toBe(true);
    expect(validatePortableFormat2DataV2(exported.monster.data)).toBe(true);
    const imported = systemModule.portable.importMonster(exported, {
      monsterId: '33333333-3333-4333-8333-333333333333', libraryId: '44444444-4444-4444-8444-444444444444',
      now: '2026-12-02T10:00:00.000Z', nextId: () => '55555555-5555-4555-8555-555555555555',
    });
    expect(imported.powers).toEqual(source.powers);
    expect(systemModule.portable.exportMonster(imported, 'images/fu-test.webp')).toMatchObject({ monster: { data: { powers: source.powers } } });
  });

  it('keeps portable v2 data aligned with the domain data definition', () => {
    expect(portableSchema.title).toBe('Fábula Última portable data v1 for BMD v2');
    const core = new Set(['id', 'libraryId', 'systemCode', 'schemaKey', 'schemaVersion', 'name', 'status', 'image', 'contentHash', 'createdAt', 'updatedAt', 'rowVersion']);
    const domainProperties = Object.fromEntries(Object.entries(domainSchema.properties).filter(([key]) => !core.has(key)));
    expect(portableSchema.properties).toEqual(domainProperties);
    expect(portableSchema.required).toEqual(domainSchema.required.filter((key) => !core.has(key)));
    expect(portableSchema.$defs).toEqual(domainSchema.$defs);
  });

  it('keeps schema v2 portable properties and mechanical definitions aligned with the domain contract', () => {
    const core = new Set(['id', 'libraryId', 'systemCode', 'schemaKey', 'schemaVersion', 'name', 'status', 'image', 'contentHash', 'createdAt', 'updatedAt', 'rowVersion']);
    const domainProperties = Object.fromEntries(Object.entries(domainSchemaV2.properties).filter(([key]) => !core.has(key)));
    expect(portableSchemaV2.properties).toEqual(domainProperties);
    expect([...portableSchemaV2.required].sort()).toEqual(domainSchemaV2.required.filter((key) => !core.has(key)).sort());
    expect(portableSchemaV2.$defs).toEqual(domainSchemaV2.$defs);
  });

  it('keeps catalog entries versioned and limits mechanics to values supplied by the directive', () => {
    expect(equipmentCatalog.catalogVersion).toBe(1);
    expect(equipmentCatalog.items).toHaveLength(32);
    expect(equipmentCatalog.items.find(({ code }) => code === 'armor.brigandine.v1')).toMatchObject({
      code: 'armor.brigandine.v1', kind: 'armor', name: 'Brigantina', initiativeModifier: -2,
      defense: { kind: 'fixed', value: 10 }, magicDefense: { kind: 'attribute', attribute: 'insight' },
    });
    expect(equipmentCatalog.items.find(({ code }) => code === 'basic.waraxe')).toMatchObject({ code: 'basic.waraxe', kind: 'weapon', name: 'Machado de guerra' });
    expect(equipmentCatalog.items.find(({ code }) => code === 'basic.waraxe')).not.toHaveProperty('damage');
  });

  it('exports and imports portable v2 without losing system data or free text', () => {
    const migratedFixture = migrateFabulaUltimaDocument(fixture, 1);
    const exported = systemModule.portable.exportMonster(migratedFixture, 'images/fu-test.webp') as any;
    expect(systemModule.portable.validatePortable(exported, 2).valid).toBe(true);
    expect(validatePortableFormat2DataV2(exported.monster.data)).toBe(true);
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
