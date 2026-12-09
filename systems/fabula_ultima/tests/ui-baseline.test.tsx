// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import { FabulaUltimaEditor, FabulaUltimaViewer } from '../web/PortableNotice';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';

const monster = structuredClone(fixture) as FabulaUltimaMonsterDomainV1;
const viewerProps = (document = monster, imageDataUrl: string | null = null) => ({
  record: { document, imageDataUrl },
  titleAccessory: null,
  onClose: vi.fn(),
  onEdit: vi.fn(),
  onArchive: vi.fn(),
  onTrash: vi.fn(),
  onExport: vi.fn(),
});

afterEach(cleanup);

describe('Fábula Última Viewer current UI baseline', () => {
  it('records the current no-image Guardião de Latão presentation and visible game data', () => {
    render(<FabulaUltimaViewer {...viewerProps()} />);

    expect(screen.getByRole('heading', { name: monster.name })).toBeTruthy();
    expect(screen.getByText('VIG d8 · DES d6 · AST d6 · VON d8')).toBeTruthy();
    expect(screen.getByText('Estatísticas calculadas')).toBeTruthy();
    expect(screen.getByText('Pontos de Vida máximos').parentElement?.textContent).toContain('50');
    expect(screen.getByText('Ponto de Crise').parentElement?.textContent).toContain('25');
    expect(screen.getByText('Pontos de Mana máximos').parentElement?.textContent).toContain('45');
    expect(screen.getByText('Fogo: Vulnerável')).toBeTruthy();
    expect(screen.getByText('Veneno: Imune')).toBeTruthy();
    expect(screen.getByText(/Punho de latão/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ampliar imagem/ })).toBeNull();
  });

  it('records that the current image is standalone and opens the existing lightbox', () => {
    const imageDataUrl = 'data:image/png;base64,aW1hZ2U=';
    render(<FabulaUltimaViewer {...viewerProps(monster, imageDataUrl)} />);

    const thumbnail = screen.getByRole('button', { name: `Ampliar imagem de ${monster.name}` });
    expect(within(thumbnail).getByRole('img', { name: `Imagem de ${monster.name}` })).toBeTruthy();
    expect(thumbnail.className).toContain('fu-sheet-image');
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();

    fireEvent.click(thumbnail);
    expect(document.querySelector('.image-viewer')).toBeTruthy();
    expect(document.querySelector('.image-viewer img')?.getAttribute('alt')).toBe(`Imagem ampliada de ${monster.name}`);
  });

  it('records the current treatment of a populated spell and long description', () => {
    const document = structuredClone(monster);
    document.description = 'Descrição extensa de referência. '.repeat(20);
    document.spells = [{ name: 'Raio ígneo', cost: { kind: 'perTarget', value: 3 }, text: 'Atinge cada alvo.' }];
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    expect(screen.getByText('Feitiços')).toBeTruthy();
    expect(screen.getAllByRole('listitem').some((item) => /Raio ígneo — Custo por alvo: 3 PM/.test(item.textContent ?? ''))).toBe(true);
    expect(screen.getByText('Descrição')).toBeTruthy();
    expect(screen.getByText(/Descrição extensa de referência/)).toBeTruthy();
  });

  it('records that unresolved imported source data is shown in a disclosure section', () => {
    const document = structuredClone(monster);
    document.sourceMetadata = {
      sourceFormat: 'fultimator-json',
      adapterVersion: 1,
      unmapped: [{ path: '/spells', rawJson: '[{"name":"Feitiço legado"}]' }],
    };
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    const disclosure = screen.getByText('Dados externos preservados sem interpretação').closest('details');
    expect(disclosure).toBeTruthy();
    expect(disclosure?.open).toBe(false);
    fireEvent.click(screen.getByText('Dados externos preservados sem interpretação'));
    expect(within(disclosure as HTMLDetailsElement).getByText('/spells')).toBeTruthy();
  });

  it('records current Editor draft submission and repeatable attack controls', () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor initial={structuredClone(monster)} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Guardião editado' } });
    fireEvent.click(screen.getByText('Adicionar ataque'));
    expect(screen.getAllByLabelText('Nome do ataque')).toHaveLength(2);
    fireEvent.change(screen.getAllByLabelText('Nome do ataque')[1]!, { target: { value: 'Investida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ name: 'Guardião editado', attacks: [
      { name: 'Punho de latão' }, { name: 'Investida' },
    ] });
  });

  it('records equipment-link cancellation and explicit confirmation before changing its kind', () => {
    render(<FabulaUltimaEditor initial={structuredClone(monster)} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={vi.fn()} />);
    const kind = screen.getByLabelText('Tipo de equipamento') as HTMLSelectElement;

    fireEvent.change(kind, { target: { value: 'weapon' } });
    expect(screen.getByText(/vínculo de catálogo será removido/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar troca' }));
    expect(kind.value).toBe('armor');
    expect((screen.getByLabelText('Item do catálogo de equipamento') as HTMLSelectElement).value).toBe('armor.brigandine.v1');

    fireEvent.change(kind, { target: { value: 'weapon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar classe e remover vínculo incompatível' }));
    expect(kind.value).toBe('weapon');
    expect((screen.getByLabelText('Item do catálogo de equipamento') as HTMLSelectElement).value).toBe('');
  });
});
