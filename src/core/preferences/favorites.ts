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
  return store.removeMany(monsterIds);
}
