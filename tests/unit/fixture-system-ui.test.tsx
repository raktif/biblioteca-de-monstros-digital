// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SystemEditorProps, SystemViewerProps } from '../../src/core/systems/system-module';
import { systemModule, type FixtureMonster } from '../fixtures/systems/fixture_system/web';
import portableImportDocument from '../fixtures/systems/fixture_system/fixtures/portable-import-document.json';

const source = portableImportDocument as FixtureMonster;

describe('fixture_system Editor e Viewer', () => {
  it('renderiza Editor e permite editar nome, rating, notas e tags', () => {
    const onSave = vi.fn();
    const props: SystemEditorProps<FixtureMonster> = {
      initial: source,
      saving: false,
      serverError: '',
      onCancel: vi.fn(),
      onSave,
    };
    render(<systemModule.Editor {...props} />);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Criatura Editada' } });
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Notas'), { target: { value: 'nova nota' } });
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'beta, gamma' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSave).toHaveBeenCalledWith({
      ...source,
      name: 'Criatura Editada',
      rating: 8,
      notes: 'nova nota',
      tags: ['beta', 'gamma'],
    }, null, false);
  });

  it('renderiza Viewer com os campos específicos do fixture', () => {
    const props: SystemViewerProps<FixtureMonster> = {
      record: { document: source, imageDataUrl: null },
      titleAccessory: null,
      onClose: vi.fn(),
      onEdit: vi.fn(),
      onArchive: vi.fn(),
      onTrash: vi.fn(),
      onExport: vi.fn(),
    };
    render(<systemModule.Viewer {...props} />);
    expect(screen.getByRole('heading', { name: 'Importada' }).textContent).toBe('Importada');
    expect(screen.getByText('Rating 9').textContent).toBe('Rating 9');
    expect(screen.getByText('via pacote').textContent).toBe('via pacote');
    expect(screen.getByRole('list', { name: 'Tags' }).textContent).toBe('alpha');
  });
});
