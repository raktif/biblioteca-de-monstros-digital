import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dependencies = vi.hoisted(() => {
  const descriptor = {
    manifestVersion: 1,
    code: 'capability_fixture',
    displayName: 'Capability Fixture',
    moduleVersion: '1.0.0',
    monster: { schemaKey: 'capability_fixture.monster', currentSchemaVersion: 1, supportedSchemaVersions: [1] },
    portable: { readFormatVersions: [1, 2], writeFormatVersion: 1, contracts: {} },
  };
  const module = { descriptor };
  return {
    descriptor,
    module,
    listMonsters: vi.fn(),
    getMonster: vi.fn(),
    listLibraries: vi.fn(),
  };
});

vi.mock('../../src/generated/system-registry', () => ({
  registeredSystems: [{ descriptor: dependencies.descriptor, load: async () => dependencies.module }],
}));
vi.mock('../../src/infrastructure/monsters', () => ({
  listMonsters: dependencies.listMonsters,
  getMonster: dependencies.getMonster,
}));
vi.mock('../../src/infrastructure/libraries', () => ({ listLibraries: dependencies.listLibraries }));

import type { Library } from '../../src/infrastructure/libraries';
import { buildLibraryPackage, buildMonsterPackage, exportMonster } from '../../src/portable/package-export';

describe('library package export capabilities', () => {
  beforeEach(() => {
    dependencies.descriptor.portable.readFormatVersions = [1, 2];
    dependencies.descriptor.portable.writeFormatVersion = 1;
    dependencies.listMonsters.mockReset();
    dependencies.getMonster.mockReset();
    dependencies.listLibraries.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('rejects unsupported write format before reading monsters, preparing images, or reporting progress', async () => {
    const onProgress = vi.fn();
    const library = {
      id: 'library-1',
      systemCode: dependencies.descriptor.code,
      name: 'No content should be read',
      imageDataUrl: 'not-a-valid-image-data-url',
    } as Library;

    await expect(buildLibraryPackage(library, onProgress)).rejects.toThrow('writeFormatVersion=1');
    expect(dependencies.listMonsters).not.toHaveBeenCalled();
    expect(dependencies.getMonster).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('looks up a monster ID once to find its descriptor, then rejects before packaging progress', async () => {
    const onProgress = vi.fn();
    dependencies.getMonster.mockResolvedValue({
      document: {
        id: 'monster-1', libraryId: 'library-1', systemCode: dependencies.descriptor.code,
        schemaKey: dependencies.descriptor.monster.schemaKey, schemaVersion: 1,
        name: 'Capability monster', status: 'active', image: null,
      },
      imageDataUrl: null,
    });

    await expect(buildMonsterPackage('monster-1', onProgress)).rejects.toThrow('writeFormatVersion=1');
    expect(dependencies.getMonster).toHaveBeenCalledTimes(1);
    expect(dependencies.getMonster).toHaveBeenCalledWith('monster-1');
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('does not download an ID export after rejecting its write capability', async () => {
    const onProgress = vi.fn();
    const savePicker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: savePicker });
    dependencies.getMonster.mockResolvedValue({
      document: {
        id: 'monster-1', libraryId: 'library-1', systemCode: dependencies.descriptor.code,
        schemaKey: dependencies.descriptor.monster.schemaKey, schemaVersion: 1,
        name: 'Capability monster', status: 'active', image: null,
      },
      imageDataUrl: null,
    });

    await expect(exportMonster('monster-1', onProgress)).rejects.toThrow('writeFormatVersion=1');
    expect(dependencies.getMonster).toHaveBeenCalledTimes(1);
    expect(savePicker).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });
});
