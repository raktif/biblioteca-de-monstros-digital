import { useEffect, useMemo, useRef, useState } from 'react';
import type { MonsterListQuery, MonsterStatus, MonsterSummary } from '../infrastructure/monsters';
import type { FacetDefinition } from '../core/systems/system-module';
import { readLibraryViewPreferences, writeLibraryViewPreferences, type LibraryViewPreferences } from '../core/preferences/app-preferences';
import { FavoriteStar } from '../core/components/FavoriteStar';

function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/gu, ' ');
}

type PicklistProps = { label: string; options: FacetDefinition['options']; selected: string[]; selection: FacetDefinition['selection']; onChange: (selected: string[]) => void };

function Picklist({ label, options, selected, selection, onChange }: PicklistProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  function toggle(value: string) {
    if (selection === 'single') onChange(selected.includes(value) ? [] : [value]);
    else onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  }
  const summary = selected.length ? `${selected.length} selecionado${selected.length === 1 ? '' : 's'}` : 'Todos';
  return <div className="filter-picklist" ref={root}>
    <button type="button" className="filter-picklist-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${summary}`} onClick={() => setOpen((value) => !value)}><span>{summary}</span><span aria-hidden="true">⌄</span></button>
    {open && <div className="filter-picklist-menu" role="listbox" aria-label={label} aria-multiselectable={selection === 'multi'}>
      {options.map((option) => <button type="button" role="option" aria-selected={selected.includes(option.value)} className={selected.includes(option.value) ? 'filter-picklist-option selected' : 'filter-picklist-option'} key={option.value} onClick={() => toggle(option.value)}><span className={selected.includes(option.value) ? 'filter-picklist-check checked' : 'filter-picklist-check'} aria-hidden="true">{selected.includes(option.value) ? '✓' : ''}</span>{option.label}</button>)}
      {selected.length > 0 && <button type="button" className="filter-picklist-clear" onClick={() => onChange([])}>Limpar seleção</button>}
    </div>}
  </div>;
}

export type MonsterFacetFilters = Readonly<Record<string, readonly string[]>>;

export function filterMonsterRows(rows: MonsterSummary[], query: string, filters: MonsterFacetFilters, facets: readonly FacetDefinition[], sortDirection: 'asc' | 'desc', favoritesOnly = false, favoriteIds: string[] = []): MonsterSummary[] {
  const needle = normalize(query);
  return [...rows].filter((row) => (!needle || normalize(row.name).includes(needle))
    && Object.entries(filters).every(([key, values]) => {
      if (values.length === 0) return true;
      const definition = facets.find((facet) => facet.key === key);
      return !definition || values.some((value) => definition.valuesFromSummary(row).includes(value));
    })
    && (!favoritesOnly || favoriteIds.includes(row.id)))
    .sort((a, b) => {
      const byName = normalize(a.name).localeCompare(normalize(b.name), 'pt-BR');
      const tie = a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
      return byName ? byName * (sortDirection === 'asc' ? 1 : -1) : tie;
    });
}

interface Props {
  libraryId: string;
  facets: readonly FacetDefinition[];
  rows: MonsterSummary[];
  status: MonsterStatus;
  onOpen: (row: MonsterSummary) => void;
  onRestore: (row: MonsterSummary) => void;
  onDelete: (row: MonsterSummary) => void;
  onRemove: (row: MonsterSummary) => void;
  onExport: (row: MonsterSummary) => void;
  favoriteIds: string[];
  onToggleFavorite: (row: MonsterSummary) => void;
  total?: number;
  onQueryChange?: (query: MonsterListQuery) => void;
}

export function MonsterBrowser({ libraryId, facets, rows, status, onOpen, onRestore, onDelete, onRemove, onExport, favoriteIds, onToggleFavorite, total = rows.length, onQueryChange }: Props) {
  const [preferences, setPreferences] = useState<LibraryViewPreferences>(() => readLibraryViewPreferences(libraryId));
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => { setPreferences(readLibraryViewPreferences(libraryId)); setSearchInput(''); setQuery(''); setFilters({}); setFavoritesOnly(false); setPage(0); }, [libraryId]);
  useEffect(() => { const timer = window.setTimeout(() => setQuery(searchInput), 250); return () => window.clearTimeout(timer); }, [searchInput]);
  useEffect(() => { writeLibraryViewPreferences(libraryId, preferences); }, [libraryId, preferences]);
  useEffect(() => {
    if (!onQueryChange) return;
    onQueryChange({ libraryId, status, search: query, facets: filters, favoriteOnly: favoritesOnly, sortDirection: preferences.sortDirection, page, pageSize: 100 });
  }, [onQueryChange, libraryId, status, query, filters, favoritesOnly, preferences.sortDirection, page, favoriteIds]);

  const filtered = useMemo(() => onQueryChange ? rows : filterMonsterRows(rows, query, filters, facets, preferences.sortDirection, favoritesOnly, favoriteIds), [onQueryChange, rows, query, filters, facets, preferences.sortDirection, favoritesOnly, favoriteIds]);
  const pageSize = 100;
  const resultCount = onQueryChange ? total : filtered.length;
  const pageCount = Math.ceil(resultCount / pageSize);
  const visible = onQueryChange ? rows : filtered.slice(page * pageSize, (page + 1) * pageSize);
  const clearFilters = () => { setSearchInput(''); setQuery(''); setFilters({}); setFavoritesOnly(false); setPage(0); };
  const updateFacet = (key: string, values: string[]) => { setFilters((current) => ({ ...current, [key]: values })); setPage(0); };
  const hasFacetFilters = Object.values(filters).some((values) => values.length > 0);

  return <section aria-label="Pesquisa e listagem de monstros">
    <div className="monster-browser-controls">
      <button type="button" className={`favorite-filter ${favoritesOnly ? 'selected' : ''}`} role="checkbox" aria-checked={favoritesOnly} aria-label="Mostrar somente favoritos" title="Mostrar somente favoritos" onClick={() => { setFavoritesOnly((value) => !value); setPage(0); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.8 2.82 5.72 6.31.92-4.57 4.46 1.08 6.28L12 17.22l-5.64 2.96 1.08-6.28-4.57-4.46 6.31-.92L12 2.8Z" /></svg></button>
      <label>Buscar por nome<input type="search" value={searchInput} onChange={(event) => { setSearchInput(event.target.value); setPage(0); }} placeholder="Ex.: dragão" /></label>
      {facets.map((facet) => <label key={facet.key}>{facet.label} <Picklist label={facet.label} options={facet.options} selection={facet.selection} selected={filters[facet.key] ?? []} onChange={(values) => updateFacet(facet.key, values)} /></label>)}
      <label>Ordenação <select value={preferences.sortDirection} onChange={(event) => setPreferences((old) => ({ ...old, sortDirection: event.target.value as 'asc' | 'desc' }))}><option value="asc">Nome: A a Z</option><option value="desc">Nome: Z a A</option></select></label>
      <label>Visualização <select value={preferences.viewMode} onChange={(event) => setPreferences((old) => ({ ...old, viewMode: event.target.value as 'list' | 'grid' }))}><option value="list">Lista</option><option value="grid">Grade</option></select></label>
      <button className="secondary-button" onClick={clearFilters} disabled={!searchInput && !hasFacetFilters && !favoritesOnly}>Limpar filtros</button>
    </div>
    <p className="browser-result-count" aria-live="polite">{resultCount} {resultCount === 1 ? 'monstro encontrado' : 'monstros encontrados'}</p>
    {resultCount === 0 ? <div className="coming-panel"><h2>{rows.length === 0 && !query && !hasFacetFilters && !favoritesOnly ? (status === 'trashed' ? 'A lixeira está vazia' : status === 'archived' ? 'Nenhum monstro arquivado' : 'Nenhum monstro cadastrado') : 'Nenhum resultado para a pesquisa'}</h2><p>{query || hasFacetFilters || favoritesOnly ? 'Altere ou limpe os filtros para ver outros monstros.' : 'Os monstros desta seção aparecerão aqui.'}</p></div> : <div className={preferences.viewMode === 'grid' ? 'monster-browser-grid' : 'monster-list'}>
      {visible.map((item) => <article className={preferences.viewMode === 'grid' ? 'monster-grid-card' : 'monster-list-row'} key={item.id}>
        {status !== 'trashed' && preferences.viewMode === 'list' && <FavoriteStar favorite={favoriteIds.includes(item.id)} onToggle={() => onToggleFavorite(item)} label={item.name} />}
        <button className="monster-summary-open" onClick={() => status !== 'trashed' && onOpen(item)} disabled={status === 'trashed'}><span className="mini-cover">{item.imageDataUrl ? <img src={item.imageDataUrl} alt="" loading="lazy" /> : '♧'}</span><span className="monster-summary-copy"><strong>{item.name}</strong><small>{item.secondaryLabel || facets.flatMap((facet) => facet.valuesFromSummary(item).slice(0, 1).map((value) => facet.options.find((option) => option.value === value)?.label ?? value)).slice(0, 2).join(' · ') || 'Sem classificação'}</small></span></button>
        {status !== 'trashed' && preferences.viewMode === 'grid' && <FavoriteStar favorite={favoriteIds.includes(item.id)} onToggle={() => onToggleFavorite(item)} label={item.name} className="grid-favorite" />}
        {status === 'trashed' ? <div className="monster-row-actions"><button className="secondary-button" onClick={() => onRestore(item)}>Restaurar</button><button className="danger-button" onClick={() => onDelete(item)}>Excluir definitivamente</button></div> : <div className="monster-row-actions"><button className="secondary-button portable-action" onClick={() => onExport(item)} aria-label={`Exportar ${item.name}`}><span aria-hidden="true">↥</span> Exportar</button><button className="secondary-button" onClick={() => onRemove(item)}>Remover</button></div>}
      </article>)}
    </div>}
    {pageCount > 1 && <nav className="browser-pagination" aria-label="Páginas da listagem"><button className="secondary-button" disabled={page === 0} onClick={() => { setPage((old) => Math.max(0, old - 1)); document.querySelector('.monster-browser-controls')?.scrollIntoView({ block: 'nearest' }); }}>Anterior</button><span>Página {page + 1} de {pageCount}</span><button className="secondary-button" disabled={page + 1 >= pageCount} onClick={() => { setPage((old) => Math.min(pageCount - 1, old + 1)); document.querySelector('.monster-browser-controls')?.scrollIntoView({ block: 'nearest' }); }}>Próxima</button></nav>}
  </section>;
}

export { normalize as normalizeMonsterSearch };
