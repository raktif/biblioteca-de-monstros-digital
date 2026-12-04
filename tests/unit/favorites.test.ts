// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { favoriteStore, readFavoriteMonsterIds, removeFavoritesAfterDelete, writeFavoriteMonsterIds } from '../../src/core/preferences/favorites';

afterEach(() => localStorage.removeItem('bmd.favorite-monsters'));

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
