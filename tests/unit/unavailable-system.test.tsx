// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../src/app/App';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('biblioteca de sistema indisponível', () => {
  it('identifies and preserves the library while disabling operations that require its module', async () => {
    const library = {
      id: 'library-retired', systemCode: 'retired_system', systemName: 'Sistema antigo', name: 'Acervo arquivado',
      imageDataUrl: null, cropX: 50, cropY: 50, activeMonsterCount: 1, totalMonsterCount: 1,
      createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
      deletedAt: null, purgeAfter: null, rowVersion: 1,
    };
    const document = {
      id: 'monster-retired', libraryId: library.id, systemCode: library.systemCode,
      schemaKey: 'retired_system.monster', schemaVersion: 3, name: 'Ficha preservada', status: 'active',
      customPayload: { originalBytes: 'remain-untouched' },
    };
    const librariesJson = JSON.stringify([library]);
    const monstersJson = JSON.stringify([{ document, imageDataUrl: null, previousStatus: null }]);
    localStorage.setItem('bmd.stage2.libraries', librariesJson);
    localStorage.setItem('bmd.stage3.monsters', monstersJson);

    const user = userEvent.setup();
    render(<App systems={[]} />);

    await user.click(await screen.findByRole('button', { name: /Acervo arquivado.*Abrir biblioteca/ }));

    expect(screen.getByRole('heading', { name: 'Sistema indisponível nesta versão' })).toBeTruthy();
    expect(screen.getByText(/permanecem preservadas/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Editar biblioteca' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Remover' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Exportar biblioteca/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Importar monstro/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('tab', { name: 'Ativos' })).toBeNull();
    expect(localStorage.getItem('bmd.stage2.libraries')).toBe(librariesJson);
    expect(localStorage.getItem('bmd.stage3.monsters')).toBe(monstersJson);
  });
});
