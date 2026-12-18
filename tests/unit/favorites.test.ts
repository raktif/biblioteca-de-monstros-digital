// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
const nativeFavorites = vi.hoisted(() => ({ active: false, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => nativeFavorites.active, invoke: nativeFavorites.invoke }));
import { favoriteStore, readFavoriteMonsterIds, removeFavoritesAfterDelete, writeFavoriteMonsterIds } from '../../src/core/preferences/favorites';

afterEach(() => { localStorage.removeItem('bmd.favorite-monsters'); nativeFavorites.active = false; nativeFavorites.invoke.mockReset(); });

describe('limpeza de favoritos após exclusão permanente', () => {
  it.each([
    ['monstro', ['monster-1']],
    ['biblioteca', ['monster-1', 'monster-2']],
  ] as const)('remove somente os favoritos da exclusão de %s depois do sucesso', async (_kind, deletedIds) => {
    writeFavoriteMonsterIds(['monster-1', 'monster-2', 'other-library-monster']);
    let deletionCompleted = false;

    const remaining = await removeFavoritesAfterDelete(deletedIds, async () => {
      expect(readFavoriteMonsterIds()).toEqual(['monster-1', 'monster-2', 'other-library-monster']);
      deletionCompleted = true;
    });

    expect(deletionCompleted).toBe(true);
    expect(remaining).toEqual(deletedIds.length === 1
      ? ['monster-2', 'other-library-monster']
      : ['other-library-monster']);
    expect(readFavoriteMonsterIds()).toEqual(remaining);
  });

  it.each([
    ['monstro', ['monster-1']],
    ['biblioteca', ['monster-1', 'monster-2']],
  ] as const)('preserva favoritos se a exclusão de %s falhar', async (_kind, deletedIds) => {
    writeFavoriteMonsterIds(['monster-1', 'monster-2', 'other-library-monster']);

    await expect(removeFavoritesAfterDelete(deletedIds, async () => { throw new Error('DELETE_FAILED'); }))
      .rejects.toThrow('DELETE_FAILED');

    expect(readFavoriteMonsterIds()).toEqual(['monster-1', 'monster-2', 'other-library-monster']);
    expect(favoriteStore.list()).toEqual(['monster-1', 'monster-2', 'other-library-monster']);
  });
});

describe('native favorites migration', () => {
  it('removes the old key only after SQLite import succeeds', async () => {
    nativeFavorites.active = true;
    localStorage.setItem('bmd.favorite-monsters', JSON.stringify(['monster-1', 'monster-2']));
    nativeFavorites.invoke.mockImplementation(async (command: string) => {
      if (command === 'favorite_legacy_migration_needed') return true;
      if (command === 'favorite_import_legacy') {
        expect(localStorage.getItem('bmd.favorite-monsters')).not.toBeNull();
        return ['monster-1', 'monster-2'];
      }
      throw new Error(`Unexpected native command: ${command}`);
    });
    const { initializeFavorites } = await import('../../src/core/preferences/favorites');
    await expect(initializeFavorites()).resolves.toEqual(['monster-1', 'monster-2']);
    expect(localStorage.getItem('bmd.favorite-monsters')).toBeNull();
    expect(nativeFavorites.invoke).toHaveBeenCalledWith('favorite_import_legacy', { monsterIds: ['monster-1', 'monster-2'] });
  });

  it('keeps the old key when native import fails', async () => {
    nativeFavorites.active = true;
    localStorage.setItem('bmd.favorite-monsters', JSON.stringify(['monster-1']));
    nativeFavorites.invoke.mockImplementation(async (command: string) => {
      if (command === 'favorite_legacy_migration_needed') return true;
      if (command === 'favorite_import_legacy') throw new Error('FAVORITES_MIGRATION_FAILED');
      throw new Error(`Unexpected native command: ${command}`);
    });
    const { initializeFavorites } = await import('../../src/core/preferences/favorites');
    await expect(initializeFavorites()).rejects.toThrow('FAVORITES_MIGRATION_FAILED');
    expect(localStorage.getItem('bmd.favorite-monsters')).toBe(JSON.stringify(['monster-1']));
  });

  it('uses SQLite only after the migration marker is set', async () => {
    nativeFavorites.active = true;
    localStorage.setItem('bmd.favorite-monsters', JSON.stringify(['stale-local-favorite']));
    nativeFavorites.invoke.mockImplementation(async (command: string) => {
      if (command === 'favorite_legacy_migration_needed') return false;
      if (command === 'favorite_list') return ['native-favorite'];
      throw new Error(`Unexpected native command: ${command}`);
    });
    const { initializeFavorites } = await import('../../src/core/preferences/favorites');
    await expect(initializeFavorites()).resolves.toEqual(['native-favorite']);
    expect(nativeFavorites.invoke).not.toHaveBeenCalledWith('favorite_import_legacy', expect.anything());
  });
});
