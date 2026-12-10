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
    expect(stat('PV máximo')).toBe('50');
    expect(stat('Crise')).toBe('25');
    expect(stat('PM máximo')).toBe('45');
    expect(stat('DEF efetiva')).toBe('10');
    expect(stat('DEF.M efetiva')).toBe('6');
    expect(screen.getByRole('button', { name: 'Fogo — Vulnerável' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Veneno — Imune' })).toBeTruthy();
    expect(screen.getByText(/Punho de latão/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ampliar imagem/ })).toBeNull();
    expect(screen.getByText(/Traços registrados:/)).toBeTruthy();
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
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fechar imagem' }));
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fechar imagem' }));
    expect(document.querySelector('.image-viewer img')?.getAttribute('alt')).toBe(`Imagem ampliada de ${monster.name}`);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: `Imagem de ${monster.name}` })).toBeNull();
    expect(document.activeElement).toBe(thumbnail);
  });

  it('records the current treatment of a populated spell and long description', () => {
    const document = structuredClone(monster);
    document.description = 'Descrição extensa de referência. '.repeat(20);
    document.spells = [{ name: 'Raio ígneo', cost: { kind: 'perTarget', value: 3 }, text: 'Atinge cada alvo.' }];
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    expect(screen.getByText('Feitiços')).toBeTruthy();
    expect(screen.getAllByRole('listitem').some((item) => /Raio ígneo.*Custo por alvo: 3 PM/.test(item.textContent ?? ''))).toBe(true);
    expect(screen.getByText('Descrição')).toBeTruthy();
    expect(screen.getAllByText(/Descrição extensa de referência/).length).toBeGreaterThan(0);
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

  it('renders nine affinity cells with permanent abbreviations and accessible full labels', () => {
    render(<FabulaUltimaViewer {...viewerProps()} />);
    const affinityButtons = screen.getAllByRole('button').filter((button) => /^(Físico|Ar|Raio|Trevas|Terra|Fogo|Gelo|Luz|Veneno) — /.test(button.getAttribute('aria-label') ?? ''));
    expect(affinityButtons).toHaveLength(9);
    expect(affinityButtons.map((button) => button.getAttribute('aria-label')?.split(' — ')[0])).toEqual(['Físico', 'Ar', 'Raio', 'Trevas', 'Terra', 'Fogo', 'Gelo', 'Luz', 'Veneno']);
    expect(affinityButtons.find((button) => button.getAttribute('aria-label') === 'Fogo — Vulnerável')?.textContent).toContain('VU');
    expect(affinityButtons.find((button) => button.getAttribute('aria-label') === 'Veneno — Imune')?.textContent).toContain('IM');
    expect(affinityButtons.find((button) => button.getAttribute('aria-label') === 'Ar — Neutro')?.textContent).toContain('·');
  });

  it('orders populated game sections and keeps full rule text while hiding empty sections', () => {
    const document = structuredClone(monster);
    document.attacks[0]!.text = 'Efeito integral sem fórmula inferida.';
    document.spells = [{ name: 'Brado de Guerra', cost: { kind: 'fixed', value: 10 }, text: 'O efeito integral continua legível.' }];
    document.actions = [{ name: 'Alvo na mira', text: 'Ação descrita pela fonte.' }];
    document.phases = [{ name: 'Fase única', trigger: null, changes: null, text: 'Regra da fase preservada.' }];
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    const sectionHeadings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(sectionHeadings).toEqual(['Afinidades', 'Ataques básicos', 'Feitiços', 'Outras ações', 'Traços e poderes registrados', 'Equipamento', 'Notas de uso', 'Fases e regras']);
    expect(screen.getByText('Efeito integral sem fórmula inferida.')).toBeTruthy();
    expect(screen.getByText('O efeito integral continua legível.')).toBeTruthy();
    expect(screen.getByText('Ação descrita pela fonte.')).toBeTruthy();
    expect(screen.getByText('Regra da fase preservada.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Descrição' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Imunidades condicionais' })).toBeNull();
  });

  it('keeps equipment play details visible and catalog diagnostics inside collapsed technical data', () => {
    const document = structuredClone(monster);
    document.equipment[0] = { ...document.equipment[0]!, itemCode: 'missing.catalog.item', name: 'Armadura preservada', notes: 'Bônus de defesa registrado.' };
    render(<FabulaUltimaViewer {...viewerProps(document)} />);

    const equipment = screen.getByRole('heading', { name: 'Equipamento' }).parentElement;
    expect(equipment?.textContent).toContain('Armadura preservada');
    expect(equipment?.textContent).toContain('Bônus de defesa registrado.');
    expect(equipment?.textContent).not.toContain('missing.catalog.item');
    const technical = screen.getByText('Dados técnicos e composição dos cálculos').closest('details') as HTMLDetailsElement;
    expect(technical.open).toBe(false);
    fireEvent.click(screen.getByText('Dados técnicos e composição dos cálculos'));
    expect(within(technical).getByText(/missing.catalog.item/)).toBeTruthy();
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
