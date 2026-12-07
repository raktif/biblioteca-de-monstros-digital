import { invoke, isTauri } from '@tauri-apps/api/core';

const FAVORITES_KEY = 'bmd.favorite-monsters';

export interface FavoriteStore {
  list(): readonly string[];
  isFavorite(monsterId: string): boolean;
  setFavorite(monsterId: string, favorite: boolean): readonly string[];
  removeMany(monsterIds: readonly string[]): readonly string[];
}

function browserStorage(): Storage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

export function readFavoriteMonsterIds(): string[] {
  try {
    const value: unknown = JSON.parse(browserStorage()?.getItem(FAVORITES_KEY) ?? '[]');
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : [];
  } catch { return []; }
}

export function writeFavoriteMonsterIds(ids: readonly string[]): void {
  try { browserStorage()?.setItem(FAVORITES_KEY, JSON.stringify([...new Set(ids)])); }
  catch { /* favorites remain active for this session */ }
}

function parseLegacyFavorites(): string[] {
  const stored = browserStorage()?.getItem(FAVORITES_KEY);
  if (stored === null || stored === undefined) return [];
  let value: unknown;
  try { value = JSON.parse(stored); }
  catch { throw { code: 'FAVORITES_MIGRATION_INVALID', message: 'A lista antiga de favoritos não pôde ser lida.' }; }
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
    throw { code: 'FAVORITES_MIGRATION_INVALID', message: 'A lista antiga de favoritos tem um formato inválido.' };
  }
  return [...new Set(value)];
}

export async function initializeFavorites(): Promise<string[]> {
  if (!isTauri()) return readFavoriteMonsterIds();
  const migrationNeeded = await invoke<boolean>('favorite_legacy_migration_needed');
  if (migrationNeeded) {
    const legacyIds = parseLegacyFavorites();
    const migrated = await invoke<string[]>('favorite_import_legacy', { monsterIds: legacyIds });
    try { browserStorage()?.removeItem(FAVORITES_KEY); } catch { /* native marker prevents a stale re-import */ }
    return migrated;
  }
  return invoke<string[]>('favorite_list');
}

export async function setFavoriteStatus(monsterId: string, favorite: boolean): Promise<string[]> {
  if (isTauri()) return invoke<string[]>('favorite_set', { monsterId, favorite });
  return [...favoriteStore.setFavorite(monsterId, favorite)];
}

export const favoriteStore: FavoriteStore = {
  list: readFavoriteMonsterIds,
  isFavorite: (monsterId) => readFavoriteMonsterIds().includes(monsterId),
  setFavorite(monsterId, favorite) {
    const current = readFavoriteMonsterIds();
    const next = favorite ? [...new Set([...current, monsterId])] : current.filter((id) => id !== monsterId);
    writeFavoriteMonsterIds(next);
    return next;
  },
  removeMany(monsterIds) {
    const removed = new Set(monsterIds);
    const next = readFavoriteMonsterIds().filter((id) => !removed.has(id));
    writeFavoriteMonsterIds(next);
    return next;
  },
};

export async function removeFavoritesAfterDelete(monsterIds: readonly string[], deleteOperation: () => Promise<unknown>, store: FavoriteStore = favoriteStore): Promise<readonly string[]> {
  await deleteOperation();
  if (isTauri()) return invoke<string[]>('favorite_list');
  return store.removeMany(monsterIds);
}
