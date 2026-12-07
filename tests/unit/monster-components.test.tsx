// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import add2eFixture from '../../systems/add2e/fixtures/valid-monster.json';
import shadowlordsFixture from '../../systems/shadowlords3e/fixtures/valid-monster.json';
import { MonsterBrowser } from '../../src/app/MonsterBrowser';
import { MonsterSheet } from '../../systems/add2e/web/ui/MonsterSheet';
import { ShadowlordsMonsterSheet } from '../../systems/shadowlords3e/web/ui/MonsterSheet';
import { readFavoriteMonsterIds, writeFavoriteMonsterIds } from '../../src/core/preferences/favorites';
import { FavoriteStar } from '../../src/core/components/FavoriteStar';
import { systemModule as add2eModule } from '../../systems/add2e/web';
import { systemModule as shadowlordsModule } from '../../systems/shadowlords3e/web';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import type { MonsterRecord, MonsterSummary } from '../../src/infrastructure/monsters';

function summary(id: string, name: string, terrains: string[], activityPeriods: string[]): MonsterSummary {
  return {
    id, libraryId: 'library-1', name, secondaryLabel: null, status: 'active', imageDataUrl: null,
    updatedAt: '2026-12-01T12:00:00Z', createdAt: '2026-11-01T12:00:00Z', rowVersion: 1,
    facets: { terrain: terrains, activity_period: activityPeriods }, favorite: false,
  };
}

const viewerActions = {
  onClose: vi.fn(), onEdit: vi.fn(), onArchive: vi.fn(), onTrash: vi.fn(), onExport: vi.fn(),
};

afterEach(() => cleanup());

describe('regressão de componentes do bestiário', () => {
  it('persiste os favoritos salvos no armazenamento local', () => {
    localStorage.removeItem('bmd.favorite-monsters');
    writeFavoriteMonsterIds(['monster-1', 'monster-2']);
    expect(readFavoriteMonsterIds()).toEqual(['monster-1', 'monster-2']);
  });

  it.each([
    ['AD&D', 'add2e', 'lista', 'list'],
    ['AD&D', 'add2e', 'grade', 'grid'],
    ['Shadowlords', 'shadowlords3e', 'lista', 'list'],
    ['Shadowlords', 'shadowlords3e', 'grade', 'grid'],
  ] as const)('marca e remove favoritos na lista/grade de %s (%s)', async (_system, systemCode, _label, viewMode) => {
    const user = userEvent.setup();
    const onToggleFavorite = vi.fn();
    const row = summary('monster-1', 'Bugbear', ['underground'], ['night']);
    localStorage.setItem('bmd.library-view.library-1', JSON.stringify({ viewMode, sortDirection: 'asc' }));
    const { unmount } = render(<MonsterBrowser
      libraryId="library-1" facets={(systemCode === 'add2e' ? add2eModule : shadowlordsModule).facets} rows={[row]} status="active" favoriteIds={[]}
      onToggleFavorite={onToggleFavorite} onOpen={vi.fn()} onRestore={vi.fn()} onDelete={vi.fn()}
      onRemove={vi.fn()} onExport={vi.fn()}
    />);

    const add = screen.getByRole('checkbox', { name: 'Adicionar aos favoritos: Bugbear' });
    await user.click(add);
    expect(onToggleFavorite).toHaveBeenCalledWith(row);

    unmount();
    render(<MonsterBrowser
      libraryId="library-1" facets={(systemCode === 'add2e' ? add2eModule : shadowlordsModule).facets} rows={[row]} status="active" favoriteIds={['monster-1']}
      onToggleFavorite={onToggleFavorite} onOpen={vi.fn()} onRestore={vi.fn()} onDelete={vi.fn()}
      onRemove={vi.fn()} onExport={vi.fn()}
    />);
    await user.click(screen.getByRole('checkbox', { name: 'Mostrar somente favoritos' }));
    expect(screen.getByText('Bugbear')).toBeTruthy();
    const remove = screen.getByRole('checkbox', { name: 'Remover dos favoritos: Bugbear' });
    await user.click(remove);
    expect(onToggleFavorite).toHaveBeenCalledTimes(2);
  });

  it('combina favorito com terreno e período de atividade', async () => {
    const user = userEvent.setup();
    const rows = [
      summary('fav-match', 'Dragão azul', ['deserts'], ['night']),
      summary('not-fav', 'Dragão vermelho', ['deserts'], ['night']),
      summary('wrong-terrain', 'Dragão verde', ['forest'], ['night']),
      summary('wrong-period', 'Dragão branco', ['deserts'], ['day']),
    ];
    render(<MonsterBrowser
      libraryId="library-2" facets={shadowlordsModule.facets} rows={rows} status="active" favoriteIds={['fav-match']}
      onToggleFavorite={vi.fn()} onOpen={vi.fn()} onRestore={vi.fn()} onDelete={vi.fn()}
      onRemove={vi.fn()} onExport={vi.fn()}
    />);
    await user.click(screen.getByRole('button', { name: 'Terreno: Todos' }));
    await user.click(screen.getByRole('option', { name: 'Desertos' }));
    await user.click(screen.getByRole('button', { name: 'Período de atividade: Todos' }));
    await user.click(screen.getByRole('option', { name: 'Noturno' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mostrar somente favoritos' }));
    expect(screen.getByText((_, element) => element?.textContent?.replace(/\s+/g, ' ').trim() === '1 monstro encontrado')).toBeTruthy();
    expect(screen.getByText('Dragão azul')).toBeTruthy();
    expect(screen.queryByText('Dragão vermelho')).toBeNull();
    expect(screen.queryByText('Dragão verde')).toBeNull();
    expect(screen.queryByText('Dragão branco')).toBeNull();
  });

  it.each([
    ['AD&D', add2eFixture as Add2EMonster, MonsterSheet],
    ['Shadowlords', shadowlordsFixture as ShadowlordsMonster, ShadowlordsMonsterSheet],
  ] as const)('marca e remove favorito na ficha de %s', async (_system, document, Sheet) => {
    const user = userEvent.setup();
    const onToggleFavorite = vi.fn();
    const record = { document, imageDataUrl: null } as MonsterRecord;
    const { rerender } = render(<Sheet record={record as never} titleAccessory={<FavoriteStar favorite={false} onToggle={onToggleFavorite} label={document.name} />} {...viewerActions} />);
    const add = screen.getByRole('checkbox', { name: `Adicionar aos favoritos: ${document.name}` });
    await user.click(add);
    expect(onToggleFavorite).toHaveBeenCalledOnce();
    rerender(<Sheet record={record as never} titleAccessory={<FavoriteStar favorite onToggle={onToggleFavorite} label={document.name} />} {...viewerActions} />);
    await user.click(screen.getByRole('checkbox', { name: `Remover dos favoritos: ${document.name}` }));
    expect(onToggleFavorite).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('exibe detalhe específico da variante Shadowlords sem repetir campos comuns', async () => {
    const user = userEvent.setup();
    const document = structuredClone(shadowlordsFixture) as ShadowlordsMonster;
    const primary = document.profiles[0];
    const variant = structuredClone(primary);
    variant.id = '7d727257-3a8f-4e43-bdc1-8f4f0c1c6210';
    variant.label = 'Variante das ruínas';
    variant.isPrimary = false;
    variant.kind = 'variant';
    variant.statistics.attacks[0].name = 'Garra das ruínas';
    document.profiles.push(variant);
    const record = { document, imageDataUrl: null } as MonsterRecord;

    render(<ShadowlordsMonsterSheet record={record as never} titleAccessory={<span />} {...viewerActions} />);
    await user.click(screen.getByRole('button', { name: /Variante das ruínas/ }));
    const dialog = screen.getByRole('dialog', { name: /Variante das ruínas/ });
    expect(dialog.textContent).toContain('Garra das ruínas');
    expect(dialog.textContent).not.toContain('Terrenos');
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog', { name: /Variante das ruínas/ })).toBeNull();
  });

  it('persiste a preferência de visualização lista/grade por biblioteca', async () => {
    const user = userEvent.setup();
    const row = summary('monster-1', 'Bugbear', ['underground'], ['night']);
    render(<MonsterBrowser
      libraryId="library-preference" facets={add2eModule.facets} rows={[row]} status="active" favoriteIds={[]}
      onToggleFavorite={vi.fn()} onOpen={vi.fn()} onRestore={vi.fn()} onDelete={vi.fn()}
      onRemove={vi.fn()} onExport={vi.fn()}
    />);
    const view = screen.getByLabelText('Visualização');
    await user.selectOptions(view, 'grid');
    expect(localStorage.getItem('bmd.library-view.library-preference')).toBe(JSON.stringify({ viewMode: 'grid', sortDirection: 'asc' }));
  });
});
