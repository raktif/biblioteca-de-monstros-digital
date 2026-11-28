type Props = {
  operation: 'importação' | 'exportação';
  currentMonsterName: string | null;
  completed: number;
  total: number;
  message: string;
  unit?: 'monstros' | 'pacotes';
};

export function OperationProgressDialog({ operation, currentMonsterName, completed, total, message, unit = 'monstros' }: Props) {
  const percentage = total > 0 ? Math.min(99, Math.floor((completed / total) * 100)) : /compactando|finalizando/i.test(message) ? 99 : 0;
  const count = `${completed} de ${total}`;

  return <div className="modal-backdrop operation-progress-backdrop">
    <section className="dialog operation-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="operation-progress-title" aria-describedby="operation-progress-status">
      <p className="kicker">TRANSFERÊNCIA DE DADOS</p>
      <h2 id="operation-progress-title">Em andamento: {operation}</h2>
      <p className="operation-progress-name" id="operation-progress-status" aria-live="polite">{currentMonsterName || message}</p>
      <div className="operation-progress-track" role="progressbar" aria-label={`Andamento da ${operation}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
        <span style={{ width: `${percentage}%` }} />
      </div>
      <div className="operation-progress-details"><span>{count} {unit}</span><strong>{percentage}%</strong></div>
    </section>
  </div>;
}
