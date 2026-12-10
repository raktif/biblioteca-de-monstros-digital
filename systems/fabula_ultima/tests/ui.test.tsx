// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import { FabulaUltimaEditor, FabulaUltimaViewer } from '../web/PortableNotice';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';

const monster = structuredClone(fixture) as FabulaUltimaMonsterDomainV1;
const editorProps = (onSave = vi.fn()) => ({ initial: monster, initialImage: null, saving: false, serverError: '', onCancel: vi.fn(), onSave });
afterEach(cleanup);

describe('Fábula Última FU-3 sheet interactions', () => {
  it('edits identity and repeatable powers then submits the changed document', async () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    expect(screen.getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('4');
    expect(screen.queryByLabelText('Categoria da arma')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Guardião revisto' } });
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'weapon' } });
    expect(screen.getByText(/vínculo de catálogo será removido/)).toBeTruthy();
    expect((screen.getAllByLabelText('Item do catálogo de equipamento')[0] as HTMLSelectElement).value).toBe('armor.brigandine.v1');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar troca' }));
    expect((screen.getAllByLabelText('Tipo de equipamento')[0] as HTMLSelectElement).value).toBe('armor');
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'weapon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar classe e remover vínculo incompatível' }));
    expect(screen.getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('6');
    fireEvent.change(screen.getAllByLabelText('Categoria da arma')[0]!, { target: { value: 'sword' } });
    fireEvent.change(screen.getAllByLabelText('Empunhadura')[0]!, { target: { value: '2' } });
    fireEvent.change(screen.getAllByLabelText('Item do catálogo de equipamento')[0]!, { target: { value: 'basic.waraxe' } });
    expect(screen.getByText(/Nome personalizado: “Brigantina”; item-base do catálogo: “Waraxe”/)).toBeTruthy();
    fireEvent.click(screen.getByText('Adicionar poder ou ação'));
    const powerName = screen.getAllByLabelText('Nome do poder ou ação').at(-1)!;
    fireEvent.change(powerName, { target: { value: 'Investida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ name: 'Guardião revisto', equipment: [{ kind: 'weapon', itemCode: 'basic.waraxe', name: 'Brigantina', category: 'sword', hands: 2 }], traits: [{ name: 'Corpo mecânico' }, { name: 'Investida' }] });
  });

  it('prevents saving invalid schema values and keeps server errors visible', () => {
    render(<FabulaUltimaEditor {...editorProps()} serverError="Conflito de versão" />);
    fireEvent.change(screen.getAllByLabelText('Nível').at(-1)!, { target: { value: '99' } });
    expect(screen.getByText('Conflito de versão')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Salvar ficha' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('renders computed stats and sheet actions in the viewer', () => {
    const onEdit = vi.fn();
    const onArchive = vi.fn();
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={onEdit} onArchive={onArchive} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByRole('heading', { name: monster.name })).toBeTruthy();
    expect(screen.getByText('PV máximo', { exact: true })).toBeTruthy();
    expect(screen.getByText('Crise', { exact: true })).toBeTruthy();
    expect(screen.getByText('DEF efetiva', { exact: true })).toBeTruthy();
    const attack = screen.getAllByRole('listitem').find((item) => item.textContent?.includes('Punho de latão'));
    expect(attack?.textContent).toContain('Corpo a corpo');
    expect(attack?.textContent).toContain('alvo: Defesa');
    expect(attack?.textContent).toContain('dano: Físico');
    const equipment = screen.getAllByRole('listitem').find((item) => item.textContent?.includes('Brigantina'));
    expect(equipment?.textContent).toContain('Armadura');
    expect(equipment?.textContent).toContain('MÁGICA depende de Astúcia.');
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Arquivar' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onArchive).toHaveBeenCalledWith(true);
  });

  it('renders the host favorite accessory and only one calculation disclosure', () => {
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={<button type="button" aria-label="Favorito">★</button>} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Favorito' })).toBeTruthy();
    expect(screen.getAllByText('Dados técnicos e composição dos cálculos', { exact: true })).toHaveLength(1);
    expect(document.querySelectorAll('.fu-technical-details')).toHaveLength(1);
  });

  it('shows spell cost kind and value as distinct information', () => {
    const spellDocument = structuredClone(monster);
    spellDocument.spells = [{ name: 'Raio ígneo', cost: { kind: 'perTarget', value: 3 }, text: 'Atinge cada alvo.' }];
    render(<FabulaUltimaViewer record={{ document: spellDocument, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByText(/Custo por alvo: 3 PM/)).toBeTruthy();
  });

  it('labels a catalog link separately from a custom equipment name', () => {
    const overridden = structuredClone(monster);
    overridden.equipment[0] = { ...overridden.equipment[0]!, kind: 'weapon', itemCode: 'basic.waraxe', name: 'Brigantina', category: 'sword', hands: 2 };
    render(<FabulaUltimaViewer record={{ document: overridden, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    const equipmentSummary = screen.getAllByRole('listitem').find((item) => item.textContent?.includes('Brigantina'));
    expect(equipmentSummary?.textContent).toContain('Arma');
    expect(equipmentSummary?.textContent).toContain('Espada');
    expect(equipmentSummary?.textContent).toContain('Duas mãos');
    const technical = screen.getByText('Dados técnicos e composição dos cálculos').closest('details') as HTMLDetailsElement;
    fireEvent.click(screen.getByText('Dados técnicos e composição dos cálculos'));
    expect(within(technical).getByText(/basic.waraxe/)).toBeTruthy();
    expect(within(technical).getByText(/nome personalizado do item-base Waraxe/)).toBeTruthy();
  });

  it('hides weapon category controls for armor and requires explicit removal of preserved weapon properties', () => {
    const incompatible = structuredClone(monster);
    incompatible.equipment[0] = { ...incompatible.equipment[0]!, category: 'sword', hands: 2 };
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} initial={incompatible} />);
    expect(screen.queryByLabelText('Categoria da arma')).toBeNull();
    expect(screen.getByText(/Propriedades de arma preservadas embora a classe seja Armadura/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remover propriedades de arma incompatíveis' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave.mock.calls[0]![0].equipment[0]).toMatchObject({ kind: 'armor', category: null, hands: null });
  });
});
