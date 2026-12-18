type Props = {
  operation: 'importação' | 'exportação';
  currentMonsterName: string | null;
  completed: number;
  total: number;
  percentage?: number;
  message: string;
  unit?: 'monstros' | 'pacotes';
  partIndex?: number;
  partCount?: number;
  elapsedMs?: number;
  estimatedBytes?: number;
  savedBytes?: number;
  peakHeapUsedBytes?: number | null;
  onCancel?: () => void;
};

export function OperationProgressDialog({ operation, currentMonsterName, completed, total, percentage: reportedPercentage, message, unit = 'monstros', partIndex, partCount, elapsedMs, estimatedBytes, savedBytes, peakHeapUsedBytes, onCancel }: Props) {
  const percentage = reportedPercentage ?? (total > 0 ? Math.min(99, Math.floor((completed / total) * 100)) : /compactando|finalizando/i.test(message) ? 99 : 0);
  const count = `${completed} de ${total}`;
  const formatMb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;

  return <div className="modal-backdrop operation-progress-backdrop">
    <section className="dialog operation-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="operation-progress-title" aria-describedby="operation-progress-status">
      <p className="kicker">TRANSFERÊNCIA DE DADOS</p>
      <h2 id="operation-progress-title">Em andamento: {operation}</h2>
      <p className="operation-progress-name" id="operation-progress-status" aria-live="polite">{currentMonsterName || message}</p>
      <div className="operation-progress-track" role="progressbar" aria-label={`Andamento da ${operation}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
        <span style={{ width: `${percentage}%` }} />
      </div>
      <div className="operation-progress-details"><span>{count} {unit}</span><strong>{percentage}%</strong></div>
      {(partIndex !== undefined || elapsedMs !== undefined || estimatedBytes !== undefined || peakHeapUsedBytes !== undefined) && <p className="operation-progress-details">
        <span>{partIndex !== undefined && partCount !== undefined ? `Parte ${partIndex} de ${partCount}` : ''}{elapsedMs !== undefined ? ` · ${(elapsedMs / 1000).toFixed(1)} s` : ''}{estimatedBytes !== undefined ? ` · estimado ${formatMb(estimatedBytes)}` : ''}{savedBytes !== undefined ? ` · ZIP ${formatMb(savedBytes)}` : ''}</span>
        {peakHeapUsedBytes !== undefined && peakHeapUsedBytes !== null && <strong>Pico heap {formatMb(peakHeapUsedBytes)}</strong>}
      </p>}
      {onCancel && <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onCancel}>Cancelar exportação</button></div>}
    </section>
  </div>;
}
