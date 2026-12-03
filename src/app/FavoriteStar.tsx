type Props = { favorite: boolean; onToggle: () => void; label?: string; className?: string };

export function FavoriteStar({ favorite, onToggle, label = 'Favorito', className = '' }: Props) {
  return <button type="button" className={`favorite-star ${favorite ? 'is-favorite' : ''} ${className}`.trim()} role="checkbox" aria-checked={favorite} aria-label={`${favorite ? 'Remover dos' : 'Adicionar aos'} favoritos${label ? `: ${label}` : ''}`} title={favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'} onClick={onToggle}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.8 2.82 5.72 6.31.92-4.57 4.46 1.08 6.28L12 17.22l-5.64 2.96 1.08-6.28-4.57-4.46 6.31-.92L12 2.8Z" /></svg></button>;
}

const KEY = 'bmd.favorite-monsters';
export function readFavoriteMonsterIds(): string[] {
  try { const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []; }
  catch { return []; }
}
export function writeFavoriteMonsterIds(ids: string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* favorites remain active for this session */ }
}
