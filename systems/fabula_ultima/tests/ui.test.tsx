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
import { validateMonsterV2 } from '../web/generated/validators';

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
  it('saves a v2 spell modifier without passing it into the legacy validation draft', () => {
    const onSave = vi.fn();
    const initial = structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2;
    initial.attacks[0]!.damageFormula = 'RA + 4';
    initial.spells = [{ name: 'Teste', cost: { kind: 'fixed', value: 5 }, text: null, testAttribute: null, testAttributes: null, target: null, duration: null, damageType: null, effect: null, custom: false, modifier: 2 }];
    render(<systemModule.Editor initial={initial} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0]![0] as FabulaUltimaMonsterDomainV2;
    expect(saved.spells[0]?.modifier).toBe(2);
    expect(validateMonsterV2(saved)).toBe(true);
  });

  it('shows a visible form error when schema validation blocks saving', () => {
    const invalid = structuredClone(monster) as FabulaUltimaMonsterDomainV1;
    invalid.spells = [{ name: 'Teste', cost: { kind: 'fixed', value: 5 }, text: null }];
    Object.assign(invalid.spells[0]!, { modifier: 2 });
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} initial={invalid} />);

    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível salvar');
  });

  it('saves an attack after its optional Special text is cleared', () => {
    const onSave = vi.fn();
    const initial = structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2;
    initial.attacks[0]!.damageFormula = 'RA + 4';
    initial.attacks[0]!.text = 'Efeito inicial';
    render(<systemModule.Editor initial={initial} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getAllByLabelText('Especial')[0]!, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0]![0] as FabulaUltimaMonsterDomainV2;
    expect(saved.attacks[0]?.text).toBeNull();
    expect(validateMonsterV2(saved)).toBe(true);
  });

  it('shows power count and individual budget costs in the sheet and editor preview', () => {
    const document = structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2;
    document.traits = [];
    document.legacyTraits = [];
    document.powers = [
      { name: 'Mais Pontos de Vida', text: '+10 PV máximos.', budgetCost: 1 },
      { name: 'Escudo arcano', text: 'Reduz o dano recebido.', budgetCost: 2 },
    ];
    const callbacks = { onClose: vi.fn(), onEdit: vi.fn(), onArchive: vi.fn(), onTrash: vi.fn(), onExport: vi.fn() };
    const { unmount } = render(<systemModule.Viewer record={{ document, imageDataUrl: null }} displayPowers={document.powers} titleAccessory={null} {...callbacks} />);
    expect(screen.getByRole('heading', { name: 'Poderes (2)' })).toBeTruthy();
    expect(screen.getByText('Mais Pontos de Vida (1)')).toBeTruthy();
    expect(screen.getByText('Escudo arcano (2)')).toBeTruthy();
    expect(screen.queryByText(/Custo do orçamento/)).toBeNull();

    unmount();
    render(<systemModule.Editor initial={document} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={vi.fn()} />);
    const preview = screen.getByRole('heading', { name: 'Pr\u00e9via da ficha' }).parentElement!;
    expect(within(preview).getByRole('heading', { name: 'Poderes (2)' })).toBeTruthy();
    expect(within(preview).getByText('Escudo arcano (2)')).toBeTruthy();
  });

  it('creates structured powers and edits explicit attack mechanics without parsing free text', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar poder' }));
    fireEvent.change(screen.getAllByLabelText('Nome do poder').at(-1)!, { target: { value: 'Escudo arcano' } });
    fireEvent.change(screen.getByLabelText('Custo de orçamento'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Par de atributos do teste'), { target: { value: 'might,will' } });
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
  it('saves a catalog spell with all structured fields accepted by the v2 schema', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    const section = screen.getAllByRole('heading', { name: 'Feitiços' })[0]!.closest('details') as HTMLElement;
    fireEvent.click(within(section).getByRole('button', { name: 'Adicionar feitiço' }));
    const card = within(section).getAllByLabelText('Nome')[0]!.parentElement?.parentElement as HTMLElement;
    fireEvent.change(within(card).getByLabelText('Nome'), { target: { value: 'Sopro' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(validateMonsterV2(onSave.mock.calls[0]![0])).toBe(true);
    expect(systemModule.validateDocument(onSave.mock.calls[0]![0]).valid).toBe(true);
  });

  it('saves a catalog spell after toggling Personalizado on and back off', () => {
    const onSave = vi.fn();
    const initial = structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2;
    initial.spells = [{ name: 'Feitiço anterior', cost: { kind: 'fixed', value: 5 }, text: null, testAttribute: null, testAttributes: null, target: null, duration: null, damageType: null, effect: null, custom: false }];
    render(<systemModule.Editor initial={initial} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    const section = screen.getAllByRole('heading', { name: /Feiti/ })[0]!.closest('details') as HTMLElement;
    const card = within(section).getAllByLabelText('Nome')[0]!.parentElement?.parentElement as HTMLElement;
    fireEvent.change(within(card).getByLabelText('Nome'), { target: { value: 'Sopro' } });
    const customToggle = within(card).getByRole('checkbox', { name: 'Personalizado' });
    fireEvent.click(customToggle);
    fireEvent.click(customToggle);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(validateMonsterV2(onSave.mock.calls[0]![0])).toBe(true);
    expect(systemModule.validateDocument(onSave.mock.calls[0]![0]).valid).toBe(true);
  });

  it('reports unsupported legacy spell fields in the friendly Shadowlords style', () => {
    const invalid = { ...structuredClone(monster), spells: [{ name: 'Sopro', cost: { kind: 'fixed', value: 5 }, text: null, custom: false }] } as unknown as FabulaUltimaMonsterDomainV1;
    const issue = systemModule.validateDocument(invalid).issues[0]!;
    expect(issue.message).toContain('feitiços 1 › personalizado');
    expect(issue.message).toContain('este campo não é reconhecido neste formato');
    expect(issue.message).not.toContain('/spells/0');
  });

  it('shows the validation message below the invalid field and marks its border red', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    const field = document.querySelector('.fu-editor-basics input.invalid')!;
    expect(field?.getAttribute('aria-invalid')).toBe('true');
    expect(field?.classList.contains('invalid')).toBe(true);
    expect(field.parentElement?.querySelector('.field-error')?.textContent).toContain('pelo menos 1 caractere');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('defaults affinities, applies species immunities, sorts them, and recalculates the power budget', () => {
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={vi.fn()} />);
    const speciesSelect = screen.getByLabelText('Espécie');
    fireEvent.change(speciesSelect, { target: { value: 'humanoid' } });
    expect((screen.getByLabelText('Físico') as HTMLSelectElement).value).toBe('neutral');
    fireEvent.change(speciesSelect, { target: { value: 'construct' } });
    expect((screen.getByLabelText('Veneno') as HTMLSelectElement).value).toBe('immune');
    expect((screen.getByLabelText('Terra') as HTMLSelectElement).value).toBe('resistant');
    expect((screen.getByLabelText('Envenenado') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(speciesSelect, { target: { value: 'plant' } });
    expect((screen.getByLabelText('Físico') as HTMLSelectElement).value).toBe('neutral');
    expect((screen.getByLabelText('Enfurecido') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Abalado') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Disponíveis: 3 · utilizados:/)).toBeTruthy();
    expect(screen.queryByText(/Imunidades condicionais da espécie/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Nível'), { target: { value: '10' } });
    expect(screen.getByText(/Disponíveis: 4 · utilizados:/)).toBeTruthy();
  });

  it('does not trigger save with Ctrl+S', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps the same spell toggle sequence valid when editing a v1 monster', () => {
    const onSave = vi.fn();
    render(<systemModule.Editor initial={structuredClone(monster) as unknown as FabulaUltimaMonsterDomainV2} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);
    const section = screen.getAllByRole('heading', { name: /Feiti/ })[0]!.closest('details') as HTMLElement;
    fireEvent.click(within(section).getByRole('button', { name: /Adicionar feiti/ }));
    const card = within(section).getAllByLabelText('Nome')[0]!.parentElement?.parentElement as HTMLElement;
    fireEvent.change(within(card).getByLabelText('Nome'), { target: { value: 'Sopro' } });
    const customToggle = within(card).getByRole('checkbox', { name: 'Personalizado' });
    fireEvent.click(customToggle);
    fireEvent.click(customToggle);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(validateMonsterV2(onSave.mock.calls[0]![0])).toBe(true);
    expect(systemModule.validateDocument(onSave.mock.calls[0]![0]).valid).toBe(true);
  });

  it('labels and emphasizes attack and spell details and formats RA in brackets', () => {
    const document = structuredClone(currentFixture) as FabulaUltimaMonsterDomainV2;
    Object.assign(document.attacks[0]!, { text: 'Golpe com RA + 2', testAttributes: ['dexterity', 'insight'], modifier: 1, target: 'um alvo', damageFormula: 'RA + 10', effect: 'Empurra o alvo' });
    document.spells = [{ name: 'Chama', cost: { kind: 'fixed', value: 5 }, text: 'Explosão com RA + 1', testAttribute: null, testAttributes: ['might', 'will'], target: 'uma criatura', duration: 'Cena', damageType: 'fire', effect: 'Incendeia o alvo', custom: true }];
    render(<systemModule.Viewer record={{ document, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);

    expect(screen.getAllByText('Descrição:', { selector: 'strong' })).toHaveLength(2);
    for (const label of ['Teste:', 'Alvo ou alcance:', 'Dano:', 'Par de atributos do teste:', 'Alvo:', 'Duração:', 'Tipo de dano:']) {
      expect(screen.getByText(label, { selector: 'strong' })).toBeTruthy();
    }
    expect(screen.getAllByText('Efeito:', { selector: 'strong' })).toHaveLength(2);
    expect(screen.getByText('Dano:', { selector: 'strong' }).parentElement?.textContent).toContain('[RA] + 10');
    expect(screen.getAllByText(/\[RA\]/).length).toBeGreaterThan(0);
  });
  it('edits identity and repeatable powers then submits the changed document', async () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    const preview = screen.getByLabelText('Prévia e orçamento da ficha');
    expect(within(preview).getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('4');
    expect(screen.queryByLabelText('Categoria da arma')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Guardião revisto' } });
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'weapon' } });
    expect((screen.getAllByLabelText('Tipo de equipamento')[0] as HTMLSelectElement).value).toBe('weapon');
    expect((screen.getAllByLabelText('Item do catálogo de equipamento')[0] as HTMLSelectElement).value).toBe('');
    expect((screen.getAllByLabelText('Nome do equipamento (personalizado)')[0] as HTMLInputElement).value).toBe('');
    expect(within(preview).getByText('Iniciativa', { exact: true }).parentElement?.textContent).toContain('6');
    fireEvent.change(screen.getAllByLabelText('Item do catálogo de equipamento')[0]!, { target: { value: 'basic.waraxe' } });
    expect((screen.getAllByLabelText('Categoria da arma')[0] as HTMLSelectElement).value).toBe('heavy');
    expect((screen.getAllByLabelText('Empunhadura')[0] as HTMLSelectElement).value).toBe('2');
    fireEvent.change(screen.getAllByLabelText('Nome do equipamento (personalizado)')[0]!, { target: { value: 'Machado customizado' } });
    expect(screen.getByText(/Nome personalizado: “Machado customizado”/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Adicionar poder/ }));
    const powerName = screen.getAllByLabelText('Nome do poder').at(-1)!;
    fireEvent.change(powerName, { target: { value: 'Investida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ name: 'Guardião revisto', equipment: [{ kind: 'weapon', itemCode: 'basic.waraxe', name: 'Machado customizado', category: 'heavy', hands: 2 }], traits: [{ name: 'Corpo mecânico' }, { name: 'Investida' }] });
  });

  it('keeps save errors out of the header area and marks the invalid field', () => {
    render(<FabulaUltimaEditor {...editorProps()} serverError="Conflito de versão" />);
    fireEvent.change(screen.getAllByLabelText('Nível').at(-1)!, { target: { value: '99' } });
    expect(screen.queryByText('Conflito de versão')).toBeNull();
    expect((screen.getByRole('button', { name: 'Salvar ficha' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Informe um valor menor ou igual a 60.')).toBeTruthy();
    expect(document.querySelector('.fu-monster-form input.invalid')).toBeTruthy();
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
    expect(screen.queryByText('Estatísticas calculadas e auditoria')).toBeNull();
  });

  it('groups each editing task under a visible section heading', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const editorMain = screen.getByRole('button', { name: 'Mostrar prévia' }).closest('form')?.querySelector('.fu-editor-main') as HTMLElement;
    for (const heading of [
      'Informações básicas', 'Atributos e progressão', 'Defesas, afinidades e condições',
      'Equipamento', 'Ataques', 'Feitiços', 'Poderes', 'Outras ações',
      'Fases', 'Notas', 'Referências',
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
    expect(within(preview).getByText('PV').parentElement?.textContent).toContain('50');
    fireEvent.click(within(screen.getByRole('group', { name: 'Vigor' })).getByRole('radio', { name: 'd10' }));
    expect(within(preview).getByText('PV').parentElement?.textContent).toContain('60');
  });

  it('keeps power budget inside the Powers section without inferring narrative costs', () => {
    const narrativeTraits = structuredClone(monster);
    narrativeTraits.traits = [{ name: 'Astuto', text: 'Tra?o de personalidade.' }, { name: 'Paciente', text: null }];
    render(<FabulaUltimaEditor {...editorProps()} initial={narrativeTraits} />);
    const powersSection = screen.getAllByRole('heading', { name: 'Poderes' })[0]!.closest('details') as HTMLElement;
    expect(within(powersSection).getByText(/Dispon/).textContent).toContain('3');
    expect(within(powersSection).getByText(/utilizados:/).textContent).toContain('verificado');
    expect(within(powersSection).getByText(/restantes:/).textContent).toContain('A revisar');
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
    expect(screen.getByText('PV', { exact: true })).toBeTruthy();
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

  it('renders the host favorite accessory without a calculation disclosure', () => {
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={<button type="button" aria-label="Favorito">★</button>} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Favorito' })).toBeTruthy();
    expect(screen.queryByText('Dados técnicos e composição dos cálculos', { exact: true })).toBeNull();
    expect(document.querySelectorAll('.fu-technical-details')).toHaveLength(0);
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

  it('does not include technical calculation details in the monster sheet', () => {
    render(<FabulaUltimaViewer record={{ document: monster, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(document.querySelector('.fu-technical-details')).toBeNull();
    expect(screen.queryByText('Dados técnicos e composição dos cálculos')).toBeNull();
  });

  it('shows an explicit review warning for imported spells without exposing raw source data', () => {
    const imported = structuredClone(monster);
    const rawSpells = '[{"name":"Feitiço externo","spCost":"1"}]';
    imported.sourceMetadata = { sourceFormat: 'fultimator-json', adapterVersion: 1, unmapped: [{ path: '/spells', rawJson: rawSpells }] };
    render(<FabulaUltimaViewer record={{ document: imported, imageDataUrl: null }} titleAccessory={null} onClose={vi.fn()} onEdit={vi.fn()} onArchive={vi.fn()} onTrash={vi.fn()} onExport={vi.fn()} />);
    expect(screen.getByText(/Há feitiços importados preservados sem interpretação mecânica/)).toBeTruthy();
    expect(screen.queryByText('Dados técnicos e composição dos cálculos')).toBeNull();
    expect(document.body.textContent).not.toContain(rawSpells);
  });

  it('loads and removes a locally selected portrait through the save callback', async () => {
    const onSave = vi.fn();
    const { container } = render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    const portrait = new File([new Uint8Array([137, 80, 78, 71])], 'portrait.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Imagem da ficha'), { target: { files: [portrait] } });
    await waitFor(() => expect(screen.getAllByRole('img', { name: `Imagem de ${monster.name}` }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Remover imagem' }));
    expect(container.querySelector('.fu-image-preview')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover imagem' })).toBeNull();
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
    fireEvent.change(within(secondAttackCard).getByLabelText('Alcance'), { target: { value: 'melee' } });
    fireEvent.change(within(secondAttackCard).getByLabelText('Defesa-alvo'), { target: { value: 'defense' } });
    fireEvent.change(within(secondAttackCard).getByLabelText('Tipo de dano'), { target: { value: 'physical' } });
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
    expect(screen.queryByText('Dados técnicos e composição dos cálculos')).toBeNull();
    expect(document.body.textContent).not.toContain('basic.waraxe');
  });

  it('clears catalog and weapon fields when the equipment kind changes', () => {
    const incompatible = structuredClone(monster);
    incompatible.equipment[0] = { ...incompatible.equipment[0]!, kind: 'weapon', itemCode: 'basic.waraxe', name: 'Machado de guerra', category: 'heavy', hands: 2, notes: 'nota que deve ser apagada' };
    const onSave = vi.fn();
    render(<FabulaUltimaEditor {...editorProps(onSave)} initial={incompatible} />);
    fireEvent.change(screen.getAllByLabelText('Tipo de equipamento')[0]!, { target: { value: 'armor' } });
    expect((screen.getAllByLabelText('Item do catálogo de equipamento')[0] as HTMLSelectElement).value).toBe('');
    expect((screen.getAllByLabelText('Nome do equipamento (personalizado)')[0] as HTMLInputElement).value).toBe('');
    expect(screen.queryByLabelText('Categoria da arma')).toBeNull();
    expect(screen.queryByLabelText('Empunhadura')).toBeNull();
    expect((screen.getAllByLabelText('Observações')[0] as HTMLTextAreaElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));
    expect(onSave.mock.calls[0]![0].equipment[0]).toMatchObject({ kind: 'armor', category: null, hands: null });
    expect(onSave.mock.calls[0]![0].equipment[0]).toMatchObject({ itemCode: null, name: '', notes: null });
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
    const attackSection = screen.getAllByRole('heading', { name: 'Ataques' })[0]!.closest('details') as HTMLElement;
    const duplicateButtons = within(attackSection).getAllByRole('button', { name: 'Duplicar' });
    expect(duplicateButtons[0]?.getAttribute('title')).toBe('Duplicar');
    expect(duplicateButtons[0]?.textContent).toBe('');
    fireEvent.click(duplicateButtons[0]!);
    expect(within(attackSection).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length + 1);
    expect((within(attackSection).getAllByLabelText('Nome do ataque')[1] as HTMLInputElement).value).toBe(monster.attacks[0]!.name);
    const removeTrigger = within(attackSection).getAllByRole('button', { name: 'Remover' })[0]!;
    expect(removeTrigger.getAttribute('title')).toBe('Remover');
    expect(removeTrigger.textContent).toBe('');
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
    const section = screen.getAllByRole('heading', { name: 'Ataques' })[0]!.closest('details') as HTMLElement;
    const trigger = within(section).getAllByRole('button', { name: 'Remover' })[0]!;
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(within(section).getAllByLabelText('Nome do ataque')).toHaveLength(monster.attacks.length);
  });

  it('removes the final blank power card immediately and restores focus to its section', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const section = screen.getAllByRole('heading', { name: 'Poderes' })[0]!.closest('details') as HTMLElement;
    const initialCount = within(section).getAllByLabelText('Nome do poder').length;
    fireEvent.click(within(section).getByRole('button', { name: 'Adicionar poder' }));
    const trigger = within(section).getAllByRole('button', { name: 'Remover' }).at(-1)!;
    fireEvent.click(trigger);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(section).getAllByLabelText('Nome do poder')).toHaveLength(initialCount);
    expect(document.activeElement).toBe(within(section).getByRole('heading', { name: 'Poderes' }).closest('summary'));
  });

  it('shows the equipment catalog alphabetically without a redundant search field', () => {
    render(<FabulaUltimaEditor {...editorProps()} />);
    const equipmentSection = screen.getAllByRole('heading', { name: 'Equipamento' })[0]!.closest('details') as HTMLElement;
    fireEvent.change(within(equipmentSection).getByLabelText('Tipo de equipamento'), { target: { value: 'weapon' } });
    const catalog = within(equipmentSection).getByLabelText('Item do catálogo de equipamento') as HTMLSelectElement;
    const names = Array.from(catalog.options).slice(1).map((option) => option.textContent ?? '');
    expect(names).toContain('Machado de guerra');
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(Array.from(catalog.options).map((option) => option.textContent)).not.toContain('Brigantina');
    expect(within(equipmentSection).queryByLabelText('Buscar no catálogo (nome ou código)')).toBeNull();
  });

  it('does not submit with Ctrl+S from an editable field', () => {
    const onSave = vi.fn();
    const { container } = render(<FabulaUltimaEditor {...editorProps(onSave)} />);
    fireEvent.keyDown(container.querySelector('textarea')!, { key: 's', ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('confirms removal when a spell has a cost value even with blank name and text, and duplicates spells', () => {
    const withCost = structuredClone(monster);
    withCost.spells = [{ name: '', cost: { kind: 'mp', value: 5 }, text: null }];
    render(<FabulaUltimaEditor {...editorProps()} initial={withCost} />);
    const spells = screen.getAllByRole('heading', { name: 'Feitiços' })[0]!.closest('details') as HTMLElement;
    fireEvent.click(within(spells).getByRole('button', { name: 'Duplicar' }));
    expect(within(spells).getAllByLabelText('Nome')).toHaveLength(2);
    fireEvent.click(within(spells).getAllByRole('button', { name: 'Remover' })[0]!);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar remoção' }));
    expect(within(spells).getAllByLabelText('Nome')).toHaveLength(2);
  });
});
