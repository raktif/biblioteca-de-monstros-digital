// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationProgressDialog } from '../../src/app/OperationProgressDialog';

describe('OperationProgressDialog', () => {
  afterEach(() => cleanup());
  it('shows export metrics and requests cancellation when available', () => {
    const onCancel = vi.fn();
    render(<OperationProgressDialog operation="exportação" currentMonsterName={null} completed={25} total={100} message="Preparando parte" partIndex={1} partCount={4} elapsedMs={1500} estimatedBytes={1024 ** 2} savedBytes={512 ** 2} peakHeapUsedBytes={2 * 1024 ** 2} onCancel={onCancel} />);

    expect(screen.getByText(/Parte 1 de 4/)).toBeTruthy();
    expect(screen.getByText(/estimado 1.0 MiB/)).toBeTruthy();
    expect(screen.getByText(/Pico heap 2.0 MiB/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Cancelar exporta/ }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('does not offer cancellation for operations without a cancel handler', () => {
    render(<OperationProgressDialog operation="importação" currentMonsterName={null} completed={1} total={1} message="Validando" />);
    expect(screen.queryByRole('button', { name: /Cancelar exporta/ })).toBeNull();
  });
});
