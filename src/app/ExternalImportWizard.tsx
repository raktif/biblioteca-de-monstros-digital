import { useRef, useState } from 'react';
import { createMonster, listMonsters } from '../infrastructure/monsters';
import { resolveImportedName } from '../portable/name-collision';
import { errorMessage } from './error-message';
import type { ExternalImportResult } from '../core/systems/system-module';
import type { RegisteredExternalImporter, SystemRegistry } from '../core/systems/registry';

type Props = {
  registry: SystemRegistry;
  targetLibraryId: string;
  targetSystemCode: string;
  onCancel(): void;
  onCompleted(report: { importedMonsterCount: number; warnings: string[]; infos: string[] }): void;
};
type Preview = { importer: RegisteredExternalImporter; result: ExternalImportResult; warnings: string[]; infos: string[] };

const actionableWarningCodes = new Set([
  'FULTIMATOR_IMAGE_INVALID', 'FULTIMATOR_AFFINITY_CONFLICT',
  'FULTIMATOR_EQUIPMENT_UNMAPPED', 'FULTIMATOR_EQUIPMENT_CATALOG_UNKNOWN',
  'FULTIMATOR_TARGET_DEFENSE_UNKNOWN', 'FULTIMATOR_TARGET_DEFENSE_AMBIGUOUS', 'FULTIMATOR_TARGET_DEFENSE_CONFLICT',
  'FULTIMATOR_ATTACK_UNMAPPED', 'FULTIMATOR_ACTION_UNMAPPED', 'FULTIMATOR_SP_COST_UNRESOLVED',
  'FULTIMATOR_SPELL_COST_UNRESOLVED', 'FULTIMATOR_PHASES_UNRESOLVED', 'FULTIMATOR_LANGUAGE_UNRESOLVED',
  'FULTIMATOR_EXTRA_UNRESOLVED', 'FULTIMATOR_FIELD_UNKNOWN',
]);

function issueText(issue: { path: string; message: string }): string {
  return `${issue.path || '/'}: ${issue.message}`;
}

async function imageDataUrlDecodes(dataUrl: string): Promise<boolean> {
  if (typeof createImageBitmap !== 'function') return false;
  try {
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const valid = bitmap.width > 0 && bitmap.height > 0 && bitmap.width * bitmap.height <= 40_000_000;
    bitmap.close();
    return valid;
  } catch {
    return false;
  }
}

function importErrorMessage(reason: unknown, fallback: string): string {
  const message = reason instanceof Error ? reason.message.trim() : '';
  const externalCode = message.match(/^((?:FULTIMATOR|EXTERNAL_IMPORT)_[A-Z0-9_]+)(?::\s*(\/[^\s]+))?$/);
  if (externalCode) {
    const [, code, path = ''] = externalCode;
    const fieldLabels: Record<string, string> = { name: 'nome', lvl: 'nível', species: 'espécie', rank: 'patente', attributes: 'atributos', description: 'traços', imgurl: 'imagem', soldiersEquivalent: 'equivalente em soldados' };
    const field = path.split('/').filter(Boolean).map((part) => /^\d+$/.test(part) ? `item ${Number(part) + 1}` : fieldLabels[part] ?? part).join(' › ');
    const messages: Record<string, string> = {
      FULTIMATOR_JSON_INVALID: 'O arquivo não contém um JSON válido. Confira o conteúdo e tente novamente.',
      FULTIMATOR_JSON_DUPLICATE_KEY: 'O arquivo contém um campo repetido. Corrija o arquivo de origem e tente novamente.',
      FULTIMATOR_JSON_TOO_DEEP: 'A estrutura do arquivo é complexa demais para importar.',
      FULTIMATOR_JSON_TOO_LARGE: 'O arquivo excede o limite de tamanho permitido.',
      FULTIMATOR_DATA_TYPE_UNSUPPORTED: 'O arquivo não contém uma ficha de personagem não jogador compatível.',
      FULTIMATOR_FIELD_INVALID: `O campo ${field || 'informado'} contém um valor inválido. Revise o arquivo de origem.`,
      FULTIMATOR_ENUM_UNKNOWN: `O campo ${field || 'informado'} contém uma opção não reconhecida. Revise o arquivo de origem.`,
      FULTIMATOR_FIELD_REQUIRED: `O campo ${field || 'obrigatório'} está ausente. Revise o arquivo de origem.`,
      FULTIMATOR_FIELD_CONFLICT: `Há informações incompatíveis no campo ${field || 'da ficha'}. Revise o arquivo de origem.`,
      EXTERNAL_IMPORT_FILE_TOO_LARGE: 'O arquivo excede o limite de tamanho permitido.',
    };
    return messages[code] ?? 'Não foi possível ler este arquivo de importação. Revise o conteúdo e tente novamente.';
  }
  if (/^[A-Z][A-Z0-9_]*(?::\s*\/[A-Za-z0-9_./-]+)?$/.test(message)) return `Validação do importador: ${message}.`;
  return errorMessage(reason, fallback);
}

export function ExternalImportWizard({ registry, targetLibraryId, targetSystemCode, onCancel, onCompleted }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [importers, setImporters] = useState<readonly RegisteredExternalImporter[]>([]);
  const [selectedImporterId, setSelectedImporterId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [diagnostics, setDiagnostics] = useState<readonly { code: string; message: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestToken = useRef(0);

  async function inspect() {
    const selectedFile = file;
    if (!selectedFile) return;
    const token = ++requestToken.current;
    setBusy(true); setError(''); setPreview(null); setDiagnostics([]);
    try {
      const discovery = await registry.findExternalImporters({ fileName: selectedFile.name, mediaType: selectedFile.type || 'application/octet-stream' });
      if (requestToken.current !== token) return;
      const matching = discovery.importers.filter((entry) => entry.systemCode === targetSystemCode);
      setDiagnostics(discovery.failures.filter((failure) => failure.systemCode === targetSystemCode));
      if (matching.length === 0) {
        throw new Error(discovery.failures.some((failure) => failure.systemCode === targetSystemCode)
          ? 'Não foi possível carregar os importadores externos deste sistema.'
          : 'Selecione um arquivo JSON aceito por importador do sistema desta biblioteca.');
      }
      setImporters(matching);
      setSelectedImporterId(matching[0]!.descriptor.id);
      if (matching.length === 1) await runImporter(matching[0]!, selectedFile, token);
    } catch (reason) {
      if (requestToken.current === token) setError(importErrorMessage(reason, 'Não foi possível analisar o JSON.'));
    } finally { if (requestToken.current === token) setBusy(false); }
  }

  async function runImporter(importer: RegisteredExternalImporter, selectedFile = file, requestId?: number) {
    if (!selectedFile) return;
    const token = requestId ?? ++requestToken.current;
    setBusy(true); setError(''); setPreview(null);
    try {
      if (importer.descriptor.maxFileBytes !== undefined && selectedFile.size > importer.descriptor.maxFileBytes) {
        throw new Error('EXTERNAL_IMPORT_FILE_TOO_LARGE');
      }
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      if (requestToken.current !== token) return;
      const source = { fileName: selectedFile.name, mediaType: selectedFile.type || 'application/json', bytes };
      const now = new Date().toISOString();
      let idIndex = 0;
      const context = {
        monsterId: crypto.randomUUID(), libraryId: targetLibraryId, now,
        nextId: () => { idIndex += 1; return crypto.randomUUID(); },
      };
      const result = await importer.import(source, context);
      if (requestToken.current !== token) return;
      if (result.monsters.length === 0) throw new Error('Nenhuma ficha foi produzida a partir do arquivo.');
      if (result.monsters.some((document) => document.systemCode !== targetSystemCode || document.libraryId !== targetLibraryId)) {
        throw new Error('O importador devolveu uma ficha para outro sistema ou biblioteca.');
      }
      const imageDataUrls = result.imageDataUrls ? [...result.imageDataUrls] : undefined;
      const imageWarnings: string[] = [];
      if (imageDataUrls) {
        for (const [index, dataUrl] of imageDataUrls.entries()) {
          if (dataUrl && !await imageDataUrlDecodes(dataUrl)) {
            imageDataUrls[index] = null;
            imageWarnings.push(`/${result.monsters[index]?.name ?? index}/imgurl: A imagem não pôde ser decodificada e será importada sem imagem.`);
          }
        }
      }
      const existing = await listMonsters(targetLibraryId, 'all');
      if (requestToken.current !== token) return;
      const reserved = existing.map((item) => item.name);
      const renamedWarnings: string[] = [];
      const monsters = result.monsters.map((document) => {
        const finalName = resolveImportedName(document.name, reserved, 'Importado', 200);
        reserved.push(finalName);
        if (finalName !== document.name) renamedWarnings.push(`/${document.name}: nome ajustado para “${finalName}” para evitar conflito na biblioteca.`);
        return finalName === document.name ? document : { ...document, name: finalName };
      });
      setPreview({
        importer,
        result: { ...result, monsters, ...(imageDataUrls ? { imageDataUrls } : {}) },
        warnings: [...(result.warnings ?? []).filter((issue) => actionableWarningCodes.has(issue.code)).map(issueText), ...renamedWarnings, ...imageWarnings],
        infos: [],
      });
    } catch (reason) {
      if (requestToken.current === token) setError(importErrorMessage(reason, 'O arquivo não pôde ser convertido.'));
    } finally { if (requestToken.current === token) setBusy(false); }
  }
  async function confirmImport() {
    if (!preview || busy || preview.result.warnings?.some((issue) => issue.severity === 'error')) return;
    setBusy(true); setError('');
    const warnings = [...preview.warnings];
    const infos = [...preview.infos];
    let importedMonsterCount = 0;
    try {
      for (const [index, document] of preview.result.monsters.entries()) {
        const saved = await createMonster(targetLibraryId, document, preview.result.imageDataUrls?.[index] ?? null, registry);
        importedMonsterCount += 1;
        warnings.push(...(saved.validationWarnings ?? []));
        infos.push(...(saved.validationInfos ?? []));
      }
      onCompleted({ importedMonsterCount, warnings, infos });
    } catch (reason) {
      if (importedMonsterCount > 0) {
        setPreview(null);
        setFile(null);
        onCompleted({
          importedMonsterCount,
          warnings: [...warnings, `Importação parcial: ${importedMonsterCount} de ${preview.result.monsters.length} ficha(s) foram salvas. ${importErrorMessage(reason, 'A gravação falhou.')}`],
          infos,
        });
      } else {
        setError(importErrorMessage(reason, 'A importação falhou; nenhuma ficha foi salva.'));
      }    } finally { setBusy(false); }
  }

  const selectedImporter = importers.find((item) => item.descriptor.id === selectedImporterId);
  return <section className="dialog portable-import-dialog external-import-dialog" role="dialog" aria-modal="true" aria-labelledby="external-import-title">
    <button type="button" className="dialog-close" onClick={onCancel} aria-label="Fechar" disabled={busy}>×</button>
    <p className="kicker">TRANSFERÊNCIA DE DADOS</p>
    <h2 id="external-import-title">Importar monstros</h2>
    <p className="dialog-copy">Escolha um arquivo JSON compatível. Confira a prévia antes de importar.</p>
    <input className="portable-file-input" type="file" accept=".json,application/json" aria-label="Selecionar arquivo JSON" disabled={busy} onChange={(event) => { requestToken.current += 1; setBusy(false); setFile(event.currentTarget.files?.[0] ?? null); setPreview(null); setImporters([]); setError(''); setDiagnostics([]); }} />
    <div className="portable-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const selected = event.dataTransfer.files[0]; if (selected) { requestToken.current += 1; setBusy(false); setFile(selected); setPreview(null); setImporters([]); setError(''); setDiagnostics([]); } }}>
      <span className="portable-drop-icon" aria-hidden="true">↧</span><strong>{file?.name ?? 'Solte um arquivo JSON aqui'}</strong><small>{file ? 'Arquivo pronto para análise' : 'ou navegue pelas pastas do computador'}</small>
      <button type="button" className="secondary-button" onClick={() => document.querySelector<HTMLInputElement>('.external-import-dialog input[type=file]')?.click()} disabled={busy}>Procurar arquivo</button>
    </div>
    {importers.length > 1 && <label>Importador<select disabled={busy} value={selectedImporterId} onChange={(event) => { requestToken.current += 1; setBusy(false); setSelectedImporterId(event.target.value); setPreview(null); }}><option value="">Selecione</option>{importers.map((item) => <option key={item.descriptor.id} value={item.descriptor.id}>{item.descriptor.displayName}</option>)}</select></label>}
    {diagnostics.map((item, index) => <p className="field-hint" role="status" key={`${item.code}-${index}`}>{item.code}: {item.message}</p>)}
    {preview && <div className="external-import-preview">
      <h3>Prévia — {preview.importer.descriptor.displayName}</h3>
      <ul>{preview.result.monsters.map((document, index) => <li key={`${document.id}-${index}`}><strong>{document.name}</strong></li>)}</ul>
      {preview.warnings.length > 0 && <section aria-label="Avisos da conversão"><h4>Avisos</h4><ul>{preview.warnings.map((message, index) => <li key={`${index}-${message}`} role="status">{message}</li>)}</ul></section>}
      {preview.infos.length > 0 && <section aria-label="Informações da conversão"><h4>Informações</h4><ul>{preview.infos.map((message, index) => <li key={`${index}-${message}`} role="status">{message}</li>)}</ul></section>}
      {preview.result.warnings?.some((issue) => issue.severity === 'error') && <p role="alert">A prévia contém erros que impedem a gravação.</p>}
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancelar</button>
      {!preview ? <button type="button" className="primary-button" onClick={() => selectedImporter ? void runImporter(selectedImporter) : void inspect()} disabled={!file || busy || (importers.length > 1 && !selectedImporterId)}>{importers.length > 1 ? 'Gerar prévia' : 'Validar arquivo'}</button>
        : <button type="button" className="primary-button" onClick={() => void confirmImport()} disabled={busy || preview.result.warnings?.some((issue) => issue.severity === 'error')}>Confirmar e importar</button>}
    </div>
  </section>;
}
