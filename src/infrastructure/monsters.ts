import { invoke, isTauri } from '@tauri-apps/api/core';
import { registeredSystems } from '../generated/system-registry';
import { SystemRegistry } from '../core/systems/registry';
import { isValidationBlocking, validationInfos, validationNotices, validationWarnings } from '../core/systems/validation';
import type { ContractValidation, CoreMonsterDocument, RpgSystemModule } from '../core/systems/system-module';
import { readFavoriteMonsterIds } from '../core/preferences/favorites';
import { resolveActiveBrowserLibrary, updateBrowserLibraryMonsterCounts } from './libraries';

export type MonsterDocument = CoreMonsterDocument;

export type MonsterStatus = 'active' | 'archived' | 'trashed';
export interface MonsterSummary {
  id: string;
  libraryId: string;
  name: string;
  secondaryLabel: string | null;
  searchText?: string[];
  status: MonsterStatus;
  imageDataUrl: string | null;
  updatedAt: string;
  createdAt: string;
  rowVersion: number;
  facets: Record<string, string[]>;
  favorite: boolean;
}
export interface MonsterListQuery {
  libraryId: string;
  status: MonsterStatus | 'all';
  search?: string;
  facets?: Record<string, readonly string[]>;
  favoriteOnly?: boolean;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}
export interface MonsterPage { items: MonsterSummary[]; total: number; page: number; pageSize: number }
export interface MonsterExportReferencePage { items: MonsterExportReference[]; total: number; page: number; pageSize: number }
export interface MonsterExportReference { id: string; name: string; status: 'active' | 'archived'; createdAt: string; updatedAt: string; rowVersion: number }
export interface MonsterRecord { document: MonsterDocument; imageDataUrl: string | null; validationNotices?: string[]; validationWarnings?: string[]; validationInfos?: string[] }
interface StoredMonster { document: MonsterDocument; imageDataUrl: string | null; previousStatus: 'active' | 'archived' | null }
type MonsterInput = MonsterDocument;

const STORAGE_KEY = 'bmd.stage3.monsters';
let memoryMonsters: StoredMonster[] = [];
let preferMemoryMonsters = false;
const registry = new SystemRegistry(registeredSystems);

function readBrowserMonsters(): StoredMonster[] {
  if (preferMemoryMonsters) return memoryMonsters;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return memoryMonsters;
    const stored = storage.getItem(STORAGE_KEY);
    if (!stored) return memoryMonsters;
    memoryMonsters = JSON.parse(stored) as StoredMonster[];
    return memoryMonsters;
  } catch {
    preferMemoryMonsters = true;
    return memoryMonsters;
  }
}

function writeBrowserMonsters(monsters: StoredMonster[]): void {
  memoryMonsters = monsters;
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      preferMemoryMonsters = true;
      return;
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(monsters));
    preferMemoryMonsters = false;
  } catch {
    preferMemoryMonsters = true;
    // Vitest and restricted browser contexts use the in-memory fallback.
  }
}

function syncBrowserLibraryCounts(libraryId: string, monsters = readBrowserMonsters()): void {
  const related = monsters.filter((item) => item.document.libraryId === libraryId);
  updateBrowserLibraryMonsterCounts(libraryId, related.filter((item) => item.document.status === 'active').length, related.length);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key.normalize('NFC'))}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(typeof value === 'string' ? value.normalize('NFC') : value);
}

function withHash<T extends MonsterDocument>(document: T): T {
  const copy = structuredClone(document) as T;
  const hashInput = { ...copy } as Record<string, unknown>;
  delete hashInput.contentHash; delete hashInput.updatedAt; delete hashInput.rowVersion;
  if (hashInput.image && typeof hashInput.image === 'object') {
    const image = { ...(hashInput.image as Record<string, unknown>) };
    delete image.path;
    hashInput.image = image;
  }
  // The browser adapter is a UI prototype; native Rust computes SHA-256 for persisted desktop records.
  let hash = 2166136261;
  for (const char of canonical(hashInput)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  copy.contentHash = hash.toString(16).padStart(8, '0').repeat(8);
  return copy;
}

type MonsterWriteAuthority = Pick<MonsterDocument, 'systemCode' | 'schemaKey'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function prepareBrowserWriteDocument(document: MonsterDocument, module: RpgSystemModule, authority?: MonsterWriteAuthority): { document: MonsterDocument; validation: ContractValidation } {
  const source = structuredClone(document) as unknown;
  if (!isRecord(source)) throw { code: 'MONSTER_SCHEMA_INVALID', message: 'O documento da ficha precisa ser um objeto.' };
  const descriptor = module.descriptor;
  const monsterDescriptor = descriptor.monster;
  if (authority && source.systemCode !== authority.systemCode) {
    throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha não pode ser alterado.' };
  }
  if (source.systemCode !== descriptor.code) {
    throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha precisa corresponder ao módulo.' };
  }
  if (authority && source.schemaKey !== authority.schemaKey) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A chave de schema da ficha não pode ser alterada.' };
  }
  if (source.schemaKey !== monsterDescriptor.schemaKey) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A chave de schema da ficha não corresponde ao sistema.' };
  }
  if (!Number.isInteger(source.schemaVersion)) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A versão de schema da ficha é inválida.' };
  }
  const sourceVersion = source.schemaVersion as number;
  if (!monsterDescriptor.supportedSchemaVersions.includes(sourceVersion)) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A versão de schema da ficha não é suportada.' };
  }
  if (sourceVersion > monsterDescriptor.currentSchemaVersion) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A versão de schema da ficha é mais recente que a suportada.' };
  }

  const sourceValidation = module.validateDocument(source);
  if (isValidationBlocking(sourceValidation)) throw { code: 'MONSTER_SCHEMA_INVALID', message: sourceValidation.issues.map((issue) => issue.message).join('\n') };
  const migrated = sourceVersion < monsterDescriptor.currentSchemaVersion
    ? module.migrateDocument(source, sourceVersion) as unknown
    : source;
  if (!isRecord(migrated)
    || migrated.systemCode !== descriptor.code
    || migrated.schemaKey !== monsterDescriptor.schemaKey
    || migrated.schemaVersion !== monsterDescriptor.currentSchemaVersion) {
    throw { code: 'MONSTER_SCHEMA_INVALID', message: 'A migração não produziu o cabeçalho de schema vigente.' };
  }
  const currentValidation = module.validateDocument(migrated);
  if (isValidationBlocking(currentValidation)) throw { code: 'MONSTER_SCHEMA_INVALID', message: currentValidation.issues.map((issue) => issue.message).join('\n') };
  return { document: migrated as unknown as MonsterDocument, validation: currentValidation };
}

async function summary(item: StoredMonster, systems: SystemRegistry): Promise<MonsterSummary> {
  const module = await systems.load(item.document.systemCode);
  const projection = module.project(item.document);
  return {
    id: item.document.id,
    libraryId: item.document.libraryId,
    name: item.document.name,
    secondaryLabel: projection.secondaryLabel,
    searchText: projection.searchText,
    status: item.document.status,
    imageDataUrl: item.imageDataUrl,
    updatedAt: item.document.updatedAt,
    createdAt: item.document.createdAt,
    rowVersion: item.document.rowVersion ?? 1,
    facets: Object.fromEntries(module.facets.map(({ key }) => [key, projection.facets.filter((facet) => facet.key === key).map((facet) => facet.value)])),
    favorite: readFavoriteIds().includes(item.document.id),
  };
}

function readFavoriteIds(): string[] {
  return readFavoriteMonsterIds();
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/u).filter(Boolean).join(' ');
}

function compareName(left: MonsterSummary, right: MonsterSummary, direction: 'asc' | 'desc'): number {
  const a = normalizeSearch(left.name);
  const b = normalizeSearch(right.name);
  const byName = a.localeCompare(b, 'pt-BR') * (direction === 'asc' ? 1 : -1);
  return byName || left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

export async function queryMonsters(input: MonsterListQuery, systems: SystemRegistry = registry): Promise<MonsterPage> {
  const query = { search: '', facets: {}, favoriteOnly: false, sortDirection: 'asc' as const, page: 0, pageSize: 100, ...input };
  if (isTauri()) return invoke<MonsterPage>('monster_list', { query });
  const all = await Promise.all(readBrowserMonsters()
    .filter((item) => item.document.libraryId === query.libraryId && (query.status === 'all' || item.document.status === query.status))
    .map((item) => summary(item, systems)));
  const needle = normalizeSearch(query.search);
  const filtered = all.filter((row) => (!needle || normalizeSearch([row.name, row.secondaryLabel ?? '', ...(row.searchText ?? [])].join(' ')).includes(needle))
    && (!query.favoriteOnly || row.favorite)
    && Object.entries(query.facets).every(([key, values]) => values.length === 0 || values.some((value) => row.facets[key]?.includes(value))));
  filtered.sort((left, right) => compareName(left, right, query.sortDirection));
  const start = query.page * query.pageSize;
  return { items: filtered.slice(start, start + query.pageSize), total: filtered.length, page: query.page, pageSize: query.pageSize };
}

export async function listMonsters(libraryId: string, status: MonsterStatus | 'all' = 'active'): Promise<MonsterSummary[]> {
  const items: MonsterSummary[] = [];
  let page = 0;
  let total = 0;
  do {
    const result = await queryMonsters({ libraryId, status, page, pageSize: 100 });
    items.push(...result.items);
    total = result.total;
    page += 1;
  } while (items.length < total);
  return items;
}

function compareExportReferences(left: MonsterExportReference, right: MonsterExportReference): number {
  const sortName = (name: string) => name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
  const a = sortName(left.name);
  const b = sortName(right.name);
  return (a < b ? -1 : a > b ? 1 : 0)
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id);
}

function throwIfExportReferencesAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('PACKAGE_EXPORT_CANCELLED');
  error.name = 'AbortError';
  throw error;
}

/** Returns only export metadata. Native queries page database columns without images or projections. */
export async function listMonsterExportReferences(libraryId: string, signal?: AbortSignal): Promise<MonsterExportReference[]> {
  const references: MonsterExportReference[] = [];
  throwIfExportReferencesAborted(signal);
  if (isTauri()) {
    for (const status of ['active', 'archived'] as const) {
      let page = 0;
      let total = 0;
      do {
        throwIfExportReferencesAborted(signal);
        const result = await invoke<MonsterExportReferencePage>('monster_export_reference_page', {
          query: { libraryId, status, page, pageSize: 100 },
        });
        throwIfExportReferencesAborted(signal);
        references.push(...result.items);
        total = result.total;
        page += 1;
      } while (page * 100 < total);
    }
  } else {
    // Browser storage is an in-memory JSON collection; scan it once and project metadata only.
    // Do not call queryMonsters here: it creates image/facet/search summaries for every row per page.
    throwIfExportReferencesAborted(signal);
    const storedMonsters = readBrowserMonsters();
    throwIfExportReferencesAborted(signal);
    for (const item of storedMonsters) {
      const { document } = item;
      if (document.libraryId !== libraryId || (document.status !== 'active' && document.status !== 'archived')) continue;
      references.push({
        id: document.id,
        name: document.name,
        status: document.status,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
        rowVersion: document.rowVersion ?? 1,
      });
    }
  }
  throwIfExportReferencesAborted(signal);
  references.sort(compareExportReferences);
  return references;
}

export async function getMonster(id: string): Promise<MonsterRecord> {
  if (isTauri()) return invoke<MonsterRecord>('monster_get', { id });
  const item = readBrowserMonsters().find((candidate) => candidate.document.id === id && candidate.document.status !== 'trashed');
  if (!item) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  return { document: structuredClone(item.document), imageDataUrl: item.imageDataUrl };
}

export async function createMonster(libraryId: string, document: MonsterInput, imageDataUrl: string | null, systems: SystemRegistry = registry): Promise<MonsterRecord> {
  const module = await systems.load(document.systemCode);
  const sourceValidation = module.validateDocument(document);
  if (isValidationBlocking(sourceValidation)) throw { code: 'MONSTER_SCHEMA_INVALID', message: sourceValidation.issues.map((issue) => issue.message).join('\n') };
  if (isTauri()) {
    const saved = await invoke<MonsterRecord>('monster_create', { libraryId, document, imageDataUrl });
    return { ...saved, validationNotices: validationNotices(sourceValidation), validationWarnings: validationWarnings(sourceValidation), validationInfos: validationInfos(sourceValidation) };
  }
  const library = resolveActiveBrowserLibrary(libraryId);
  if (!library) throw { code: 'LIBRARY_NOT_FOUND', message: 'A biblioteca nao foi encontrada ou esta na lixeira.' };
  if (library.systemCode !== document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha precisa corresponder ao sistema da biblioteca.' };
  const { document: migrated, validation } = prepareBrowserWriteDocument(document, module);
  const now = new Date().toISOString();
  const saved = withHash({ ...migrated, id: crypto.randomUUID(), libraryId, status: 'active', image: null, createdAt: now, updatedAt: now, rowVersion: 1 } as MonsterDocument);
  const updated = [...readBrowserMonsters(), { document: saved, imageDataUrl, previousStatus: null }];
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(libraryId, updated);
  return { document: structuredClone(saved), imageDataUrl, validationNotices: validationNotices(validation), validationWarnings: validationWarnings(validation), validationInfos: validationInfos(validation) };
}

export async function updateMonster(id: string, document: MonsterInput, imageDataUrl: string | null, removeImage: boolean, expectedRowVersion: number, systems: SystemRegistry = registry): Promise<MonsterRecord> {
  if (removeImage && imageDataUrl !== null) {
    throw { code: 'INVALID_IMAGE_OPERATION', message: 'Escolha uma imagem nova ou remova a imagem atual, mas n??o fa??a as duas a????es juntas.' };
  }
  if (isTauri()) {
    const module = await systems.load(document.systemCode);
    const validation = module.validateDocument(document);
    if (isValidationBlocking(validation)) throw { code: 'MONSTER_SCHEMA_INVALID', message: validation.issues.map((issue) => issue.message).join('\n') };
    const saved = await invoke<MonsterRecord>('monster_update', { id, document, imageDataUrl, removeImage, expectedRowVersion });
    return { ...saved, validationNotices: validationNotices(validation), validationWarnings: validationWarnings(validation), validationInfos: validationInfos(validation) };
  }
  const initialItems = readBrowserMonsters();
  const initial = initialItems.find((item) => item.document.id === id && item.document.status !== 'trashed');
  if (!initial) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro n??o encontrado.' };
  if ((initial.document.rowVersion ?? 1) !== expectedRowVersion) throw { code: 'CONFLICT_ROW_VERSION', message: 'A ficha foi alterada. Recarregue e tente novamente.' };
  if (document.systemCode !== initial.document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha n??o pode ser alterado.' };
  const initialLibrary = resolveActiveBrowserLibrary(initial.document.libraryId);
  if (!initialLibrary) throw { code: 'LIBRARY_NOT_FOUND', message: 'A biblioteca n??o foi encontrada ou est?? na lixeira.' };
  if (initialLibrary.systemCode !== initial.document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha precisa corresponder ao sistema da biblioteca.' };
  const module = await systems.load(initial.document.systemCode);

  // Registry loading is asynchronous; refresh the record before preparing or writing to avoid clobbering a newer edit.
  const items = readBrowserMonsters();
  const current = items.find((item) => item.document.id === id && item.document.status !== 'trashed');
  if (!current) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  if ((current.document.rowVersion ?? 1) !== expectedRowVersion) throw { code: 'CONFLICT_ROW_VERSION', message: 'A ficha foi alterada. Recarregue e tente novamente.' };
  if (document.systemCode !== current.document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha não pode ser alterado.' };
  const currentLibrary = resolveActiveBrowserLibrary(current.document.libraryId);
  if (!currentLibrary) throw { code: 'LIBRARY_NOT_FOUND', message: 'A biblioteca não foi encontrada ou está na lixeira.' };
  if (currentLibrary.systemCode !== current.document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha precisa corresponder ao sistema da biblioteca.' };
  const { document: migrated, validation } = prepareBrowserWriteDocument(document, module, {
    systemCode: current.document.systemCode,
    schemaKey: current.document.schemaKey,
  });
  const now = new Date().toISOString();
  const saved = withHash({ ...migrated, id, libraryId: current.document.libraryId, status: current.document.status, image: null, createdAt: current.document.createdAt, updatedAt: now, rowVersion: expectedRowVersion + 1 });
  const preview = removeImage ? null : imageDataUrl ?? current.imageDataUrl;
  writeBrowserMonsters(items.map((item) => item.document.id === id ? { ...item, document: saved, imageDataUrl: preview } : item));
  return { document: structuredClone(saved), imageDataUrl: preview, validationNotices: validationNotices(validation), validationWarnings: validationWarnings(validation), validationInfos: validationInfos(validation) };
}

export async function setMonsterArchived(id: string, archived: boolean, expectedRowVersion: number): Promise<MonsterRecord> {
  if (isTauri()) return invoke<MonsterRecord>('monster_set_archived', { id, archived, expectedRowVersion });
  const items = readBrowserMonsters();
  const current = items.find((item) => item.document.id === id && item.document.status !== 'trashed');
  if (!current) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  if ((current.document.rowVersion ?? 1) !== expectedRowVersion) throw { code: 'CONFLICT_ROW_VERSION', message: 'A ficha foi alterada. Recarregue e tente novamente.' };
  const document = withHash({ ...current.document, status: archived ? 'archived' : 'active', updatedAt: new Date().toISOString(), rowVersion: expectedRowVersion + 1 });
  const updated = items.map((item) => item.document.id === id ? { ...item, document } : item);
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(current.document.libraryId, updated);
  return { document, imageDataUrl: current.imageDataUrl };
}

export async function moveMonsterToTrash(id: string, expectedRowVersion: number): Promise<void> {
  if (isTauri()) return invoke('monster_move_to_trash', { id, expectedRowVersion });
  const items = readBrowserMonsters();
  const current = items.find((item) => item.document.id === id && item.document.status !== 'trashed');
  if (!current) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  if ((current.document.rowVersion ?? 1) !== expectedRowVersion) throw { code: 'CONFLICT_ROW_VERSION', message: 'A ficha foi alterada. Recarregue e tente novamente.' };
  const now = new Date().toISOString();
  const document = withHash({ ...current.document, status: 'trashed', updatedAt: now, rowVersion: expectedRowVersion + 1 });
  const updated = items.map((item) => item.document.id === id ? { ...item, document, previousStatus: current.document.status === 'trashed' ? 'active' : current.document.status } : item);
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(current.document.libraryId, updated);
}

export async function restoreMonster(id: string): Promise<void> {
  if (isTauri()) return invoke('monster_restore', { id });
  const items = readBrowserMonsters();
  const current = items.find((item) => item.document.id === id && item.document.status === 'trashed');
  if (!current) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado na lixeira.' };
  const document = withHash({ ...current.document, status: current.previousStatus ?? 'active', updatedAt: new Date().toISOString(), rowVersion: (current.document.rowVersion ?? 1) + 1 });
  const updated = items.map((item) => item.document.id === id ? { ...item, document, previousStatus: null } : item);
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(current.document.libraryId, updated);
}

export async function deleteMonsterPermanently(id: string, confirmationName: string): Promise<void> {
  if (isTauri()) return invoke('monster_delete_permanently', { id, confirmationName });
  const items = readBrowserMonsters();
  const target = items.find((item) => item.document.id === id && item.document.status === 'trashed');
  if (!target) throw { code: 'MONSTER_NOT_FOUND', message: 'Mova o monstro para a lixeira primeiro.' };
  if (target.document.name !== confirmationName) throw { code: 'CONFIRMATION_NAME_MISMATCH', message: 'Digite o nome exato do monstro para confirmar.' };
  const updated = items.filter((item) => item.document.id !== id);
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(target.document.libraryId, updated);
}
