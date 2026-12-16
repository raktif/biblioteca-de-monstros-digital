import { webcrypto } from 'node:crypto';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLibrary, deleteLibraryPermanently, listLibraries, moveLibraryToTrash } from '../../src/infrastructure/libraries';
import { createMonster, getMonster, listMonsters } from '../../src/infrastructure/monsters';
import { buildMonsterPackageFromRecord } from '../../src/portable/package-export';
import { fultimatorJsonV1Importer, importFultimatorJsonV1 } from '../../systems/fabula_ultima/importers/fultimator-json-v1';
import { calculateFabulaUltima } from '../../systems/fabula_ultima/web/calculations';
import cronos from '../../systems/fabula_ultima/fixtures/fultimator_six/cronos.json';
import desertGoblin from '../../systems/fabula_ultima/fixtures/fultimator_six/goblin-desert-shooter.json';
import iceGoblin from '../../systems/fabula_ultima/fixtures/fultimator_six/goblin-ice.json';
import golem from '../../systems/fabula_ultima/fixtures/fultimator_six/alchemical-golem.json';
import ira from '../../systems/fabula_ultima/fixtures/fultimator_six/ira.json';
import dreadSeraph from '../../systems/fabula_ultima/fixtures/fultimator_six/dread-seraph-of-dark.json';
import { systemModule } from '../../systems/fabula_ultima/web';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }));
const samples = [cronos, desertGoblin, iceGoblin, golem, ira, dreadSeraph];
const imageBitmap = vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() }));
const context = { monsterId: '33333333-3333-4333-8333-333333333333', libraryId: '44444444-4444-4444-8444-444444444444', now: '2026-12-09T12:00:00.000Z', nextId: () => '55555555-5555-4555-8555-555555555555' };
beforeAll(() => { vi.stubGlobal('crypto', webcrypto); vi.stubGlobal('createImageBitmap', imageBitmap); });
afterAll(() => vi.unstubAllGlobals());

describe('six supplied Fultimator samples acceptance', () => {
  it('imports, validates, calculates, persists, exports, and reimports every sample', async () => {
    const sourceLibrary = await createLibrary({ name: `FU six source ${crypto.randomUUID()}`, systemCode: 'fabula_ultima' as never });
    const targetLibrary = await createLibrary({ name: `FU six target ${crypto.randomUUID()}`, systemCode: 'fabula_ultima' as never });
    const libraryIds = [sourceLibrary.id, targetLibrary.id];
    try {
      for (const source of samples) {
        const report = importFultimatorJsonV1({ fileName: `${source.name}.json`, mediaType: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(source)) }, { ...context, libraryId: sourceLibrary.id, systemCode: 'fabula_ultima' });
        expect(report.monsters).toHaveLength(1);
        const document = report.monsters[0]!;
        expect(systemModule.validateDocument(document).valid).toBe(true);
        const sourceRank = (source as { rank?: string }).rank;
        expect(document.rank.kind).toBe(sourceRank?.startsWith('champion') ? 'champion' : sourceRank === 'elite' ? 'elite' : 'soldier');
        const expectations: Record<string, { species: string; rank: string; level: number; spells: number; stats: Record<string, number>; warning: string }> = {
          Cronos: { species: 'demon', rank: 'champion', level: 50, spells: 3, stats: { hp: 450, mp: 220, initiative: 13, defense: 8, magicDefense: 12 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
          'Goblin do Deserto (Atirador)': { species: 'humanoid', rank: 'soldier', level: 10, spells: 0, stats: { hp: 60, mp: 40, initiative: 9, defense: 13, magicDefense: 11 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
          'Goblin do Gelo': { species: 'humanoid', rank: 'soldier', level: 10, spells: 2, stats: { hp: 60, mp: 50, initiative: 8, defense: 10, magicDefense: 8 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
          'Golem alquímico': { species: 'construct', rank: 'champion', level: 15, spells: 0, stats: { hp: 180, mp: 90, initiative: 9, defense: 11, magicDefense: 9 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
          Ira: { species: 'demon', rank: 'champion', level: 40, spells: 2, stats: { hp: 360, mp: 160, initiative: 11, defense: 8, magicDefense: 8 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
          'DREAD SERAPH of Dark': { species: 'demon', rank: 'elite', level: 30, spells: 1, stats: { hp: 220, mp: 70, initiative: 10, defense: 12, magicDefense: 10 }, warning: 'FULTIMATOR_TARGET_DEFENSE_DERIVED' },
        };
        const expected = Object.values(expectations)[samples.indexOf(source)]!;
        expect(document).toMatchObject({ species: expected.species, rank: { kind: expected.rank }, level: expected.level });
        expect(document.spells).toHaveLength(expected.spells);
        const expectedAttackTargets: string[][] = [
          ['defense', 'defense'], // Cronos
          ['defense', 'defense'], // desert goblin: basic attack + weapon attack
          ['defense', 'defense'], // ice goblin: basic attack + weapon attack
          ['defense', 'defense'], // alchemical golem
          ['magicDefense'], // Ira explicitly says Magic Defense
          ['defense', 'defense'], // Dread Seraph
        ];
        expect(document.attacks.map(({ targetDefense }) => targetDefense)).toEqual(expectedAttackTargets[samples.indexOf(source)]);
        if (source.name === 'Goblin do Deserto (Atirador)') {
          expect(document.bonuses?.defense).toBe('3/3');
          expect(document.attacks[0]).toMatchObject({ damageExtra: true });
          expect(document.attacks[1]).toMatchObject({ damageExtra: true, damageFormula: 'RA + 13', weaponItemCode: 'weapon.shortbow.v1' });
          expect(document.equipment).toContainEqual(expect.objectContaining({ itemCode: 'weapon.shortbow.v1', name: 'Arco Curto' }));
          expect(document.attacks[1]?.text).not.toContain('Dano adicional: 5');
        }
        if (source.name === 'Goblin do Gelo') {
          expect(document.equipment).toContainEqual(expect.objectContaining({ kind: 'shield', itemCode: 'shield.bronze.v1', name: 'Escudo de Bronze', notes: null }));
          expect(report.warnings?.some(({ code, path }) => code === 'FULTIMATOR_EQUIPMENT_CATALOG_UNKNOWN' && path === '/shield')).toBe(false);
        }
        const calculation = calculateFabulaUltima(document);
        expect(calculation.stats).toMatchObject(expected.stats);
        expect(report.warnings?.map(({ code }) => code)).toContain(expected.warning);
        expect(report.warnings?.map(({ code }) => code)).not.toContain('FULTIMATOR_TRAIT_COUNT_REVIEW');
        expect(report.warnings?.map(({ code }) => code)).not.toContain('FULTIMATOR_WEAPON_DAMAGE_UNRESOLVED');
        const imageDataUrl = report.imageDataUrls?.[0] ?? null;
        if (imageDataUrl) expect(imageDataUrl).toMatch(/^data:image\/jpeg;base64,/);
        const saved = await createMonster(sourceLibrary.id, document, imageDataUrl);
        expect((await getMonster(saved.document.id)).imageDataUrl).toBe(imageDataUrl);
        // Native Tauri storage converts the original JPEGs to WebP. In this browser-only
        // test, retain JPEG persistence assertions above and use a WebP payload to exercise ZIP packaging.
        const packageRecord = imageDataUrl
          ? { ...saved, imageDataUrl: 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==' }
          : saved;
        const packageBytes = await buildMonsterPackageFromRecord(packageRecord, undefined as never);
        const entries = unzipSync(packageBytes);
        expect(entries['monster.json']).toBeTruthy();
        const exported = JSON.parse(new TextDecoder().decode(entries['monster.json'])) as Record<string, unknown>;
        expect(systemModule.portable.validatePortable(exported, 2).valid).toBe(true);
        const restored = systemModule.portable.importMonster(exported, { monsterId: context.monsterId, libraryId: targetLibrary.id, now: context.now, nextId: context.nextId });
        expect(systemModule.validateDocument(restored).valid).toBe(true);
        const stored = { ...packageRecord.document } as Record<string, unknown>;
        const reimported = { ...restored } as Record<string, unknown>;
        for (const key of ['id', 'libraryId', 'contentHash', 'createdAt', 'updatedAt', 'rowVersion']) { delete stored[key]; delete reimported[key]; }
        expect(reimported).toEqual(stored);
        const envelope = exported as { monster?: { image?: { path?: string } | null } };
        if (imageDataUrl) {
          const imagePath = envelope.monster?.image?.path;
          expect(imagePath && entries[imagePath]).toBeTruthy();
          expect(new TextDecoder().decode(entries[imagePath!]?.slice(8, 12))).toBe('WEBP');
        }
        expect(JSON.stringify(exported)).not.toMatch(/createdBy|publishedAt|searchString|imgurl|base64,/);
      }
      expect(await listMonsters(sourceLibrary.id, 'active')).toHaveLength(samples.length);
    } finally {
      for (const libraryId of libraryIds) {
        const library = (await listLibraries()).find((item) => item.id === libraryId);
        if (library) { await moveLibraryToTrash(library); await deleteLibraryPermanently(library.id, library.name); }
      }
    }
  });

  it('maps Fultimator hp and mp extras to calculated powers without false validation warnings', async () => {
    const source = { ...iceGoblin, extra: { ...iceGoblin.extra, extrainit: '0', hp: '10', mp: '10' } };
    const report = await fultimatorJsonV1Importer.import({
      fileName: 'goblin_do_gelo.json', mediaType: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(source)),
    }, { ...context, systemCode: 'fabula_ultima' });
    const document = report.monsters[0]!;
    expect(document.schemaVersion).toBe(2);
    expect(document.powers).toEqual([
      { name: 'Mais Pontos de Vida', text: '+10 PV máximos.', budgetCost: 1 },
      { name: 'Conjurador (+10 PM)', text: '+10 PM máximos e um feitiço aprendido.', budgetCost: 1 },
    ]);
    expect(report.warnings?.map(({ path, code }) => `${code}:${path}`)).not.toEqual(expect.arrayContaining([
      'FULTIMATOR_TRAIT_COUNT_REVIEW:/traits',
      'FULTIMATOR_WEAPON_DAMAGE_UNRESOLVED:/weaponattacks/0/weapon/damage',
      'FULTIMATOR_EXTRA_UNRESOLVED:/extra/extrainit',
      'FULTIMATOR_EXTRA_UNRESOLVED:/extra/hp',
      'FULTIMATOR_EXTRA_UNRESOLVED:/extra/mp',
    ]));
    const stats = calculateFabulaUltima({
      ...document,
      authoredPowerCount: document.legacyTraits.length + document.traits.length + document.powers.reduce((sum, power) => sum + power.budgetCost, 0),
      hpPowerIncrements: document.powers.filter(({ name }) => name === 'Mais Pontos de Vida').reduce((sum, power) => sum + power.budgetCost, 0),
      mpPowerIncrements: document.powers.filter(({ name }) => name === 'Conjurador (+10 PM)').reduce((sum, power) => sum + power.budgetCost, 0),
    }).stats;
    expect(stats).toMatchObject({ hp: 70, mp: 60, initiative: 8 });
  });
});
