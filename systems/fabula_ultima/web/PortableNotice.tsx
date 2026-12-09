import type { SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';

export function FabulaUltimaEditor(props: SystemEditorProps<FabulaUltimaMonsterDomainV1>) {
  return <section className="dialog-copy" aria-labelledby="fu-editor-phase-title">
    <h2 id="fu-editor-phase-title">Editor de Fábula Última em preparação</h2>
    <p>A edição completa desta ficha faz parte da atividade FU-3. Nenhum dado será salvo nesta etapa.</p>
    <button type="button" className="secondary-button" onClick={props.onCancel}>Fechar</button>
  </section>;
}

export function FabulaUltimaViewer(props: SystemViewerProps<FabulaUltimaMonsterDomainV1>) {
  const { document } = props.record;
  return <article className="detail-content">
    <p className="kicker">FÁBULA ÚLTIMA · VISUALIZAÇÃO PRELIMINAR</p>
    <h2>{document.name}</h2>
    <p>Espécie: {document.species} · Nível {document.level} · Patente: {document.rank.kind}</p>
    <p>Esta visualização exibe dados básicos do schema FU-1. A ficha completa será apresentada após FU-3.</p>
    <button type="button" className="secondary-button" onClick={props.onClose}>Fechar</button>
  </article>;
}
