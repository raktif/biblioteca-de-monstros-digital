import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { initializeRuntime, openProjectionBackupFolder, retryProjectionBackfill, type RuntimeInfo } from '../infrastructure/runtime';
import {
  createLibrary, deleteLibraryPermanently, listLibraries, listTrashedLibraries, moveLibraryToTrash,
  restoreLibrary, updateLibrary, type Library, type SystemCode,
} from '../infrastructure/libraries';
import {
  createMonster, deleteMonsterPermanently, getMonster, listMonsters, queryMonsters, moveMonsterToTrash,
  restoreMonster, setMonsterArchived, updateMonster, type MonsterRecord, type MonsterStatus,
  type MonsterSummary, type MonsterDocument, type MonsterListQuery,
} from '../infrastructure/monsters';
import { MonsterBrowser } from './MonsterBrowser';
import { PortableImportWizard } from './PortableImportWizard';
import { ExternalImportWizard } from './ExternalImportWizard';
import { CoverCropEditor } from './CoverCropEditor';
import type { ImportReport } from '../infrastructure/portable';
import { exportLibrary, exportMonster, type ExportProgress } from '../portable/package-export';
import { errorMessage } from './error-message';
import { OperationProgressDialog } from './OperationProgressDialog';
import { registeredSystems } from '../generated/system-registry';
import { SystemRegistry } from '../core/systems/registry';
import type { CoreMonsterDocument, RpgSystemModule } from '../core/systems/system-module';
import type { RegisteredSystem } from '../core/systems/registry';
import { initializeFavorites, removeFavoritesAfterDelete, setFavoriteStatus } from '../core/preferences/favorites';
import { readColorMode, writeColorMode, type ColorMode } from '../core/preferences/app-preferences';
import { FavoriteStar } from '../core/components/FavoriteStar';
import './app.css';

type Page = 'libraries' | 'trash' | 'detail';
type PortableImportMode = 'library' | 'monster';
type Draft = { name: string; systemCode: SystemCode; imageDataUrl: string | null; cropX: number; cropY: number; removeImage: boolean };
function emptyDraft(defaultSystemCode: SystemCode): Draft { return { name: '', systemCode: defaultSystemCode, imageDataUrl: null, cropX: 50, cropY: 50, removeImage: false }; }

function App({ systems = registeredSystems }: { systems?: readonly RegisteredSystem[] }) {
  const systemRegistry = useMemo(() => new SystemRegistry(systems), [systems]);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [trash, setTrash] = useState<Library[]>([]);
  const [page, setPage] = useState<Page>('libraries');
  const [selected, setSelected] = useState<Library | null>(null);
  const [monsterRows, setMonsterRows] = useState<MonsterSummary[]>([]);
  const [monsterTotal, setMonsterTotal] = useState(0);
  const [favoriteMonsterIds, setFavoriteMonsterIds] = useState<string[]>([]);
  const [colorMode, setColorMode] = useState<ColorMode>(readColorMode);
  const [monsterStatusView, setMonsterStatusView] = useState<MonsterStatus>('active');
  const [monsterRecord, setMonsterRecord] = useState<MonsterRecord | null>(null);
  const [monsterEditor, setMonsterEditor] = useState<MonsterRecord | null | false>(false);
  const [monsterDraft, setMonsterDraft] = useState<MonsterDocument | null>(null);
  const [systemModule, setSystemModule] = useState<RpgSystemModule | null>(null);
  const [monsterSaving, setMonsterSaving] = useState(false);
  const [monsterError, setMonsterError] = useState('');
  const [monsterDelete, setMonsterDelete] = useState<MonsterSummary | null>(null);
  const [monsterDeleteName, setMonsterDeleteName] = useState('');
  const [editing, setEditing] = useState<Library | null | false>(false);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(systemRegistry.list()[0]?.code ?? ''));
  const [busy, setBusy] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const [recoveryFailure, setRecoveryFailure] = useState<RuntimeInfo['projectionFailure']>(null);
  const [backupOpening, setBackupOpening] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNoticeMessage] = useState('');
  const [noticeWarnings, setNoticeWarnings] = useState<string[]>([]);
  const [noticeIsError, setNoticeIsError] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function setNotice(message: string, warnings: string[] = [], isError = false) {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNoticeMessage(message);
    setNoticeWarnings(warnings);
    setNoticeIsError(isError);
    if (message) noticeTimer.current = setTimeout(() => {
      setNoticeMessage('');
      setNoticeWarnings([]);
      setNoticeIsError(false);
      noticeTimer.current = null;
    }, 10_000);
  }
  function dismissNotice() {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = null;
    setNoticeMessage('');
    setNoticeWarnings([]);
    setNoticeIsError(false);
  }
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);
  useEffect(() => {
    if (!error || editing) return;
    const displayedError = error;
    const timer = setTimeout(() => setError((current) => current === displayedError ? '' : current), 10_000);
    return () => clearTimeout(timer);
  }, [error, editing]);
  const [deleteName, setDeleteName] = useState('');
  const [pendingClose, setPendingClose] = useState(false);
  const [cropEditorOpen, setCropEditorOpen] = useState(false);
  const [cropAspectRatio, setCropAspectRatio] = useState(5);
  const [portableImportMode, setPortableImportMode] = useState<PortableImportMode | null>(null);
  const [externalImportOpen, setExternalImportOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const monsterListRequest = useRef(0);
  const exportAbortController = useRef<AbortController | null>(null);
  const selectedSystemUnavailable = !!selected && !systemRegistry.get(selected.systemCode);

  function toggleColorMode() {
    setColorMode((current) => {
      const next = current === 'day' ? 'night' : 'day';
      writeColorMode(next);
      return next;
    });
  }

  const refresh = useCallback(async () => {
    const [active, removed] = await Promise.all([listLibraries(), listTrashedLibraries()]);
    setLibraries(active);
    setTrash(removed);
    setSelected((previous) => previous ? active.find((item) => item.id === previous.id) ?? null : null);
  }, []);

  useEffect(() => {
    let alive = true;
    setSystemModule(null);
    if (!selected) return () => { alive = false; };
    systemRegistry.load(selected.systemCode).then((module) => {
      if (alive) setSystemModule(module);
    }).catch((reason: unknown) => {
      if (alive && systemRegistry.get(selected.systemCode)) setError(errorMessage(reason));
    });
    return () => { alive = false; };
  }, [selected?.systemCode]);

  useEffect(() => {
    let alive = true;
    initializeRuntime().then(async (info) => {
      if (!alive) return;
      setRuntime(info);
      if (info.recoveryRequired) {
        setReadOnly(true);
        setRecoveryFailure(info.projectionFailure ?? null);
        return;
      }
      const favorites = await initializeFavorites();
      if (alive) setFavoriteMonsterIds(favorites);
      await refresh();
    }).catch((reason: unknown) => {
      if (alive) { setReadOnly(true); setError(errorMessage(reason)); }
    }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [refresh]);

  const beginCreate = () => { setDraft(emptyDraft(systemRegistry.list()[0]?.code ?? '')); setEditing(null); setError(''); };
  const beginEdit = (item: Library) => {
    setDraft({ name: item.name, systemCode: item.systemCode, imageDataUrl: null, cropX: item.cropX, cropY: item.cropY, removeImage: false });
    setEditing(item); setError('');
  };
  const isDirty = useMemo(() => editing !== false && (draft.name !== (editing?.name ?? '') || draft.systemCode !== (editing ? editing.systemCode : systemRegistry.list()[0]?.code ?? '') || !!draft.imageDataUrl || draft.removeImage), [draft, editing]);

  async function submitForm(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      if (editing) {
        const updated = await updateLibrary(editing.id, draft, editing.rowVersion, draft.removeImage);
        setSelected(updated); setNotice('Biblioteca atualizada.');
      } else {
        const created = await createLibrary(draft);
        setSelected(created); setPage('detail'); setNotice('Biblioteca criada.');
      }
      setEditing(false); await refresh();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  function requestCloseEditor() {
    if (isDirty) setPendingClose(true); else setEditing(false);
  }

  async function closeEditor(choice: 'save' | 'discard' | 'continue') {
    setPendingClose(false);
    if (choice === 'continue') return;
    if (choice === 'discard') { setEditing(false); return; }
    const form = document.querySelector<HTMLFormElement>('#library-form');
    form?.requestSubmit();
  }

  async function removeLibrary(item: Library) {
    setBusy(true); setError('');
    try { await moveLibraryToTrash(item); setPage('libraries'); setSelected(null); setNotice(`“${item.name}” foi movida para a lixeira.`); await refresh(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError('');
    try { await restoreLibrary(id); setNotice('Biblioteca restaurada.'); await refresh(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function permanentlyDelete(item: Library) {
    setBusy(true); setError('');
    try {
      const monsters = await listMonsters(item.id, 'all');
      const favorites = await removeFavoritesAfterDelete(monsters.map((monster) => monster.id), () => deleteLibraryPermanently(item.id, deleteName));
      setFavoriteMonsterIds([...favorites]);
      setDeleteName(''); setNotice('Biblioteca excluída definitivamente.'); await refresh();
    }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function saveCoverCrop(cropX: number, cropY: number) {
    if (!selected) return;
    const updated = await updateLibrary(selected.id, { name: selected.name, systemCode: selected.systemCode, cropX, cropY }, selected.rowVersion, false);
    setSelected(updated);
    setLibraries((items) => items.map((item) => item.id === updated.id ? updated : item));
    setCropEditorOpen(false);
    setNotice('Recorte da capa atualizado.');
    await refresh();
  }

  async function chooseImage(file?: File) {
    if (!file) return;
    setError('');
    const accepted = ['image/jpeg', 'image/png', 'image/webp'];
    if (!accepted.includes(file.type)) { setError('Selecione uma imagem JPEG, PNG ou WebP.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('A imagem deve ter no máximo 10 MiB.'); return; }
    const reader = new FileReader();
    reader.onload = () => setDraft((old) => ({ ...old, imageDataUrl: String(reader.result), cropX: 50, cropY: 50, removeImage: false }));
    reader.onerror = () => setError('Não foi possível ler o arquivo selecionado.');
    reader.readAsDataURL(file);
  }

  const shownImage = draft.imageDataUrl ?? (editing ? editing.imageDataUrl : null);
  const SystemViewer = systemModule?.Viewer;
  const SystemEditor = systemModule?.Editor;

  async function refreshMonsterRows(libraryId: string, status: MonsterStatus) {
    const requestId = ++monsterListRequest.current;
    const result = await queryMonsters({ libraryId, status, page: 0, pageSize: 100 }, systemRegistry);
    if (requestId === monsterListRequest.current) { setMonsterRows(result.items); setMonsterTotal(result.total); }
    return result.items;
  }

  const queryMonsterRows = useCallback(async (query: MonsterListQuery) => {
    const requestId = ++monsterListRequest.current;
    try {
      const result = await queryMonsters(query, systemRegistry);
      if (requestId === monsterListRequest.current) { setMonsterRows(result.items); setMonsterTotal(result.total); }
    } catch (reason) { if (requestId === monsterListRequest.current) setError(errorMessage(reason)); }
  }, [systemRegistry]);

  async function openLibrary(item: Library) {
    setSelected(item); setPage('detail'); setMonsterRows([]); setMonsterRecord(null); setMonsterEditor(false); setMonsterDraft(null); setMonsterStatusView('active'); setMonsterError('');
    setError('');
    if (!systemRegistry.get(item.systemCode)) {
      setMonsterTotal(item.activeMonsterCount);
      return;
    }
    try { await refreshMonsterRows(item.id, 'active'); }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function openMonster(item: MonsterSummary) {
    try {
      const record = await getMonster(item.id);
      setSystemModule(await systemRegistry.load(record.document.systemCode));
      setMonsterRecord(record);
      setMonsterError('');
    }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function beginCreateMonster() {
    if (!selected) return;
    setMonsterError('');
    try {
      const module = systemModule?.descriptor.code === selected.systemCode ? systemModule : await systemRegistry.load(selected.systemCode);
      setSystemModule(module);
      const now = new Date().toISOString();
      const document = module.createDraft({ monsterId: crypto.randomUUID(), libraryId: selected.id, now, nextId: () => crypto.randomUUID() });
      setMonsterDraft(document as MonsterDocument);
      setMonsterEditor(null);
    } catch (reason) { setMonsterError(errorMessage(reason)); }
  }

  async function toggleFavoriteMonster(id: string) {
    try {
      const next = await setFavoriteStatus(id, !favoriteMonsterIds.includes(id));
      setFavoriteMonsterIds(next);
      if (selected) await queryMonsterRows({ libraryId: selected.id, status: monsterStatusView, page: 0, pageSize: 100 });
    } catch (reason) { setError(errorMessage(reason)); }
  }

  async function saveMonster(document: MonsterDocument, imageDataUrl: string | null, removeImage: boolean) {
    if (!selected) return;
    setMonsterSaving(true); setMonsterError('');
    try {
      const saved = monsterEditor
        ? await updateMonster(monsterEditor.document.id, document, imageDataUrl, removeImage, monsterEditor.document.rowVersion ?? 1)
        : await createMonster(selected.id, document, imageDataUrl, systemRegistry);
      setMonsterEditor(false); setMonsterDraft(null); setMonsterRecord(saved); setMonsterStatusView(saved.document.status);
      await refreshMonsterRows(selected.id, saved.document.status);
      setNotice(monsterEditor ? 'Ficha atualizada.' : 'Monstro cadastrado.', saved.validationNotices ?? []);
      await refresh();
    } catch (reason) { setMonsterError(errorMessage(reason)); }
    finally { setMonsterSaving(false); }
  }

  async function archiveMonster(archived: boolean) {
    if (!monsterRecord) return;
    try {
      const saved = await setMonsterArchived(monsterRecord.document.id, archived, monsterRecord.document.rowVersion ?? 1);
      setMonsterRecord(saved); setMonsterStatusView(saved.document.status);
      if (selected) await refreshMonsterRows(selected.id, saved.document.status);
      setNotice(archived ? 'Monstro arquivado.' : 'Monstro desarquivado.'); await refresh();
    } catch (reason) { setError(errorMessage(reason)); }
  }

  async function trashMonster(item: MonsterSummary) {
    try { await moveMonsterToTrash(item.id, item.rowVersion); setMonsterRecord(null); if (selected) await refreshMonsterRows(selected.id, monsterStatusView); setNotice(`“${item.name}” foi movido para a lixeira.`); await refresh(); }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function restoreTrashedMonster(item: MonsterSummary) {
    try { await restoreMonster(item.id); if (selected) await refreshMonsterRows(selected.id, 'trashed'); setNotice(`“${item.name}” foi restaurado.`); }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function permanentlyDeleteMonster(item: MonsterSummary) {
    try {
      const favorites = await removeFavoritesAfterDelete([item.id], () => deleteMonsterPermanently(item.id, monsterDeleteName));
      setFavoriteMonsterIds([...favorites]);
      setMonsterDelete(null); setMonsterDeleteName(''); if (selected) await refreshMonsterRows(selected.id, 'trashed'); setNotice('Monstro excluído definitivamente.'); await refresh();
    }
    catch (reason) { setError(errorMessage(reason)); }
  }

  async function completePortableImport(report: ImportReport) {
    setPortableImportMode(null);
    setNotice(`${report.importedMonsterCount} monstro(s) importado(s)${report.renamedMonsterCount ? `; ${report.renamedMonsterCount} recebeu(ram) nome ajustado` : ''}.`, [...report.warnings, ...(report.infos ?? [])]);
    await refresh();
    if (report.createdLibraryId) {
      const importedLibrary = (await listLibraries()).find((library) => library.id === report.createdLibraryId);
      if (importedLibrary) await openLibrary(importedLibrary);
    } else if (selected && report.targetLibraryId === selected.id) {
      await refreshMonsterRows(selected.id, monsterStatusView);
    }
  }

  async function completeExternalImport(report: { importedMonsterCount: number; warnings: string[]; infos: string[] }) {
    setExternalImportOpen(false);
    setNotice(`${report.importedMonsterCount} monstro(s) importado(s) do JSON externo.`, [...report.warnings, ...report.infos]);
    if (selected) await refreshMonsterRows(selected.id, monsterStatusView);
    await refresh();
  }

  async function exportSelectedLibrary() {
    if (!selected) return;
    setError('');
    const controller = new AbortController();
    exportAbortController.current = controller;
    setExportProgress({ completed: 0, total: selected.totalMonsterCount, currentMonsterName: null, message: 'Preparando exportação' });
    try {
      const result = await exportLibrary(selected.id, setExportProgress, controller.signal);
      if (result.cancelled) {
        const names = result.savedParts.map((part) => part.filename).join(', ');
        setNotice(result.savedParts.length
          ? `Exportação cancelada após salvar ${result.savedParts.length} de ${result.partCount} partes: ${names}. Para retomar, reexporte e substitua os arquivos com os mesmos nomes.`
          : 'Exportação cancelada; nenhum pacote foi salvo.');
      } else if (result.savedParts.length === 1) {
        setNotice(`Pacote da biblioteca salvo como “${result.savedParts[0].filename}”.`);
      } else {
        setNotice(`${result.savedParts.length} partes da biblioteca foram salvas: ${result.savedParts.map((part) => part.filename).join(', ')}.`);
      }
    } catch (reason) { setError(errorMessage(reason)); }
    finally { exportAbortController.current = null; setExportProgress(null); }
  }

  async function exportMonsterById(id: string, name: string) {
    setError('');
    setExportProgress({ completed: 0, total: 1, currentMonsterName: name, message: 'Preparando exportação' });
    try {
      const filename = await exportMonster(id, setExportProgress);
      if (filename) setNotice(`Pacote do monstro “${name}” salvo como “${filename}”.`);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setExportProgress(null); }
  }

  if (busy && !runtime && !error) return <main className="loading" role="status">Preparando sua biblioteca…</main>;
  if (runtime?.recoveryRequired) return <main className="startup-error"><section><p className="kicker">RECUPERAÇÃO NECESSÁRIA · SOMENTE LEITURA</p><h1>Não foi possível preparar a pesquisa</h1><p>A projeção local não foi concluída. Seus documentos permanecem preservados; a aplicação está em modo somente leitura.</p>{recoveryFailure && <div className="recovery-diagnostic"><p><strong>Ficha:</strong> {recoveryFailure.monsterId}</p><p><strong>Sistema:</strong> {recoveryFailure.systemCode}</p><p><strong>Erro:</strong> {recoveryFailure.errorCode} — {recoveryFailure.message}</p><p><strong>Correlação:</strong> {recoveryFailure.correlationId}</p><p><strong>Data:</strong> {recoveryFailure.failedAt}</p></div>}<div className="dialog-actions"><button className="primary-button" disabled={busy} onClick={async () => { setBusy(true); try { const result = await retryProjectionBackfill(); setRuntime(result); setRecoveryFailure(result.projectionFailure ?? null); setReadOnly(!!result.recoveryRequired); if (!result.recoveryRequired) { setFavoriteMonsterIds(await initializeFavorites()); await refresh(); } } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); } }}>Tentar novamente</button>{runtime.backupAvailable && <button className="secondary-button" disabled={backupOpening} onClick={async () => { setBackupOpening(true); try { await openProjectionBackupFolder(); } catch (reason) { setError(errorMessage(reason)); } finally { setBackupOpening(false); } }}>Abrir pasta de backup</button>}</div>{error && <p role="alert">{error}</p>}</section></main>;
  if (readOnly) return <main className="startup-error"><section><p className="kicker">ARMAZENAMENTO INDISPONÍVEL</p><h1>Não foi possível abrir seus dados</h1><p>{error}</p><p>A aplicação iniciou em modo somente leitura para proteger os dados existentes. Feche e abra novamente; se o problema continuar, compartilhe o código de correlação com o suporte.</p><button className="secondary-button" onClick={() => window.location.reload()}>Tentar novamente</button></section></main>;

  return <div className="app-shell" data-theme={colorMode}>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">✦</span><span>Biblioteca de<br />Monstros</span></div>
      <nav aria-label="Navegação principal">
        <button className={page !== 'trash' ? 'nav-item active' : 'nav-item'} onClick={() => { setPage('libraries'); setSelected(null); }}>▦ <span>Bibliotecas</span><b>{libraries.length}</b></button>
        <button className={page === 'trash' ? 'nav-item active' : 'nav-item'} onClick={() => { setPage('trash'); setSelected(null); }}>▤ <span>Lixeira</span><b>{trash.length}</b></button>
      </nav>
      <div className="sidebar-foot"><span className="status-dot" /> Armazenamento local<br /><small>{runtime?.environment === 'desktop' ? 'Seus dados ficam neste dispositivo' : 'Modo de demonstração no navegador'}</small></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><span>BESTIÁRIO · {page === 'trash' ? 'LIXEIRA' : page === 'detail' ? 'BIBLIOTECA' : 'COLEÇÃO'}</span><button type="button" className="color-mode-toggle" role="switch" aria-checked={colorMode === 'night'} aria-label={`Modo ${colorMode === 'night' ? 'noturno' : 'diurno'} ativo. Alternar para modo ${colorMode === 'night' ? 'diurno' : 'noturno'}`} title={`Alternar para modo ${colorMode === 'night' ? 'diurno' : 'noturno'}`} onClick={toggleColorMode}><span className="color-mode-icon sun-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.7"/><path d="M12 2v2.1m0 15.8V22M4.93 4.93l1.49 1.49m11.16 11.16 1.49 1.49M2 12h2.1m15.8 0H22M4.93 19.07l1.49-1.49M17.58 6.42l1.49-1.49"/></svg></span><span className="color-mode-track" aria-hidden="true"><span className="color-mode-thumb" /></span><span className="color-mode-icon moon-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20.3 15.2A8.4 8.4 0 0 1 8.8 3.7 8.5 8.5 0 1 0 20.3 15.2Z"/></svg></span></button></header>
      {!notice && error && !editing && <div className="alert" role="alert">{error}<button onClick={() => setError('')} aria-label="Fechar">×</button></div>}
      {notice && <div className={`notice${noticeIsError ? ' notice-error' : ''}`} role={noticeIsError ? 'alert' : 'status'}><span>{notice}</span>{noticeWarnings.length > 0 && <ul aria-label="Avisos e informações da operação">{noticeWarnings.map((message, index) => <li key={`${index}-${message}`}>{message}</li>)}</ul>}<button onClick={dismissNotice} aria-label="Fechar">×</button></div>}

      {page === 'libraries' && !selected && <section className="page-section">
        <div className="page-heading"><div><p className="kicker">SEU ACERVO</p><h1>Bibliotecas</h1><p className="subtitle">Organize seus monstros por sistema e campanha.</p></div><div className="page-heading-actions"><button className="secondary-button portable-action" disabled={readOnly} onClick={() => setPortableImportMode('library')}><span aria-hidden="true">↧</span> Importar biblioteca</button><button className="primary-button" disabled={readOnly} onClick={beginCreate}>＋ <span>Nova biblioteca</span></button></div></div>
        {libraries.length === 0 ? <div className="empty-state"><div className="empty-icon">♧</div><h2>Seu bestiário começa aqui</h2><p>Crie bibliotecas para organizar monstros nos sistemas instalados.</p><button className="primary-button" disabled={readOnly} onClick={beginCreate}>Criar primeira biblioteca</button></div> : <div className="library-grid">{libraries.map((item) => <button className="library-card" key={item.id} onClick={() => void openLibrary(item)}>
          <div className="card-cover">{item.imageDataUrl ? <img src={item.imageDataUrl} alt="" style={{ objectPosition: `${item.cropX}% ${item.cropY}%` }} /> : <span aria-hidden="true">♧</span>}<span className="card-count">{item.activeMonsterCount} monstros</span></div>
          <div className="card-info"><span className="system-label">{item.systemName}{systemRegistry.get(item.systemCode) ? '' : ' · sistema indisponível'}</span><h2>{item.name}</h2><span className="card-open">Abrir biblioteca <span aria-hidden="true">↗</span></span></div>
        </button>)}</div>}
      </section>}

      {page === 'detail' && selected && <section className="page-section">
        <button className="back-link" onClick={() => { monsterListRequest.current++; setMonsterRows([]); setSelected(null); setPage('libraries'); }}>← Voltar às bibliotecas</button>
        <div className="detail-banner">{selected.imageDataUrl ? <img src={selected.imageDataUrl} alt="" style={{ objectPosition: `${selected.cropX}% ${selected.cropY}%` }} /> : <span aria-hidden="true">♧</span>}{selected.imageDataUrl && <button type="button" className="edit-cover-crop" disabled={readOnly || selectedSystemUnavailable} aria-label="Editar recorte da capa" title="Editar recorte da capa" onClick={(event) => { const banner = event.currentTarget.parentElement?.getBoundingClientRect(); if (banner?.height) setCropAspectRatio(banner.width / banner.height); setCropEditorOpen(true); }}>✎</button>}</div>
        <div className="detail-heading"><div><span className="system-label">{selected.systemName}</span><h1>{selected.name}</h1><p className="subtitle">{selected.activeMonsterCount} monstros ativos · {selected.totalMonsterCount} no total</p></div><div className="detail-actions"><button className="secondary-button portable-action" disabled={readOnly || selectedSystemUnavailable} onClick={() => setPortableImportMode('monster')}><span aria-hidden="true">↧</span> Importar monstro</button>{systemModule?.externalImporters?.map((importer) => <button key={importer.descriptor.id} className="secondary-button portable-action" disabled={readOnly || selectedSystemUnavailable} onClick={() => setExternalImportOpen(true)}><span aria-hidden="true">↧</span> {importer.descriptor.displayName}</button>)}<button className="secondary-button portable-action" disabled={selectedSystemUnavailable} onClick={() => void exportSelectedLibrary()}><span aria-hidden="true">↥</span> Exportar biblioteca</button><button className="secondary-button" disabled={readOnly || selectedSystemUnavailable} onClick={() => beginEdit(selected)}>Editar biblioteca</button><button className="danger-button" disabled={readOnly || selectedSystemUnavailable} onClick={() => void removeLibrary(selected)}>Remover</button></div></div>
        {selectedSystemUnavailable ? <div className="empty-state compact" role="status"><h2>Sistema indisponível nesta versão</h2><p>Esta biblioteca e suas fichas permanecem preservadas, mas não podem ser visualizadas ou alteradas sem o módulo compatível. Instale uma versão que inclua <strong>{selected.systemName}</strong> para acessar os dados. As demais bibliotecas continuam disponíveis.</p></div> : <>
        <div className="monster-list-header"><div className="monster-list-tabs" role="tablist" aria-label="Estado dos monstros">{(['active','archived','trashed'] as const).map((status) => <button key={status} role="tab" aria-selected={monsterStatusView === status} className={monsterStatusView === status ? 'monster-list-tab selected' : 'monster-list-tab'} onClick={async () => { setMonsterStatusView(status); setMonsterRecord(null); try { await refreshMonsterRows(selected.id, status); } catch (reason) { setError(errorMessage(reason)); } }}>{status === 'active' ? 'Ativos' : status === 'archived' ? 'Arquivados' : 'Lixeira'}</button>)}</div><div className="monster-header-actions">{monsterStatusView === 'active' && systemModule && <button className="primary-button" onClick={() => void beginCreateMonster()}>＋ Novo monstro</button>}</div></div>
        <MonsterBrowser libraryId={selected.id} facets={systemModule?.facets ?? []} rows={monsterRows} total={monsterTotal} onQueryChange={queryMonsterRows} status={monsterStatusView} favoriteIds={favoriteMonsterIds} onToggleFavorite={(item) => void toggleFavoriteMonster(item.id)} onOpen={(item) => void openMonster(item)} onRestore={(item) => void restoreTrashedMonster(item)} onDelete={(item) => { setMonsterDelete(item); setMonsterDeleteName(''); }} onRemove={(item) => void trashMonster(item)} onExport={(item) => void exportMonsterById(item.id, item.name)} />
        {monsterRows.length === 0 && monsterStatusView === 'active' && systemModule && <button className="primary-button" onClick={() => void beginCreateMonster()}>Cadastrar primeiro monstro</button>}
        </>}
      </section>}

      {page === 'trash' && <section className="page-section">
        <div className="page-heading"><div><p className="kicker">RECUPERAÇÃO</p><h1>Lixeira</h1><p className="subtitle">Bibliotecas removidas podem ser restauradas por até 30 dias.</p></div></div>
        {trash.length === 0 ? <div className="empty-state compact"><div className="empty-icon">▤</div><h2>A lixeira está vazia</h2><p>Bibliotecas removidas aparecerão aqui.</p></div> : <div className="trash-list">{trash.map((item) => { const unavailable = !systemRegistry.get(item.systemCode); return <article className="trash-row" key={item.id}><div className="mini-cover">{item.imageDataUrl ? <img src={item.imageDataUrl} alt="" /> : '♧'}</div><div className="trash-name"><h2>{item.name}</h2><span>{item.systemName}{unavailable ? ' · sistema indisponível' : ''} · expira em {item.purgeAfter ? new Date(item.purgeAfter).toLocaleDateString('pt-BR') : '—'}</span></div><button className="secondary-button" disabled={readOnly || unavailable} onClick={() => void restore(item.id)}>Restaurar</button><button className="danger-button" disabled={readOnly || unavailable} onClick={() => { setSelected(item); setDeleteName(''); }}>Excluir definitivamente</button></article>; })}</div>}
      </section>}

      {busy && <div className="busy-indicator" role="status">Salvando…</div>}
    </main>

    {editing !== false && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) requestCloseEditor(); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="library-dialog-title">
      <button className="dialog-close" onClick={requestCloseEditor} aria-label="Fechar">×</button><p className="kicker">{editing ? 'CONFIGURAÇÃO' : 'NOVO ACERVO'}</p><h2 id="library-dialog-title">{editing ? 'Editar biblioteca' : 'Nova biblioteca'}</h2><p className="dialog-copy">Escolha um nome, um sistema de regras e, se quiser, uma capa.</p>
      <form id="library-form" onSubmit={(event) => void submitForm(event)}>
        <label>Nome da biblioteca<input autoFocus required maxLength={120} value={draft.name} onChange={(event) => setDraft((old) => ({ ...old, name: event.target.value }))} placeholder="Ex.: Criaturas das Terras Sombrias" /></label>
        <label>Sistema<select value={draft.systemCode} disabled={!!editing?.totalMonsterCount} onChange={(event) => setDraft((old) => ({ ...old, systemCode: event.target.value as SystemCode }))}>{systemRegistry.list().map((descriptor) => <option key={descriptor.code} value={descriptor.code}>{descriptor.displayName}</option>)}</select></label>
        {editing?.totalMonsterCount ? <small className="field-hint">O sistema fica bloqueado depois da inclusão de monstros.</small> : null}
        <div className="cover-picker"><div className="cover-preview">{shownImage && !draft.removeImage ? <img src={shownImage} alt="Prévia da capa" /> : <span>♧</span>}</div><div><strong>Capa da biblioteca</strong><p>JPEG, PNG ou WebP · até 10 MiB</p><label className="upload-button">{shownImage && !draft.removeImage ? 'Trocar imagem' : 'Escolher imagem'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void chooseImage(event.target.files?.[0])} /></label>{editing?.imageDataUrl && !draft.removeImage && <button type="button" className="remove-image" onClick={() => setDraft((old) => ({ ...old, imageDataUrl: null, removeImage: true }))}>Remover capa</button>}</div></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" className="secondary-button" onClick={requestCloseEditor}>Cancelar</button><button className="primary-button" disabled={busy || readOnly}>{editing ? 'Salvar alterações' : 'Criar biblioteca'}</button></div>
      </form>
    </section></div>}

    {pendingClose && <div className="modal-backdrop"><section className="dialog small-dialog" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title"><h2 id="unsaved-title">Alterações não salvas</h2><p>Deseja salvar as alterações antes de sair?</p><div className="dialog-actions"><button className="secondary-button" onClick={() => void closeEditor('continue')}>Continuar editando</button><button className="danger-button" onClick={() => void closeEditor('discard')}>Descartar</button><button className="primary-button" onClick={() => void closeEditor('save')}>Salvar</button></div></section></div>}

    {portableImportMode && <div className="modal-backdrop"><PortableImportWizard mode={portableImportMode} targetLibraryId={portableImportMode === 'monster' ? selected?.id : undefined} onCancel={() => setPortableImportMode(null)} onCompleted={completePortableImport} /></div>}
    {externalImportOpen && selected && <div className="modal-backdrop"><ExternalImportWizard registry={systemRegistry} targetLibraryId={selected.id} targetSystemCode={selected.systemCode} onCancel={() => setExternalImportOpen(false)} onCompleted={completeExternalImport} /></div>}
    {exportProgress && <OperationProgressDialog operation="exportação" currentMonsterName={exportProgress.currentMonsterName} completed={exportProgress.completed} total={exportProgress.total} message={exportProgress.message} partIndex={exportProgress.partIndex} partCount={exportProgress.partCount} elapsedMs={exportProgress.elapsedMs} estimatedBytes={exportProgress.estimatedBytes} savedBytes={exportProgress.savedBytes} peakHeapUsedBytes={exportProgress.peakHeapUsedBytes} onCancel={exportAbortController.current ? () => exportAbortController.current?.abort() : undefined} />}
    {cropEditorOpen && selected?.imageDataUrl && <CoverCropEditor image={selected.imageDataUrl} aspectRatio={cropAspectRatio} cropX={selected.cropX} cropY={selected.cropY} onCancel={() => setCropEditorOpen(false)} onSave={saveCoverCrop} />}

    {page === 'trash' && selected && <div className="modal-backdrop"><section className="dialog small-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-title"><button className="dialog-close" onClick={() => setSelected(null)} aria-label="Fechar">×</button><p className="kicker">AÇÃO IRREVERSÍVEL</p><h2 id="delete-title">Excluir biblioteca?</h2><p>Imagens e dados de <strong>{selected.name}</strong> serão removidos definitivamente. Digite o nome exato para confirmar.</p><label>Nome da biblioteca<input autoFocus value={deleteName} onChange={(event) => setDeleteName(event.target.value)} /></label>{error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => { setSelected(null); setError(''); }}>Cancelar</button><button className="danger-button" disabled={deleteName !== selected.name || busy} onClick={() => void permanentlyDelete(selected)}>Excluir definitivamente</button></div></section></div>}
    {monsterRecord && SystemViewer && <div className="monster-sheet-overlay"><SystemViewer record={{ document: monsterRecord.document as CoreMonsterDocument, imageDataUrl: monsterRecord.imageDataUrl }} titleAccessory={<FavoriteStar favorite={favoriteMonsterIds.includes(monsterRecord.document.id)} onToggle={() => toggleFavoriteMonster(monsterRecord.document.id)} label={monsterRecord.document.name} />} onClose={() => setMonsterRecord(null)} onEdit={() => { setMonsterError(''); setMonsterDraft(null); setMonsterEditor(monsterRecord); }} onArchive={(archived) => void archiveMonster(archived)} onTrash={() => { const item = monsterRows.find((row) => row.id === monsterRecord.document.id); if (item) void trashMonster(item); }} onExport={() => void exportMonsterById(monsterRecord.document.id, monsterRecord.document.name)} /></div>}
    {monsterEditor !== false && selected && SystemEditor && <div className="monster-editor-overlay"><section className="monster-editor" role="dialog" aria-modal="true" aria-label={monsterEditor ? 'Editar monstro' : 'Novo monstro'}><SystemEditor key={monsterEditor?.document.id ?? `new-${selected.id}`} initial={(monsterEditor?.document ?? monsterDraft ?? undefined) as CoreMonsterDocument | undefined} initialImage={monsterEditor?.imageDataUrl ?? null} saving={monsterSaving} serverError={monsterError} onNotice={(message, isError) => setNotice(message, [], isError)} onCancel={() => { setMonsterEditor(false); setMonsterDraft(null); setMonsterError(''); }} onSave={(document, imageDataUrl, removeImage) => saveMonster(document as MonsterDocument, imageDataUrl, removeImage)} /></section></div>}
    {monsterDelete && <div className="modal-backdrop"><section className="dialog small-dialog" role="alertdialog" aria-modal="true" aria-labelledby="monster-delete-title"><button className="dialog-close" onClick={() => setMonsterDelete(null)} aria-label="Fechar">×</button><p className="kicker">AÇÃO IRREVERSÍVEL</p><h2 id="monster-delete-title">Excluir monstro?</h2><p>Os dados e a imagem de <strong>{monsterDelete.name}</strong> serão removidos definitivamente. Digite o nome exato para confirmar.</p><label>Nome do monstro<input autoFocus value={monsterDeleteName} onChange={(event) => setMonsterDeleteName(event.target.value)} /></label><div className="dialog-actions"><button className="secondary-button" onClick={() => setMonsterDelete(null)}>Cancelar</button><button className="danger-button" disabled={monsterDeleteName !== monsterDelete.name} onClick={() => void permanentlyDeleteMonster(monsterDelete)}>Excluir definitivamente</button></div></section></div>}
  </div>;
}

export { App };
