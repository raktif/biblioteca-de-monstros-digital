// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../src/app/App';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('shell da aplicação no baseline', () => {
  it('preserva a preferência diurna/noturna ao remontar a aplicação', async () => {
    const user = userEvent.setup();
    localStorage.setItem('biblioteca-de-monstros-color-mode', 'day');
    const { unmount, container } = render(<App />);
    const toggle = await screen.findByRole('switch', { name: /alternar para modo noturno/i });
    expect(container.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('day');

    await user.click(toggle);
    expect(container.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('night');
    expect(localStorage.getItem('biblioteca-de-monstros-color-mode')).toBe('night');

    unmount();
    const reopened = render(<App />);
    await screen.findByRole('switch', { name: /alternar para modo diurno/i });
    expect(reopened.container.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('night');
  });

  it('nomeia o diálogo e protege o descarte de alterações não salvas', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /nova biblioteca/i }));
    expect(screen.getByRole('dialog', { name: 'Nova biblioteca' })).toBeTruthy();
    await user.type(screen.getByLabelText('Nome da biblioteca'), 'Biblioteca de regressão');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    const confirmation = screen.getByRole('alertdialog', { name: 'Alterações não salvas' });
    expect(confirmation).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByRole('dialog', { name: 'Nova biblioteca' })).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
