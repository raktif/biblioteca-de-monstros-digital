// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalImportWizard } from '../../src/app/ExternalImportWizard';
import { registeredSystems } from '../../src/generated/system-registry';
import { SystemRegistry, type RegisteredSystem } from '../../src/core/systems/registry';
import type { RpgSystemModule } from '../../src/core/systems/system-module';
import original from '../../systems/fabula_ultima/fixtures/orc-hero-original.json';
import { fultimatorJsonV1Importer } from '../../systems/fabula_ultima/importers/fultimator-json-v1';
import cronos from '../../systems/fabula_ultima/fixtures/fultimator_six/cronos.json';
import desertGoblin from '../../systems/fabula_ultima/fixtures/fultimator_six/goblin-desert-shooter.json';
import iceGoblin from '../../systems/fabula_ultima/fixtures/fultimator_six/goblin-ice.json';
import golem from '../../systems/fabula_ultima/fixtures/fultimator_six/alchemical-golem.json';
import ira from '../../systems/fabula_ultima/fixtures/fultimator_six/ira.json';
import dreadSeraph from '../../systems/fabula_ultima/fixtures/fultimator_six/dread-seraph-of-dark.json';

const mocks = vi.hoisted(() => ({ createMonster: vi.fn(), listMonsters: vi.fn() }));
vi.mock('../../src/infrastructure/monsters', () => mocks);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => {
  mocks.createMonster.mockReset(); mocks.listMonsters.mockReset().mockResolvedValue([]);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })));
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const dataUrl = String(input);
    const [header, encoded] = dataUrl.split(',', 2);
    const mediaType = /^data:([^;]+)/.exec(header ?? '')?.[1] ?? '';
    const bytes = Uint8Array.from(atob(encoded ?? ''), (character) => character.charCodeAt(0));
    return { blob: async () => new Blob([bytes], { type: mediaType }) };
  }));
});

describe('generic external import wizard', () => {
  it.each([cronos, desertGoblin, iceGoblin, golem, ira, dreadSeraph])('previews supplied sample %s before save', async (source) => {
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), { target: { files: [new File([JSON.stringify(source)], `${source.name}.json`, { type: 'application/json' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText(source.name)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar e importar' })).toBeTruthy();
    expect(mocks.createMonster).not.toHaveBeenCalled();
  });

  it('previews importer warnings before saving into the selected system library', async () => {
    const onCompleted = vi.fn();
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="shadowlords3e" onCancel={vi.fn()} onCompleted={onCompleted} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File(['{"dataType":"npc"}'], 'orc-hero.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));

    expect(await screen.findByText('Selecione um arquivo JSON aceito por importador do sistema desta biblioteca.', {}, { timeout: 10_000 })).toBeTruthy();
    expect(mocks.createMonster).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation after a successful preview and persists with the owning registry', async () => {
    const onCompleted = vi.fn();
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={onCompleted} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File([JSON.stringify({
        dataType: 'npc', name: 'Orc Hero', lvl: 20, species: 'Humanoid', rank: 'elite', villain: 'minor',
        traits: 'Bold, Commanding, Ruthless', attributes: { dexterity: 8, insight: 6, might: 10, will: 8 },
      })], 'orc-hero.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText('Orc Hero')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar e importar' })).toBeTruthy();
    expect(mocks.createMonster).not.toHaveBeenCalled();
    mocks.createMonster.mockResolvedValue({ validationWarnings: [], validationInfos: [] });

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e importar' }));
    await waitFor(() => expect(mocks.createMonster).toHaveBeenCalledOnce());
    expect(mocks.createMonster.mock.calls[0]?.[0]).toBe('44444444-4444-4444-8444-444444444444');
    expect(mocks.createMonster.mock.calls[0]?.[1]).toMatchObject({ name: 'Orc Hero', systemCode: 'fabula_ultima' });
    expect(onCompleted).toHaveBeenCalledWith(expect.objectContaining({ importedMonsterCount: 1 }));
  });

  it('keeps the preview concise and hides conversion metadata that needs no user action', async () => {
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File([JSON.stringify(original)], 'orc-hero.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));

    expect(await screen.findByText('Orc Hero')).toBeTruthy();
    expect(screen.queryByText('Dados convertidos')).toBeNull();
    expect(screen.queryByText(/Campo externo preservado sem interpretação mecânica/)).toBeNull();
    expect(screen.queryByText(/Metadado de publicação externa não importado/)).toBeNull();
    expect(screen.getByText(/Custo de ação preservado/)).toBeTruthy();
    expect(mocks.createMonster).not.toHaveBeenCalled();
  });

  it('drops an embedded image that fails full decoding and still imports the monster', async () => {
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('corrupt image'));
    const source = { ...original, imgurl: 'data:image/jpeg;base64,/9j/2Q==' };
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File([JSON.stringify(source)], 'corrupt-image.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText(/A imagem não pôde ser decodificada e será importada sem imagem/)).toBeTruthy();
    mocks.createMonster.mockResolvedValue({ validationWarnings: [], validationInfos: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e importar' }));
    await waitFor(() => expect(mocks.createMonster).toHaveBeenCalledOnce());
    expect(mocks.createMonster.mock.calls[0]?.[2]).toBeNull();
  });

  it('discards a deferred preview if the selected file changes before conversion resolves', async () => {
    const entry = registeredSystems.find((item) => item.descriptor.code === 'fabula_ultima')!;
    const baseModule = await entry.load();
    let releaseFirst!: () => void;
    const firstDeferred = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let importCount = 0;
    const deferredImporter = {
      ...fultimatorJsonV1Importer,
      import: async (...args: Parameters<typeof fultimatorJsonV1Importer.import>) => {
        importCount += 1;
        if (importCount === 1) await firstDeferred;
        return fultimatorJsonV1Importer.import(...args);
      },
    };
    const registry = new SystemRegistry([{
      descriptor: entry.descriptor,
      load: async () => ({ ...baseModule, externalImporters: [deferredImporter] }) as RpgSystemModule,
    } as RegisteredSystem]);
    render(<ExternalImportWizard registry={registry} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    const input = screen.getByLabelText('Selecionar arquivo JSON') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(original)], 'orc-a.json', { type: 'application/json' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    await waitFor(() => expect(importCount).toBe(1));
    expect(input.disabled).toBe(true);

    const secondFile = new File([JSON.stringify({ ...original, name: 'Goblin B' })], 'goblin-b.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [secondFile] } });
    expect(input.disabled).toBe(false);
    await act(async () => {
      releaseFirst();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText('Orc Hero')).toBeNull();
    expect(mocks.listMonsters).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText('Goblin B')).toBeTruthy();
    expect(screen.queryByText('Orc Hero')).toBeNull();
  });

  it('does not retry already saved documents after a partial multi-document import', async () => {
    const entry = registeredSystems.find((item) => item.descriptor.code === 'fabula_ultima')!;
    const baseModule = await entry.load();
    const multiImporter = {
      ...fultimatorJsonV1Importer,
      import: async (...args: Parameters<typeof fultimatorJsonV1Importer.import>) => {
        const result = await fultimatorJsonV1Importer.import(...args);
        const first = result.monsters[0]!;
        return { ...result, monsters: [first, { ...first, id: '66666666-6666-4666-8666-666666666666', name: 'Orc Hero second' }] };
      },
    };
    const registry = new SystemRegistry([{
      descriptor: entry.descriptor,
      load: async () => ({ ...baseModule, externalImporters: [multiImporter] }) as RpgSystemModule,
    } as RegisteredSystem]);
    const onCompleted = vi.fn();
    render(<ExternalImportWizard registry={registry} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={onCompleted} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File([JSON.stringify(original)], 'orc-hero.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText('Orc Hero second')).toBeTruthy();
    mocks.createMonster
      .mockResolvedValueOnce({ validationWarnings: [], validationInfos: [] })
      .mockRejectedValueOnce(new Error('SQLITE_WRITE_FAILED'));

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e importar' }));
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(expect.objectContaining({
      importedMonsterCount: 1,
      warnings: expect.arrayContaining([expect.stringMatching(/parcial: 1 de 2/)]),
    })));
    expect(mocks.createMonster).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Confirmar e importar' })).toBeNull();
  });

  it('shows a friendly field-level import validation message', async () => {
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), {
      target: { files: [new File(['{"dataType":"npc"}'], 'incomplete.json', { type: 'application/json' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));
    expect(await screen.findByText(/campo nome contém um valor inválido/i)).toBeTruthy();
    expect(mocks.createMonster).not.toHaveBeenCalled();
  });

  it('checks importer file limits before allocating the file buffer', async () => {
    const file = new File(['{}'], 'large.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: 5 * 1024 * 1024 + 1 });
    const readFile = vi.spyOn(file, 'arrayBuffer');
    render(<ExternalImportWizard registry={new SystemRegistry(registeredSystems)} targetLibraryId="44444444-4444-4444-8444-444444444444" targetSystemCode="fabula_ultima" onCancel={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Selecionar arquivo JSON'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Validar arquivo' }));

    expect(await screen.findByText(/excede o limite de tamanho permitido/i)).toBeTruthy();
    expect(readFile).not.toHaveBeenCalled();
  });
});
