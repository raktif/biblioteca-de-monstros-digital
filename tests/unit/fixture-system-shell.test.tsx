// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../src/app/App';
import { systemModule, descriptor } from '../fixtures/systems/fixture_system/web';
import type { RegisteredSystem } from '../../src/core/systems/registry';
import type { RpgSystemModule } from '../../src/core/systems/system-module';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('fixture sem profiles no shell da aplicação', () => {
  it('lista o módulo, cria biblioteca e abre a ficha pelo fluxo do shell', async () => {
    const user = userEvent.setup();
    const systems: RegisteredSystem[] = [{ descriptor, load: async () => systemModule as unknown as RpgSystemModule }];
    render(<App systems={systems} />);

    await user.click(await screen.findByRole('button', { name: /nova biblioteca/i }));
    expect(screen.getByRole('option', { name: 'Fixture System' })).toBeTruthy();
    await user.type(screen.getByLabelText('Nome da biblioteca'), 'Biblioteca Fixture');
    await user.click(screen.getByRole('button', { name: 'Criar biblioteca' }));

    await user.click(await screen.findByRole('button', { name: /novo monstro/i }));
    expect(await screen.findByLabelText('Rating')).toBeTruthy();
    await user.clear(screen.getByLabelText('Nome'));
    await user.type(screen.getByLabelText('Nome'), 'Criatura Fixture');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByRole('heading', { name: 'Criatura Fixture' })).toBeTruthy();
    expect(screen.getAllByText('Rating 0')).toHaveLength(2);
    expect(screen.queryByText(/profiles/i)).toBeNull();
    const saved = JSON.parse(localStorage.getItem('bmd.stage3.monsters') ?? '[]') as Array<{ document: Record<string, unknown> }>;
    expect(saved).toHaveLength(1);
    expect(saved[0].document.name).toBe('Criatura Fixture');
    expect(saved[0].document.schemaVersion).toBe(1);
    expect(saved[0].document).not.toHaveProperty('profiles');
  });
});
