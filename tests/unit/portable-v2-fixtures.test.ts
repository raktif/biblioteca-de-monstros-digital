import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { unzipSync } from 'fflate';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { importPortableMonster, inspectPortableFile } from '../../src/portable/package-import';
import { buildMonsterPackageFromRecord } from '../../src/portable/package-export';
import { SystemRegistry, type RegisteredSystem } from '../../src/core/systems/registry';
import type { RpgSystemModule, SystemDescriptor } from '../../src/core/systems/system-module';
import { registeredSystems } from '../../src/generated/system-registry';
import fixtureSchema from '../../fixtures/fixture_system/contracts/portable/v2/monster-data-v1.schema.json';

const expectedResults = JSON.parse(await readFile(fileURLToPath(new URL('../../fixtures/expected-results.json', import.meta.url)), 'utf8')) as Record<string, string>;
const fixtureValidator = new Ajv2020({ strict: false }).compile(fixtureSchema);
const descriptor: SystemDescriptor = {
  manifestVersion: 1,
  code: 'fixture_system',
  displayName: 'Fixture System',
  moduleVersion: '1.0.0',
  monster: { schemaKey: 'fixture_system.monster', currentSchemaVersion: 1, supportedSchemaVersions: [1] },
  portable: { readFormatVersions: [2], writeFormatVersion: 2, contracts: { 2: { 1: 'fixtures/fixture_system/contracts/portable/v2/monster-data-v1.schema.json' } } },
};
const fixtureModule = {
  descriptor,
  validateDocument(value: unknown) {
    const document = value as { rating?: unknown; notes?: unknown; tags?: unknown };
    const valid = fixtureValidator({ rating: document.rating, notes: document.notes, tags: document.tags });
    return { valid, issues: valid ? [] : [{ code: 'INVALID', path: '/data', message: 'Invalid fixture document.' }] };
  },
  migrateDocument(value: unknown) { return value; },
  portable: {
    validatePortable(value: unknown) {
      const envelope = value as { monster?: { data?: unknown } };
      const valid = fixtureValidator(envelope?.monster?.data);
      return { valid, issues: valid ? [] : [{ code: 'INVALID', path: '/monster/data', message: 'Invalid fixture data.' }] };
    },
    exportMonster(document: { name: string; status: string; rating: number; notes: string; tags: string[] }) {
      return { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: descriptor.code, schemaKey: descriptor.monster.schemaKey, schemaVersion: 1, monster: { name: document.name, status: document.status, image: null, data: { rating: document.rating, notes: document.notes, tags: document.tags } } };
    },
    importMonster(envelope: { monster: { name: string; status: 'active' | 'archived'; data: { rating: number; notes: string; tags: string[] } } }, context: { monsterId: string; libraryId: string; now: string }) {
      return { id: context.monsterId, libraryId: context.libraryId, systemCode: descriptor.code, schemaKey: descriptor.monster.schemaKey, schemaVersion: 1, name: envelope.monster.name, status: envelope.monster.status, image: null, contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, ...structuredClone(envelope.monster.data) };
    },
  },
} as unknown as RpgSystemModule;
const testRegistry = new SystemRegistry([
  ...registeredSystems,
  { descriptor, load: async () => fixtureModule } as RegisteredSystem,
]);

async function fixtureFile(relativePath: string): Promise<File> {
  const bytes = await readFile(fileURLToPath(new URL(`../../fixtures/portable-v2/${relativePath}`, import.meta.url)));
  return new File([bytes.buffer as ArrayBuffer], relativePath.split('/').at(-1) ?? 'package.zip', { type: 'application/zip' });
}

beforeAll(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));
});
afterAll(() => vi.unstubAllGlobals());

describe('fixtures normativas Portable BMD v2', () => {
  for (const [relativePath, expected] of Object.entries(expectedResults)) {
    it(`${relativePath} -> ${expected}`, async () => {
      const registry = relativePath.includes('fixture-system') ? testRegistry : undefined;
      const file = await fixtureFile(relativePath);
      if (expected === 'ACCEPT' || expected.startsWith('ACCEPT only')) {
        await expect(inspectPortableFile(file, undefined, registry)).resolves.toHaveProperty('inspection');
        return;
      }
      await expect(inspectPortableFile(file, undefined, registry)).rejects.toThrow(new RegExp(expected));
    });
  }

  it('mantém fixture_system fora do registry de produção', () => {
    expect(registeredSystems.some((system) => system.descriptor.code === 'fixture_system')).toBe(false);
  });

  it('os arquivos válidos têm envelope legível sem ramo do sistema no núcleo', async () => {
    for (const name of ['valid/add2e-monster-with-image-v2.zip', 'valid/shadowlords3e-monster-v2.zip']) {
      const bytes = await readFile(fileURLToPath(new URL(`../../fixtures/portable-v2/${name}`, import.meta.url)));
      const files = unzipSync(bytes);
      const envelope = JSON.parse(new TextDecoder().decode(files['monster.json'])) as { formatVersion: number; monster: { data: unknown } };
      expect(envelope.formatVersion).toBe(2);
      expect(envelope.monster.data).toBeTypeOf('object');
    }
  });

  it('round-trips a structurally different fixture module through common package pipelines', async () => {
    const source = { id: 'source-id', libraryId: 'source-library', systemCode: 'fixture_system', schemaKey: descriptor.monster.schemaKey, schemaVersion: 1, name: 'Criatura de Round Trip', status: 'active', image: null, contentHash: '0'.repeat(64), createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z', rating: 7, notes: 'different shape', tags: ['alpha', 'beta'] };
    const bytes = await buildMonsterPackageFromRecord({ document: source, imageDataUrl: null } as never, testRegistry);
    const file = new File([new Uint8Array(bytes).buffer as ArrayBuffer], 'fixture-round-trip.zip', { type: 'application/zip' });
    await expect(inspectPortableFile(file, undefined, testRegistry)).resolves.toHaveProperty('inspection.systemCode', 'fixture_system');
    const envelope = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['monster.json']));
    const restored = importPortableMonster(envelope, fixtureModule, { monsterId: 'restored-id', libraryId: 'restored-library', now: source.createdAt, nextId: () => 'next-id' }) as typeof source;
    expect({ name: restored.name, status: restored.status, rating: restored.rating, notes: restored.notes, tags: restored.tags }).toEqual({ name: source.name, status: source.status, rating: source.rating, notes: source.notes, tags: source.tags });
  });
});
