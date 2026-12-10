// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import fixture from '../fixtures/valid-monster.json';
import { FabulaUltimaEditor, FabulaUltimaViewer } from '../web/PortableNotice';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';
import currentFixture from '../fixtures/valid-monster-v2.json';
import type { FabulaUltimaMonsterDomainV2 } from '../web/generated/monster-v2';
import { systemModule } from '../web';

const monster = structuredClone(fixture) as FabulaUltimaMonsterDomainV1;
const editorProps = (onSave = vi.fn()) => ({ initial: monster, initialImage: null, saving: false, serverError: '', onCancel: vi.fn(), onSave });
const resolveGridColumns = (css: string, selector: string, viewportWidth: number) => {
  for (const media of css.matchAll(/@media\s*\(min-width:\s*(\d+)px\)\s+and\s+\(max-width:\s*(\d+)px\)\s*\{([\s\S]*?)\n\}/g)) {
    if (viewportWidth < Number(media[1]) || viewportWidth > Number(media[2])) continue;
    const rule = media[3]!.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]+)\\}`));
    const value = rule?.[1]?.match(/grid-template-columns\s*:\s*([^;]+);/)?.[1]?.trim();
    if (value) return value;
  }
  return undefined;
};
const contrastRatio = (foreground: string, background: string) => {
  const luminance = (hex: string) => {
    const channels = hex.match(/[\da-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2);
    return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
};
afterEach(cleanup);

describe('Fábula Última FU-3 sheet interactions', () => {
  it('creates structured powers and edits explicit attack mechanics without parsing free text', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar poder' }));
    fireEvent.change(screen.getAllByLabelText('Nome')[1]!, { target: { value: 'Escudo arcano' } });
    fireEvent.change(screen.getByLabelText('Custo de orçamento'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Par de atributos do teste'), { target: { value: 'might, will' } });
    fireEvent.change(screen.getByLabelText('Fórmula de dano (texto)'), { target: { value: 'RA + 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0]![0] as FabulaUltimaMonsterDomainV2;
    expect(saved.schemaVersion).toBe(2);
    expect(saved.powers).toEqual([{ name: 'Escudo arcano', text: null, budgetCost: 2 }]);
    expect(saved.attacks[0]?.testAttributes).toEqual(['might', 'will']);
    expect(saved.attacks[0]?.damageFormula).toBe('RA + 3');
    expect(saved.attacks[0]?.text).toBe(currentFixture.attacks[0]?.text);
  });
  it('edits identity and repeatable powers then submits the changed document', async () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    const editorMain = within(screen.getByLabelText('Prévia e orçamento da ficha')).getByRole('heading', { name: 'Orçamento de poderes' }).closest('.fu-editor-layout')?.querySelector('.fu-editor-main');
    expect(editorMain).toBeTruthy();
    expect(within(editorMain as HTMLElement).getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('4');
    expect(screen.queryByLabelText('Categoria da arma')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Guardião revisto' } });
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'weapon' } });
    expect(screen.getByText(/vínculo de catálogo será removido/)).toBeTruthy();
    expect((screen.getAllByLabelText('Item do catálogo de equipamento')[0] as HTMLSelectElement).value).toBe('armor.brigandine.v1');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar troca' }));
    expect((screen.getAllByLabelText('Tipo de equipamento')[0] as HTMLSelectElement).value).toBe('armor');
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'weapon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar classe e remover vínculo incompatível' }));
    expect(within(editorMain as HTMLElement).getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('6');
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

  it('uses accessible segmented dice controls and keeps calculation audit collapsed', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    expect(screen.getByRole('heading', { name: 'Editar monstro' })).toBeTruthy();
    const mightGroup = screen.getByRole('group', { name: 'Vigor' });
    const d8 = within(mightGroup).getByRole('radio', { name: 'd8' }) as HTMLInputElement;
    const d10 = within(mightGroup).getByRole('radio', { name: 'd10' }) as HTMLInputElement;
    expect(d8.checked).toBe(true);
    fireEvent.click(d10);
    expect(d10.checked).toBe(true);
    expect(d8.checked).toBe(false);
    expect(screen.getByText('Estatísticas calculadas e auditoria').closest('details')?.hasAttribute('open')).toBe(false);
  });

  it('groups each editing task under a visible section heading', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const editorMain = screen.getByRole('button', { name: 'Mostrar prévia' }).closest('form')?.querySelector('.fu-editor-main') as HTMLElement;
    for (const heading of [
      'Informações básicas', 'Atributos e progressão', 'Defesas, afinidades e condições',
      'Equipamento', 'Ataques básicos', 'Feitiços', 'Traços e poderes', 'Outras ações',
      'Notas, fases e regras', 'Referências',
    ]) {
      expect(within(editorMain).getByRole('heading', { name: heading, level: 3 })).toBeTruthy();
    }
    expect(within(editorMain).getAllByRole('heading', { level: 3 }).every((heading) => heading.closest('.fu-editor-section'))).toBe(true);
  });

  it('defines consistent FU styles for repeatable card controls while excluding files and checkboxes', () => {
    const styles = readFileSync('systems/fabula_ultima/web/styles/fabula-ultima.css', 'utf8');
    expect(styles).toContain('.fu-editor-section > fieldset > div > label > input:not([type="file"]):not([type="checkbox"]):not([type="radio"])');
    expect(styles).toContain('.fu-editor-section > fieldset > div > label > select');
    expect(styles).toContain('min-height:40px; padding:9px 10px; border:1px solid var(--fu-line)');
    expect(styles).toContain('font-size:14px; font-family:inherit');
    expect(styles).toContain('> label > select:focus-visible');
  });

  it('defines responsive breakpoints, minimum touch targets and reduced-motion focus support', () => {
    const styles = readFileSync('systems/fabula_ultima/web/styles/fabula-ultima.css', 'utf8');
    expect(styles).toContain('@media (min-width:800px) and (max-width:1199px)');
    expect(styles).toContain('@media (min-width:600px) and (max-width:799px)');
    expect(styles).toContain('@media (max-width:599px)');
    expect(styles).toContain('min-height:44px');
    expect(styles).toContain('@media(prefers-reduced-motion:reduce)');
    expect(styles).toContain('summary:focus-visible');
    expect(styles).toContain('input[type="file"]:focus-visible');
    expect(styles).toContain('var(--fu-focus)');
  });

  it('resolves the editor to one column at 720px and keeps white MP text at AA contrast', () => {
    const styles = readFileSync('systems/fabula_ultima/web/styles/fabula-ultima.css', 'utf8');
    const computedColumns = resolveGridColumns(styles, '.fu-editor-section > fieldset', 720);
    expect(computedColumns).toBe('minmax(0,1fr)');

    const mp = styles.match(/--fu-mp:\s*(#[\da-f]{6})/i)?.[1];
    expect(mp).toBeTruthy();
    expect(contrastRatio('#ffffff', mp!)).toBeGreaterThanOrEqual(4.5);
  });

  it('preserves champion equivalent while switching rank and back', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const rank = screen.getByLabelText('Patente') as HTMLSelectElement;
    fireEvent.change(rank, { target: { value: 'champion' } });
    const equivalent = screen.getByLabelText('Equivalente em soldados (N)') as HTMLInputElement;
    fireEvent.change(equivalent, { target: { value: '7' } });
    fireEvent.change(rank, { target: { value: 'soldier' } });
    fireEvent.change(rank, { target: { value: 'champion' } });
    expect((screen.getByLabelText('Equivalente em soldados (N)') as HTMLInputElement).value).toBe('7');
  });

  it('updates the shared sheet preview immediately when an attribute changes', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const preview = screen.getByLabelText('Prévia e orçamento da ficha');
    expect(within(preview).getByText('PV máximo').parentElement?.textContent).toContain('50');
    fireEvent.click(within(screen.getByRole('group', { name: 'Vigor' })).getByRole('radio', { name: 'd10' }));
    expect(within(preview).getByText('PV máximo').parentElement?.textContent).toContain('60');
  });

  it('never infers used or remaining powers from narrative traits', () => {
    const narrativeTraits = structuredClone(monster);
    narrativeTraits.traits = [{ name: 'Astuto', text: 'Traço de personalidade.' }, { name: 'Paciente', text: null }];
    render(<FabulaUltimaEditor {...editorProps()} initial={narrativeTraits} />);
    const preview = screen.getByLabelText('Prévia e orçamento da ficha');
    expect(within(preview).getByText('Poderes disponíveis').parentElement?.textContent).toContain('3');
    expect(within(preview).getByText('Poderes utilizados').parentElement?.textContent).toContain('Não verificado');
    expect(within(preview).getByText('Poderes restantes').parentElement?.textContent).toContain('A revisar');
    expect(within(preview).getByText(/Registros legados não permitem verificar o uso de poderes/)).toBeTruthy();
  });

  it('toggles the responsive preview without discarding the draft', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Rascunho preservado' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar prévia' }));
    expect(screen.getByRole('button', { name: 'Ocultar prévia' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar prévia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar prévia' }));
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Rascunho preservado');
    expect(screen.getByRole('heading', { name: 'Rascunho preservado' })).toBeTruthy();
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

  it('keeps every host sheet action wired to its callback', () => {
    const callbacks = { onClose: vi.fn(), onEdit: vi.fn(), onArchive: vi.fn(), onTrash: vi.fn(), onExport: vi.fn() };
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={null} {...callbacks} />);
    fireEvent.click(screen.getByRole('button', { name: '← Voltar à biblioteca' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Arquivar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    fireEvent.click(screen.getByRole('button', { name: 'Exportar' }));
    expect(callbacks.onClose).toHaveBeenCalledOnce();
    expect(callbacks.onEdit).toHaveBeenCalledOnce();
    expect(callbacks.onArchive).toHaveBeenCalledWith(true);
    expect(callbacks.onTrash).toHaveBeenCalledOnce();
    expect(callbacks.onExport).toHaveBeenCalledOnce();
  });

  it('opens the browser print flow from the FU viewer', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir / Salvar PDF' }));
    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });

  it('opens technical details for printing and restores the prior disclosure state', () => {
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    const details = document.querySelector<HTMLDetailsElement>('.fu-technical-details');
    expect(details?.open).toBe(false);
    window.dispatchEvent(new Event('beforeprint'));
    expect(details?.open).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(details?.open).toBe(false);
  });

  it('shows an explicit review warning for imported spells and keeps raw source in technical details', () => {
    const imported = structuredClone(monster);
    const rawSpells = '[{"name":"Feitiço externo","spCost":"1"}]';
    imported.sourceMetadata = { sourceFormat: 'fultimator-json', adapterVersion: 1, unmapped: [{ path: '/spells', rawJson: rawSpells }] };
    render(<FabulaUltimaViewer record={{ document: imported, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByText(/Há feitiços importados preservados sem interpretação mecânica/)).toBeTruthy();
    const details = screen.getByText('Dados técnicos e composição dos cálculos').closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(screen.getByText('Dados técnicos e composição dos cálculos'));
    expect(within(details).getByText('/spells')).toBeTruthy();
    expect(within(details).getByText(rawSpells)).toBeTruthy();
  });

  it('loads and removes a locally selected portrait through the save callback', async () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    const portrait = new File([new Uint8Array([137, 80, 78, 71])], 'portrait.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Imagem da ficha'), { target: { files: [portrait] } });
    await waitFor(() => expect(screen.getAllByRole('img', { name: `Imagem de ${monster.name}` }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Remover imagem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]?.[1]).toBeNull();
    expect(onSave.mock.calls[0]?.[2]).toBe(true);
  });

  it('reorders attacks without dropping their names or full effect text', () => {
    const onSave = vi.fn();
    const initial = structuredClone(monster);
    initial.attacks[0]!.text = 'Efeito original integral.';
    render(<FabulaUltimaEditor {...editorProps(onSave)} initial={initial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar ataque' }));
    const attackNames = screen.getAllByLabelText('Nome do ataque');
    fireEvent.change(attackNames[1]!, { target: { value: 'Ataque adicional' } });
    const firstAttackCard = attackNames[0]!.parentElement?.parentElement as HTMLElement;
    const secondAttackCard = attackNames[1]!.parentElement?.parentElement as HTMLElement;
    fireEvent.change(within(secondAttackCard).getByLabelText('Descrição'), { target: { value: 'Efeito adicional integral.' } });
    fireEvent.click(within(firstAttackCard).getByRole('button', { name: 'Mover para baixo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]?.[0].attacks).toMatchObject([
      { name: 'Ataque adicional', text: 'Efeito adicional integral.' },
      { name: 'Punho de latão', text: 'Efeito original integral.' },
    ]);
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

  it('keeps section drafts when collapsed and reopened', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Draft retained' } });
    const section = screen.getByRole('heading', { name: 'Informações básicas' }).closest('details') as HTMLDetailsElement;
    fireEvent.click(within(section).getByText('Informações básicas'));
    expect(section.open).toBe(false);
    fireEvent.click(within(section).getByText('Informações básicas'));
    expect(section.open).toBe(true);
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Draft retained');
  });

  it('duplicates a populated attack and asks before removing it', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const attackSection = screen.getAllByRole('heading', { name: 'Ataques básicos' })[0]!.closest('details') as HTMLElement;
    const duplicateButtons = within(attackSection).getAllByRole('button', { name: 'Duplicar' });
    fireEvent.click(duplicateButtons[0]!);
    expect(within(attackSection).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length + 1);
    expect((within(attackSection).getAllByLabelText('Nome do ataque')[1] as HTMLInputElement).value).toBe(monster.attacks[0]!.name);
    const removeTrigger = within(attackSection).getAllByRole('button', { name: 'Remover' })[0]!;
    fireEvent.click(removeTrigger);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    const cancelButton = screen.getByRole('button', { name: 'Cancelar remoção' });
    const confirmButton = screen.getByRole('button', { name: 'Confirmar remoção' });
    expect(document.activeElement).toBe(cancelButton);
    fireEvent.keyDown(cancelButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmButton);
    fireEvent.keyDown(confirmButton, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelButton);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar remoção' }));
    expect(document.activeElement).toBe(removeTrigger);
    expect(within(attackSection).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length + 1);
    fireEvent.click(within(attackSection).getAllByRole('button', { name: 'Remover' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar remoção' }));
    expect(within(attackSection).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length);
  });

  it('allows Escape to dismiss the populated-item confirmation', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const section = screen.getAllByRole('heading', { name: 'Ataques básicos' })[0]!.closest('details') as HTMLElement;
    const trigger = within(section).getAllByRole('button', { name: 'Remover' })[0]!;
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(within(section).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length);
  });

  it('removes the final blank repeated card immediately and restores focus to its section', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const section = screen.getAllByRole('heading', { name: 'Traços e poderes' })[0]!.closest('details') as HTMLElement;
    const initialCount = within(section).getAllByLabelText('Nome do poder ou ação').length;
    fireEvent.click(within(section).getByRole('button', { name: 'Adicionar poder ou ação' }));
    const trigger = within(section).getAllByRole('button', { name: 'Remover' }).at(-1)!;
    fireEvent.click(trigger);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(section).getAllByLabelText('Nome do poder ou ação')).toHaveLength(initialCount);
    expect(document.activeElement).toBe(within(section).getAllByText('Traços e poderes')[0]!.closest('summary'));
  });

  it('filters equipment catalog entries by name or code', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const equipmentSection = screen.getAllByRole('heading', { name: 'Equipamento' })[0]!.closest('details') as HTMLElement;
    fireEvent.change(within(equipmentSection).getByLabelText('Tipo de equipamento'), { target: { value: 'weapon' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar classe/ }));
    const search = within(equipmentSection).getByLabelText('Buscar no catálogo (nome ou código)');
    fireEvent.change(search, { target: { value: 'waraxe' } });
    const catalog = within(equipmentSection).getByLabelText('Item do catálogo de equipamento') as HTMLSelectElement;
    expect(Array.from(catalog.options).map((option) => option.textContent)).toContain('Waraxe');
    expect(Array.from(catalog.options).map((option) => option.textContent)).not.toContain('Brigantina');
    fireEvent.change(search, { target: { value: 'basic.waraxe' } });
    expect(Array.from(catalog.options).map((option) => option.textContent)).toContain('Waraxe');
    expect(Array.from(catalog.options).map((option) => option.textContent)).not.toContain('Brigantina');
  });

  it('does not intercept Ctrl+Enter in editable fields and submits it from the form', () => {
    const onSave = vi.fn();
    const { container } = render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    const textarea = container.querySelector('textarea')!;
    const select = container.querySelector('select')!;
    const contenteditable = document.createElement('div');
    contenteditable.setAttribute('contenteditable', 'true');
    container.querySelector('form')!.append(contenteditable);
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(select, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(contenteditable, { key: 'Enter', ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.keyDown(container.querySelector('form')!, { key: 'Enter', ctrlKey: true });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('confirms removal when a spell has a cost value even with blank name and text, and duplicates spells', () => {
    const withCost = structuredClone(monster);
    withCost.spells = [{ name: '', cost: { kind: 'mp', value: 5 }, text: null }];
    render(<FabulaUltimaEditor {...editorProps()} initial={withCost} />);
    const spells = screen.getAllByRole('heading', { name: 'Feitiços' })[0]!.closest('details') as HTMLElement;
    fireEvent.click(within(spells).getByRole('button', { name: 'Duplicar' }));
    expect(within(spells).getAllByLabelText('Nome do feitiço')).toHaveLength(2);
    fireEvent.click(within(spells).getAllByRole('button', { name: 'Remover' })[0]!);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar remoção' }));
    expect(within(spells).getAllByLabelText('Nome do feitiço')).toHaveLength(2);
  });
});
