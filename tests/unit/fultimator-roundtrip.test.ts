import { webcrypto } from 'node:crypto';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLibrary, deleteLibraryPermanently, listLibraries, moveLibraryToTrash } from '../../src/infrastructure/libraries';
import { createMonster, getMonster, listMonsters } from '../../src/infrastructure/monsters';
import { executePortableImport, inspectPortableFile } from '../../src/portable/package-import';
import { buildMonsterPackageFromRecord } from '../../src/portable/package-export';
import { registeredSystems } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';
import { importFultimatorJsonV1 } from '../../systems/fabula_ultima/importers/fultimator-json-v1';
import original from '../../systems/fabula_ultima/fixtures/orc-hero-original.json';

const nativeState = vi.hoisted(() => ({ enabled: false, invoke: vi.fn(async () => ({ document: null, imageDataUrl: null })) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: nativeState.invoke, isTauri: () => nativeState.enabled }));
const registry = new SystemRegistry(registeredSystems);
const context = {
  monsterId: '33333333-3333-4333-8333-333333333333',
  libraryId: '44444444-4444-4444-8444-444444444444',
  now: '2026-12-09T12:00:00.000Z',
  nextId: () => '55555555-5555-4555-8555-555555555555',
};
const semantic = (document: Record<string, unknown>) => {
  const { id: _id, libraryId: _libraryId, contentHash: _contentHash, createdAt: _createdAt, updatedAt: _updatedAt, rowVersion: _rowVersion, ...result } = document;
  return result;
};

beforeAll(() => vi.stubGlobal('crypto', webcrypto));
afterAll(() => vi.unstubAllGlobals());

describe('Fultimator JSON to BMD portable v2 semantic round-trip', () => {
  it('routes the validated real import to the native monster_create command', async () => {
    const report = importFultimatorJsonV1({
      fileName: 'orc-hero.json', mediaType: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(original)),
    }, { ...context, systemCode: 'fabula_ultima' });
    const document = report.monsters[0]!;
    nativeState.enabled = true;
    nativeState.invoke.mockClear();
    nativeState.invoke.mockImplementation(async () => ({ document, imageDataUrl: null }) as never);
    try {
      await createMonster(context.libraryId, document, null, registry);
      expect(nativeState.invoke).toHaveBeenCalledWith('monster_create', {
        libraryId: context.libraryId, document, imageDataUrl: null,
      });
    } finally { nativeState.enabled = false; }
  });

  it('imports, persists, exports and reimports the complete user-provided Orc Hero without losing mapped fields', async () => {
    const sourceLibrary = await createLibrary({ name: `FU source ${crypto.randomUUID()}`, systemCode: 'fabula_ultima' as never });
    const targetLibrary = await createLibrary({ name: `FU target ${crypto.randomUUID()}`, systemCode: 'fabula_ultima' as never });
    const createdLibraryIds = [sourceLibrary.id, targetLibrary.id];
    try {
      const report = importFultimatorJsonV1({
        fileName: 'orc-hero.json', mediaType: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(original)),
      }, { ...context, libraryId: sourceLibrary.id, systemCode: 'fabula_ultima' });
      expect(report.monsters[0]?.attacks).toMatchObject([{ name: 'Waraxe', weaponItemCode: 'basic.waraxe', range: 'melee', targetDefense: 'defense', damageType: 'physical' }]);
      expect(report.monsters[0]?.attacks[0]?.damageFormula).toBe('RA + 14');
      expect(report.monsters[0]?.bonuses?.defense).toBe('2/1');
      expect(report.monsters[0]?.actions).toEqual([
        { name: 'Engage', text: 'Designates one person to be tangled with in a melee. If the target attacks anybody else, they receive a -2 penalty to their attacks.' },
        { name: 'Get up!', text: 'Temporarily revives an orc with 5 hp' },
      ]);
      expect(report.monsters[0]?.sourceMetadata?.unmapped).toEqual(expect.arrayContaining([
        { path: '/actions/0/spCost', rawJson: '"1"' },
        { path: '/extra/init', rawJson: 'true' },
        { path: '/extra/precision', rawJson: 'true' },
      ]));
      const unmapped = report.monsters[0]?.sourceMetadata?.unmapped ?? [];
      for (const path of ['/extra/def', '/extra/mDef', '/extra/hp', '/weaponattacks/0/weapon/damage']) {
        expect(unmapped).not.toContainEqual(expect.objectContaining({ path }));
      }
      expect(report.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_SP_COST_UNRESOLVED', path: '/actions/0/spCost' }));
      const saved = await createMonster(sourceLibrary.id, report.monsters[0]!, null, registry);
      const bytes = await buildMonsterPackageFromRecord(saved, registry);
      const zipEntries = unzipSync(bytes);
      const exportedEnvelope = JSON.parse(new TextDecoder().decode(zipEntries['monster.json'])) as { monster: { data: Record<string, unknown> } };
      const portableJson = JSON.stringify(exportedEnvelope);
      for (const externalValue of ['8R9QeJwrGwVgJDRZeYw3', 'm75NPXeazlbcdTlGCPm4QwDBC0X2', 'KG', 'publishedAt', 'published', 'searchString', 'imgurl']) {
        expect(portableJson).not.toContain(externalValue);
      }
      expect(exportedEnvelope.monster.data.attacks).toMatchObject([{ name: 'Waraxe', weaponItemCode: 'basic.waraxe', range: 'melee', targetDefense: 'defense', damageType: 'physical' }]);
      const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'orc-hero-bmd-v2.zip', { type: 'application/zip' });
      const inspected = await inspectPortableFile(file, targetLibrary.id, registry);
      expect(inspected.inspection.systemCode).toBe('fabula_ultima');
      await executePortableImport({ planId: inspected.planId, targetLibraryId: targetLibrary.id }, 'monster');
      const summaries = await listMonsters(targetLibrary.id, 'active');
      expect(summaries).toHaveLength(1);
      const restored = await getMonster(summaries[0]!.id);
      expect(semantic(restored.document as unknown as Record<string, unknown>)).toEqual(semantic(saved.document as unknown as Record<string, unknown>));
    } finally {
      for (const libraryId of createdLibraryIds) {
        const library = (await listLibraries()).find((item) => item.id === libraryId);
        if (library) { await moveLibraryToTrash(library); await deleteLibraryPermanently(library.id, library.name); }
      }
    }
  });
});
