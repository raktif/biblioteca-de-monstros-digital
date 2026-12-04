import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import { validateMonster } from '../domain/validation';
import { updateBrowserLibraryMonsterCounts } from './libraries';

export type MonsterDocument = Add2EMonster | ShadowlordsMonster;

export type MonsterStatus = 'active' | 'archived' | 'trashed';
export interface MonsterSummary {
  id: string;
  libraryId: string;
  name: string;
  editorialCategory: string | null;
  status: MonsterStatus;
  imageDataUrl: string | null;
  updatedAt: string;
  createdAt: string;
  rowVersion: number;
  terrains: string[];
  activityPeriods: string[];
}
export interface MonsterRecord { document: MonsterDocument; imageDataUrl: string | null }
interface StoredMonster { document: MonsterDocument; imageDataUrl: string | null; previousStatus: 'active' | 'archived' | null }
type MonsterInput = MonsterDocument;

const STORAGE_KEY = 'bmd.stage3.monsters';
let memoryMonsters: StoredMonster[] = [];

function readBrowserMonsters(): StoredMonster[] {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) as StoredMonster[] : memoryMonsters;
  } catch { return memoryMonsters; }
}

function writeBrowserMonsters(monsters: StoredMonster[]): void {
  memoryMonsters = monsters;
  try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(monsters)); } catch { /* in-memory fallback */ }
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

function getBrowserLibrary(id: string, fallbackSystem: string): { systemCode: string; deletedAt: string | null } {
  try {
    const stored = globalThis.localStorage?.getItem('bmd.stage2.libraries');
    const library = stored ? (JSON.parse(stored) as { id: string; systemCode: string; deletedAt: string | null }[]).find((item) => item.id === id) : undefined;
    if (library) return library;
  } catch { /* use no mock parent when browser storage is unavailable */ }
  return { systemCode: fallbackSystem, deletedAt: null };
}

function summary(item: StoredMonster): MonsterSummary {
  return {
    id: item.document.id, libraryId: item.document.libraryId, name: item.document.name,
    editorialCategory: item.document.systemCode === 'add2e'
      ? item.document.editorialCategory
      : item.document.descriptors.join(', ') || null,
    status: item.document.status,
    imageDataUrl: item.imageDataUrl, updatedAt: item.document.updatedAt, createdAt: item.document.createdAt,
    rowVersion: item.document.rowVersion ?? 1,
    terrains: item.document.profiles.flatMap((profile) => profile.terrains.map((entry) => entry.code)),
    activityPeriods: item.document.profiles.flatMap((profile) => profile.activityPeriods.map((entry) => entry.code)),
  };
}

export async function listMonsters(libraryId: string, status: MonsterStatus | 'all' = 'active'): Promise<MonsterSummary[]> {
  if (isTauri()) return invoke<MonsterSummary[]>('monster_list', { libraryId, status });
  return readBrowserMonsters().filter((item) => item.document.libraryId === libraryId && (status === 'all' || item.document.status === status)).map(summary).sort((a, b) => a.name.normalize('NFD').localeCompare(b.name.normalize('NFD'), 'pt-BR'));
}

export async function getMonster(id: string): Promise<MonsterRecord> {
  if (isTauri()) return invoke<MonsterRecord>('monster_get', { id });
  const item = readBrowserMonsters().find((candidate) => candidate.document.id === id && candidate.document.status !== 'trashed');
  if (!item) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  return { document: structuredClone(item.document), imageDataUrl: item.imageDataUrl };
}

export async function createMonster(libraryId: string, document: MonsterInput, imageDataUrl: string | null): Promise<MonsterRecord> {
  const validation = validateMonster(document);
  if (!validation.valid) throw { code: 'MONSTER_SCHEMA_INVALID', message: validation.issues.join('\n') };
  if (isTauri()) return invoke<MonsterRecord>('monster_create', { libraryId, document, imageDataUrl });
  const library = getBrowserLibrary(libraryId, document.systemCode);
  if (library.deletedAt) throw { code: 'LIBRARY_NOT_FOUND', message: 'A biblioteca está na lixeira.' };
  if (library.systemCode !== document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha precisa corresponder ao sistema da biblioteca.' };
  const now = new Date().toISOString();
  const saved = withHash({ ...document, id: crypto.randomUUID(), libraryId, schemaKey: `${document.systemCode}.monster`, schemaVersion: 1, status: 'active', image: null, createdAt: now, updatedAt: now, rowVersion: 1 } as MonsterDocument);
  const updated = [...readBrowserMonsters(), { document: saved, imageDataUrl, previousStatus: null }];
  writeBrowserMonsters(updated);
  syncBrowserLibraryCounts(libraryId, updated);
  return { document: structuredClone(saved), imageDataUrl };
}

export async function updateMonster(id: string, document: MonsterInput, imageDataUrl: string | null, removeImage: boolean, expectedRowVersion: number): Promise<MonsterRecord> {
  const validation = validateMonster(document);
  if (!validation.valid) throw { code: 'MONSTER_SCHEMA_INVALID', message: validation.issues.join('\n') };
  if (isTauri()) return invoke<MonsterRecord>('monster_update', { id, document, imageDataUrl, removeImage, expectedRowVersion });
  const items = readBrowserMonsters();
  const current = items.find((item) => item.document.id === id && item.document.status !== 'trashed');
  if (!current) throw { code: 'MONSTER_NOT_FOUND', message: 'Monstro não encontrado.' };
  if ((current.document.rowVersion ?? 1) !== expectedRowVersion) throw { code: 'CONFLICT_ROW_VERSION', message: 'A ficha foi alterada. Recarregue e tente novamente.' };
  const now = new Date().toISOString();
  if (document.systemCode !== current.document.systemCode) throw { code: 'MONSTER_SYSTEM_MISMATCH', message: 'O sistema da ficha não pode ser alterado.' };
  const saved = withHash({ ...document, id, libraryId: current.document.libraryId, status: current.document.status, image: null, createdAt: current.document.createdAt, updatedAt: now, rowVersion: expectedRowVersion + 1 });
  const preview = removeImage ? null : imageDataUrl ?? current.imageDataUrl;
  writeBrowserMonsters(items.map((item) => item.document.id === id ? { ...item, document: saved, imageDataUrl: preview } : item));
  return { document: structuredClone(saved), imageDataUrl: preview };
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
