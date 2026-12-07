import { describe, expect, it } from 'vitest';
import { filterMonsterRows, normalizeMonsterSearch } from '../../src/app/MonsterBrowser';
import { systemModule as add2eModule } from '../../systems/add2e/web';
import { systemModule as shadowlordsModule } from '../../systems/shadowlords3e/web';
import type { MonsterSummary } from '../../src/infrastructure/monsters';

describe('normalização da busca da listagem', () => {
  it('recebe as opções de faceta pelos módulos, inclusive opções sem monstros correspondentes', () => {
    expect(add2eModule.facets.find(({ key }) => key === 'terrain')?.options.map(({ value }) => value)).toContain('underground');
    expect(add2eModule.facets.find(({ key }) => key === 'activity_period')?.options.map(({ value }) => value)).toContain('night');
    expect(shadowlordsModule.facets.find(({ key }) => key === 'terrain')?.options.map(({ value }) => value)).toContain('caves');
    expect(shadowlordsModule.facets.find(({ key }) => key === 'activity_period')?.options.map(({ value }) => value)).toContain('night');
  });

  it('ignora acentos, caixa e espaços repetidos', () => {
    expect(normalizeMonsterSearch('  DRAGÃO   AZUL ')).toBe('dragao azul');
    expect(normalizeMonsterSearch('Dragao Azul')).toBe('dragao azul');
  });

  it('filtra, ordena e entrega o primeiro lote visual em um acervo de 5.000 registros', () => {
    const rows = Array.from({ length: 5_000 }, (_, index) => ({
      id: `id-${String(index).padStart(5, '0')}`, libraryId: 'library', name: index % 100 === 0 ? `Dragão ${index}` : `Criatura ${index}`,
      secondaryLabel: null, status: 'active' as const, imageDataUrl: null,
      updatedAt: '2026-11-25T00:00:00Z', createdAt: `2026-11-${String(index % 28 + 1).padStart(2, '0')}T00:00:00Z`, rowVersion: 1,
      facets: { terrain: index % 2 ? ['deserts'] : ['underground'], activity_period: index % 3 ? ['night'] : ['day'] }, favorite: false,
    })) satisfies MonsterSummary[];
    const started = performance.now();
    const matching = filterMonsterRows(rows, 'dragao', { terrain: ['deserts', 'underground'], activity_period: ['night'] }, add2eModule.facets, 'asc');
    const firstPage = matching.slice(0, 100);
    expect(firstPage).toHaveLength(33);
    expect(firstPage.every((row) => row.name.toLowerCase().includes('dragão'))).toBe(true);
    expect(performance.now() - started).toBeLessThan(300);
  });
});
