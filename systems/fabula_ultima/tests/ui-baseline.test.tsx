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

describe('Fábula Última Viewer P0.1 presentation', () => {
  it('shows the no-image identity and core combat values in the first section', () => {
    render(<FabulaUltimaViewer {...viewerProps()} />);

    expect(screen.getByRole('heading', { name: monster.name })).toBeTruthy();
    const stat = (label: string) => screen.getByText(label, { exact: true }).nextElementSibling?.textContent;
    expect(stat('DES')).toBe('d6');
    expect(stat('AST')).toBe('d6');
    expect(stat('VIG')).toBe('d8');
    expect(stat('VON')).toBe('d8');
    expect(stat('PV')).toBe('50');
    expect(stat('Crise')).toBe('25');
    expect(stat('PM máximo')).toBe('45');
    expect(stat('DEF efetiva')).toBe('10');
    expect(stat('DEF.M efetiva')).toBe('6');
    expect(screen.getByRole('button', { name: 'Fogo — Vulnerável' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Veneno — Imune' })).toBeTruthy();
    expect(screen.getByText(/Punho de latão/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ampliar imagem/ })).toBeNull();
    expect(screen.getByText(/Poderes registrados:/)).toBeTruthy();
  });

  it('places an image beside the summary and opens an accessible lightbox', () => {
    const imageDataUrl = 'data:image/png;base64,aW1hZ2U=';
    render(<FabulaUltimaViewer {...viewerProps(monster, imageDataUrl)} />);

    const thumbnail = screen.getByRole('button', { name: `Ampliar imagem de ${monster.name}` });
    expect(within(thumbnail).getByRole('img', { name: `Imagem de ${monster.name}` })).toBeTruthy();
    expect(thumbnail.className).toContain('fu-sheet-image');
    expect(thumbnail.parentElement?.className).toContain('has-image');
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();

    fireEvent.click(thumbnail);
    expect(screen.getByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeTruthy();
    expect(document.querySelector('.image-viewer-backdrop')?.parentElement).toBe(document.body);
    const imageDialog = screen.getByRole('dialog', { name: `Imagem de ${monster.name}` });
    expect(screen.queryByRole('button', { name: 'Fechar imagem' })).toBeNull();
    expect(document.activeElement).toBe(imageDialog);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(imageDialog);
    const enlargedImage = document.querySelector('.image-viewer img') as HTMLImageElement;
    expect(enlargedImage.getAttribute('alt')).toBe(`Imagem ampliada de ${monster.name}`);
    fireEvent.click(enlargedImage);
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();
    expect(document.activeElement).toBe(thumbnail);
    fireEvent.click(thumbnail);
    fireEvent.click(document.querySelector('.image-viewer')!);
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();
    fireEvent.click(thumbnail);
    fireEvent.click(document.querySelector('.image-viewer-backdrop')!);
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();
  });

  it('shows traits and long description beneath the identity without a separate description section', () => {
    const document = structuredClone(monster);
    document.traitSummary = 'Forte, protetor e curioso';
    document.description = 'Descrição extensa de referência. '.repeat(20);
    document.spells = [{ name: 'Raio ígneo', cost: { kind: 'perTarget', value: 3 }, text: 'Atinge cada alvo.' }];
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    expect(screen.getByText('Feitiços')).toBeTruthy();
    expect(screen.getAllByRole('listitem').some((item) => /Raio ígneo.*Custo por alvo: 3 PM/.test(item.textContent ?? ''))).toBe(true);
    expect(screen.getByText('Traços:', { selector: 'strong' })).toBeTruthy();
    expect(screen.getAllByText('Descrição:', { selector: 'strong' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Descrição' })).toBeNull();
    expect(screen.getByText('Traços:', { selector: 'strong' }).parentElement?.textContent).toContain('Forte, protetor e curioso');
    expect(screen.getAllByText(/Descrição extensa de referência/).length).toBeGreaterThan(0);
  });

  it('does not show technical source metadata in the monster sheet', () => {
    const document = structuredClone(monster);
    document.sourceMetadata = { sourceFormat: 'fultimator-json', adapterVersion: 1, unmapped: [{ path: '/spells', rawJson: '[{"name":"Feiti\u00e7o legado"}]' }] };
    render(<FabulaUltimaViewer {...viewerProps(document)} />);
    expect(screen.queryByText('Dados externos preservados sem interpreta\u00e7\u00e3o')).toBeNull();
    expect(globalThis.document.body.textContent).not.toContain('/spells');
  });

  it('uses the official Fabula Ultima glyph font for all nine damage affinities', () => {
    render(<FabulaUltimaViewer {...viewerProps()} />);
    expect(document.querySelector('.fu-primary-stat-ribbon')?.children).toHaveLength(7);
    expect(document.querySelectorAll('.fu-vitals-stat dt')).toHaveLength(2);
    expect(document.querySelector('.fu-secondary-stat-ribbon')?.children).toHaveLength(2);
    expect(document.querySelectorAll('.fu-secondary-stat')).toHaveLength(5);
    expect(screen.queryByRole('heading', { name: 'Afinidades' })).toBeNull();
    const affinities = screen.getAllByRole('button').filter((button) => /^(F\u00edsico|Ar|Raio|Trevas|Terra|Fogo|Gelo|Luz|Veneno) \u2014 /.test(button.getAttribute('aria-label') ?? ''));
    expect(affinities).toHaveLength(9);
    expect(affinities.map((button) => button.querySelector('.fu-affinity-icon')?.textContent)).toEqual(['p', 'a', 'b', 'd', 'e', 'f', 'i', 'l', 't']);
    expect(affinities[0]?.querySelector('.fu-affinity-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(affinities[0]?.getAttribute('title')).toBe('F\u00edsico \u2014 Neutro');
  });

  it('orders populated game sections and keeps full rule text while hiding empty sections', () => {
    const document = structuredClone(monster);
    document.attacks[0]!.text = 'Efeito integral sem fórmula inferida.';
    document.spells = [{ name: 'Brado de Guerra', cost: { kind: 'fixed', value: 10 }, text: 'O efeito integral continua legível.' }];
    document.actions = [{ name: 'Alvo na mira', text: 'Ação descrita pela fonte.' }];
    document.phases = [{ name: 'Fase única', trigger: null, changes: null, text: 'Regra da fase preservada.' }];
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    const sectionHeadings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(sectionHeadings).toEqual(['Ataques', 'Feitiços', 'Outras ações', 'Poderes (1)', 'Equipamento', 'Notas', 'Referências', 'Fases']);
    expect(screen.queryByRole('heading', { name: 'Afinidades' })).toBeNull();
    expect(globalThis.document.body.textContent).toContain('Efeito integral sem');
    expect(globalThis.document.body.textContent).toContain('O efeito integral continua');
    expect(screen.getByText('Ação descrita pela fonte.')).toBeTruthy();
    expect(screen.getByText('Regra da fase preservada.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Descrição' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Imunidades condicionais' })).toBeNull();
  });

  it('keeps equipment play details visible without showing technical diagnostics on the sheet', () => {
    const document = structuredClone(monster);
    document.equipment[0] = { ...document.equipment[0]!, itemCode: 'missing.catalog.item', name: 'Armadura preservada', notes: 'Bônus de defesa registrado.' };
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    const equipment = screen.getByRole('heading', { name: 'Equipamento' }).parentElement;
    expect(equipment?.textContent).toContain('Armadura preservada');
    expect(equipment?.textContent).toContain('Bônus de defesa registrado.');
    expect(equipment?.textContent).not.toContain('missing.catalog.item');
    expect(screen.queryByText('Dados técnicos e composição dos cálculos')).toBeNull();
    expect(globalThis.document.body.textContent).not.toContain('missing.catalog.item');
  });

  it('records current Editor draft submission and repeatable attack controls', () => {
    const onSave = vi.fn();
    render(<FabulaUltimaEditor initial={structuredClone(monster)} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Guardião editado' } });
    fireEvent.click(screen.getByText('Adicionar ataque'));
    expect(screen.getAllByLabelText('Nome do ataque')).toHaveLength(2);
    fireEvent.change(screen.getAllByLabelText('Nome do ataque')[1]!, { target: { value: 'Investida' } });
    const newAttack = screen.getAllByLabelText('Nome do ataque')[1]!.parentElement?.parentElement as HTMLElement;
    fireEvent.change(within(newAttack).getByLabelText('Alcance'), { target: { value: 'melee' } });
    fireEvent.change(within(newAttack).getByLabelText('Defesa-alvo'), { target: { value: 'defense' } });
    fireEvent.change(within(newAttack).getByLabelText('Tipo de dano'), { target: { value: 'physical' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ficha' }));

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ name: 'Guardião editado', attacks: [
      { name: 'Punho de latão' }, { name: 'Investida' },
    ] });
  });

  it('clears equipment links and custom fields immediately when the kind changes', () => {
    render(<FabulaUltimaEditor initial={structuredClone(monster)} initialImage={null} saving={false} serverError="" onCancel={vi.fn()} onSave={vi.fn()} />);
    const kind = screen.getByLabelText('Tipo de equipamento') as HTMLSelectElement;

    fireEvent.change(kind, { target: { value: 'weapon' } });
    expect(kind.value).toBe('weapon');
    expect((screen.getByLabelText('Item do catálogo de equipamento') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Nome do equipamento (personalizado)') as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText('Categoria da arma')).toBeTruthy();
    expect((screen.getByLabelText('Categoria da arma') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Empunhadura') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Observações') as HTMLTextAreaElement).value).toBe('');
  });
});
