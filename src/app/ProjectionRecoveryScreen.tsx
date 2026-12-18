import type { RuntimeInfo } from '../infrastructure/runtime';

type Props = {
  runtime: RuntimeInfo;
  failure: RuntimeInfo['projectionFailure'];
  busy: boolean;
  backupOpening: boolean;
  error: string;
  onRetry: () => void;
  onOpenBackup: () => void;
};

export function ProjectionRecoveryScreen({ runtime, failure, busy, backupOpening, error, onRetry, onOpenBackup }: Props) {
  return <main className="startup-error"><section><p className="kicker">RECUPERAÇÃO NECESSÁRIA · SOMENTE LEITURA</p><h1>Não foi possível preparar a pesquisa</h1><p>A projeção local não foi concluída. Seus documentos permanecem preservados; a aplicação está em modo somente leitura.</p>{failure && <div className="recovery-diagnostic"><p><strong>Ficha:</strong> {failure.monsterId}</p><p><strong>Sistema:</strong> {failure.systemCode}</p><p><strong>Erro:</strong> {failure.errorCode} — {failure.message}</p><p><strong>Correlação:</strong> {failure.correlationId}</p><p><strong>Data:</strong> {failure.failedAt}</p></div>}<div className="dialog-actions"><button className="primary-button" disabled={busy} onClick={onRetry}>Tentar novamente</button>{runtime.backupAvailable && <button className="secondary-button" disabled={backupOpening} onClick={onOpenBackup}>Abrir pasta de backup</button>}</div>{error && <p role="alert">{error}</p>}</section></main>;
}
