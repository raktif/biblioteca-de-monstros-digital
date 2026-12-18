import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { registeredSystems, systemDescriptors } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';
import type { CoreMonsterDocument, ExternalImporter } from '../../src/core/systems/system-module';

describe('registro gerado de sistemas', () => {
  it('publica descritores síncronos em ordem determinística', () => {
    expect(systemDescriptors.map(({ code }) => code)).toEqual(['add2e', 'fabula_ultima', 'shadowlords3e']);
    expect(systemDescriptors.every(({ portable }) => portable.writeFormatVersion === 2 && portable.readFormatVersions.includes(portable.writeFormatVersion))).toBe(true);
  });

  it('resolve os componentes sob demanda e preserva o descritor do módulo', async () => {
    const registry = new SystemRegistry(registeredSystems);
    expect(registry.get('add2e')?.displayName).toBe('Advanced Dungeons & Dragons 2ª Edição');
    expect(registry.get('unknown')).toBeUndefined();
    expect(() => registry.require('unknown')).toThrow('SYSTEM_NOT_INSTALLED');
    const module = await registry.load('shadowlords3e');
    expect(module.descriptor.code).toBe('shadowlords3e');
    expect(module.descriptor.portable.writeFormatVersion).toBe(2);
    expect(module.descriptor).toBe(registeredSystems.find(({ descriptor }) => descriptor.code === 'shadowlords3e')?.descriptor);
    const isolatedRegistry = new SystemRegistry([{ descriptor: module.descriptor, load: async () => module }]);
    expect(await isolatedRegistry.load('shadowlords3e')).toBe(module);
    expect(isolatedRegistry.list()).toEqual([module.descriptor]);
    const fabulaUltima = await registry.load('fabula_ultima');
    expect(fabulaUltima.descriptor.code).toBe('fabula_ultima');
  });

  it('módulos concretos não consultam o registry global para obter o próprio descriptor', () => {
    for (const modulePath of ['systems/add2e/web/index.ts', 'systems/fabula_ultima/web/index.ts', 'systems/shadowlords3e/web/index.ts']) {
      const source = readFileSync(modulePath, 'utf8');
      expect(source).not.toContain('systemDescriptors');
      expect(source).not.toContain('src/generated/system-registry');
      expect(source).toContain('system-descriptor.generated');
    }
  });

  it('rejeita códigos duplicados', () => {
    const entry = registeredSystems[0];
    if (!entry) throw new Error('fixture do registry ausente');
    expect(() => new SystemRegistry([entry, entry])).toThrow('SYSTEM_CODE_DUPLICATE');
  });

  it('discovers system-owned external importers and dispatches opaque source bytes generically', async () => {
    const base = await new SystemRegistry(registeredSystems).load('shadowlords3e');
    const calls: unknown[] = [];
    const importer: ExternalImporter = {
      descriptor: { id: 'fixture.json', displayName: 'Fixture JSON', fileExtensions: ['.json'], mediaTypes: ['application/json'] },
      import: (source, context) => {
        calls.push({ source, context });
        return { monsters: [], warnings: [], infos: [] };
      },
    };
    const module = { ...base, externalImporters: [importer] };
    const registry = new SystemRegistry([{ descriptor: base.descriptor, load: async () => module }]);
    const discovery = await registry.findExternalImporters({ fileName: 'EXTERNAL.JSON', mediaType: 'application/octet-stream' });

    expect(discovery.failures).toEqual([]);
    expect(discovery.importers).toHaveLength(1);
    expect(discovery.importers[0]?.systemCode).toBe('shadowlords3e');
    expect(discovery.importers[0]?.descriptor).toBe(importer.descriptor);
    const result = await discovery.importers[0]!.import(
      { fileName: 'EXTERNAL.JSON', mediaType: 'application/octet-stream', bytes: new Uint8Array([1, 2]) },
      { monsterId: 'monster-id', libraryId: 'library-id', now: '2026-12-09T12:00:00.000Z', nextId: () => 'next-id' },
    );
    expect(result).toEqual({ monsters: [], warnings: [], infos: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      source: { fileName: 'EXTERNAL.JSON', mediaType: 'application/octet-stream', bytes: new Uint8Array([1, 2]) },
      context: { monsterId: 'monster-id', libraryId: 'library-id', now: '2026-12-09T12:00:00.000Z', systemCode: 'shadowlords3e' },
    });
  });

  it('matches media types across systems and rejects duplicate external importer ids', async () => {
    const registry0 = new SystemRegistry(registeredSystems);
    const [first, second] = await Promise.all([registry0.load('add2e'), registry0.load('shadowlords3e')]);
    const importer: ExternalImporter = {
      descriptor: { id: 'shared-format', displayName: 'Shared format', fileExtensions: [], mediaTypes: ['application/x-rpg'] },
      import: () => ({ monsters: [] }),
    };
    const secondImporter: ExternalImporter = { ...importer, descriptor: { ...importer.descriptor, id: 'another-format' } };
    const registry = new SystemRegistry([
      { descriptor: first.descriptor, load: async () => ({ ...first, externalImporters: [importer] }) },
      { descriptor: second.descriptor, load: async () => ({ ...second, externalImporters: [secondImporter] }) },
    ]);

    const discovery = await registry.findExternalImporters({ fileName: 'source.bin', mediaType: 'application/x-rpg; charset=binary' });
    expect(discovery.importers).toHaveLength(2);
    expect(discovery.failures).toEqual([]);
    const duplicateRegistry = new SystemRegistry([
      { descriptor: first.descriptor, load: async () => ({ ...first, externalImporters: [importer] }) },
      { descriptor: second.descriptor, load: async () => ({ ...second, externalImporters: [importer] }) },
    ]);
    const duplicateDiscovery = await duplicateRegistry.listExternalImporters();
    expect(duplicateDiscovery.importers).toEqual([]);
    expect(duplicateDiscovery.failures).toHaveLength(2);
    expect(duplicateDiscovery.failures.every(({ code }) => code === 'EXTERNAL_IMPORTER_ID_DUPLICATE')).toBe(true);
  });

  it('isolates a system load failure and still returns importers from healthy modules', async () => {
    const baseRegistry = new SystemRegistry(registeredSystems);
    const healthyModule = await baseRegistry.load('shadowlords3e');
    const brokenSystem = registeredSystems.find(({ descriptor }) => descriptor.code === 'add2e');
    if (!brokenSystem) throw new Error('missing failing-system fixture');
    const importer: ExternalImporter = {
      descriptor: { id: 'healthy-json', displayName: 'Healthy JSON', fileExtensions: ['.json'], mediaTypes: ['application/json'] },
      import: () => ({ monsters: [] }),
    };
    const registry = new SystemRegistry([
      { descriptor: brokenSystem.descriptor, load: async () => { throw new Error('MODULE_LOAD_FAILURE'); } },
      { descriptor: healthyModule.descriptor, load: async () => ({ ...healthyModule, externalImporters: [importer] }) },
    ]);

    const discovery = await registry.listExternalImporters();
    expect(discovery.importers.map(({ descriptor }) => descriptor.id)).toEqual(['healthy-json']);
    expect(discovery.failures).toEqual([{
      systemCode: 'add2e',
      code: 'EXTERNAL_IMPORTER_SYSTEM_LOAD_FAILED',
      message: 'MODULE_LOAD_FAILURE',
    }]);
    const matching = await registry.findExternalImporters({ fileName: 'source.json', mediaType: 'application/json' });
    expect(matching.importers.map(({ descriptor }) => descriptor.id)).toEqual(['healthy-json']);
    expect(matching.failures).toEqual(discovery.failures);
    await expect(registry.load('add2e')).rejects.toThrow('MODULE_LOAD_FAILURE');
  });

  it('validates importer results using the owning system module', async () => {
    const base = await new SystemRegistry(registeredSystems).load('shadowlords3e');
    const document = { systemCode: base.descriptor.code } as CoreMonsterDocument;
    const importer: ExternalImporter = {
      descriptor: { id: 'invalid-document', displayName: 'Invalid document', fileExtensions: ['.data'], mediaTypes: [] },
      import: () => ({ monsters: [document] }),
    };
    const module = {
      ...base,
      externalImporters: [importer],
      validateDocument: () => ({ valid: false, issues: [{ code: 'INVALID', path: '', message: 'Invalid.' }] }),
    };
    const registry = new SystemRegistry([{ descriptor: base.descriptor, load: async () => module }]);
    const { importers: registeredImporters } = await registry.listExternalImporters();
    const [registeredImporter] = registeredImporters;
    if (!registeredImporter) throw new Error('missing fixture importer');

    await expect(registeredImporter.import(
      { fileName: 'source.data', mediaType: 'application/octet-stream', bytes: new Uint8Array([1]) },
      { monsterId: 'monster-id', libraryId: 'library-id', now: '2026-12-09T12:00:00.000Z', nextId: () => 'next-id' },
    )).rejects.toThrow('EXTERNAL_IMPORT_DOCUMENT_INVALID');
  });

  it('does not allow an external importer to return documents owned by another system', async () => {
    const base = await new SystemRegistry(registeredSystems).load('shadowlords3e');
    const document = { systemCode: 'add2e' } as CoreMonsterDocument;
    const importer: ExternalImporter = {
      descriptor: { id: 'wrong-owner', displayName: 'Wrong owner', fileExtensions: ['.data'], mediaTypes: [] },
      import: () => ({ monsters: [document] }),
    };
    const module = { ...base, externalImporters: [importer] };
    const registry = new SystemRegistry([{ descriptor: base.descriptor, load: async () => module }]);
    const { importers: registeredImporters } = await registry.listExternalImporters();
    const [registeredImporter] = registeredImporters;
    if (!registeredImporter) throw new Error('missing fixture importer');

    await expect(registeredImporter.import(
      { fileName: 'source.data', mediaType: 'application/octet-stream', bytes: new Uint8Array([1]) },
      { monsterId: 'monster-id', libraryId: 'library-id', now: '2026-12-09T12:00:00.000Z', nextId: () => 'next-id' },
    )).rejects.toThrow('EXTERNAL_IMPORT_SYSTEM_MISMATCH');
  });

  it('keeps the host registry free of source-system format knowledge', () => {
    const source = readFileSync('src/core/systems/registry.ts', 'utf8');
    expect(source.toLowerCase()).not.toContain('fultimator');
  });
});
