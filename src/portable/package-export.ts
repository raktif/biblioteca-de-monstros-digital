import { unzipSync, zip } from 'fflate';
import type { Library } from '../infrastructure/libraries';
import { getMonster, listMonsterExportReferences, type MonsterExportReference, type MonsterRecord } from '../infrastructure/monsters';
import { listLibraries } from '../infrastructure/libraries';
import { SystemRegistry } from '../core/systems/registry';
import { isValidationBlocking } from '../core/systems/validation';
import { registeredSystems } from '../generated/system-registry';
import { validatePortableV2Manifest, validatePortableV2Monster, validatePortableV2Library } from '../generated/ajv-portable-validators';
import { inspectZipDirectory } from './zip-directory';
import { PACKAGE_LIMITS, validatePackageInventory } from './package-security';
import type { PortableImageRef, PortableManifest } from './types';

type FileEntry = { path: string; role: 'library-data' | 'monster-data' | 'library-image' | 'monster-image'; mediaType: string; bytes: Uint8Array };
export type ExportProgress = {
  completed: number;
  total: number;
  currentMonsterName: string | null;
  message: string;
  phase?: 'preparing' | 'building' | 'saving';
  partIndex?: number;
  partCount?: number;
  elapsedMs?: number;
  estimatedBytes?: number;
  savedBytes?: number;
  heapUsedBytes?: number | null;
  peakHeapUsedBytes?: number | null;
};
type ProgressCallback = (progress: ExportProgress) => void;
const registry = new SystemRegistry(registeredSystems);
const EXPORT_PART_TARGET_UNCOMPRESSED_BYTES = 64 * 1024 ** 2;
const EXPORT_MANIFEST_OVERHEAD_PER_FILE_BYTES = 512;
const EXPORT_LIBRARY_METADATA_OVERHEAD_PER_MONSTER_BYTES = 256;
const EXPORT_FIXED_METADATA_OVERHEAD_BYTES = 16 * 1024;

export type LibraryPackagePart = {
  bytes: Uint8Array;
  filename: string;
  partIndex: number;
  partCount: number;
  monsterCount: number;
  estimatedUncompressedBytes: number;
};

export type SavedLibraryPart = { filename: string; partIndex: number; partCount: number; monsterCount: number; zipBytes: number };
export type LibraryExportResult = { savedParts: SavedLibraryPart[]; cancelled: boolean; partCount: number };

export class LibraryExportError extends Error {
  constructor(message: string, readonly savedParts: SavedLibraryPart[], readonly partIndex: number, readonly partCount: number, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LibraryExportError';
  }
}

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

function parseDataUrl(value: string): { mediaType: string; bytes: Uint8Array } {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([\s\S]+)$/i.exec(value);
  if (!match) throw new Error('A imagem armazenada não tem um formato compatível com o pacote portátil.');
  const binary = atob(match[2]);
  return { mediaType: match[1].toLowerCase(), bytes: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
}

async function imageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap !== 'function') throw new Error('Não foi possível determinar as dimensões da imagem para exportação.');
  const image = parseDataUrl(dataUrl);
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(image.bytes)], { type: image.mediaType }));
  const result = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return result;
}

function slug(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'monstro';
}

function assertCanWritePortableV2(module: Awaited<ReturnType<SystemRegistry['load']>>): void {
  if (module.descriptor.portable.writeFormatVersion !== 2) {
    throw new Error(`PACKAGE_FORMAT_UNSUPPORTED: exporter only writes v2, but the system declares writeFormatVersion=${module.descriptor.portable.writeFormatVersion}.`);
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('PACKAGE_EXPORT_CANCELLED');
  error.name = 'AbortError';
  throw error;
}

function performanceNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

function heapUsedBytes(): number | null {
  const memory = (globalThis.performance as Performance & { memory?: { usedJSHeapSize?: number } } | undefined)?.memory;
  return typeof memory?.usedJSHeapSize === 'number' ? memory.usedJSHeapSize : null;
}

function partLibraryName(originalName: string, partIndex: number, partCount: number): string {
  if (partCount === 1) return originalName;
  const suffix = ` (Parte ${partIndex} de ${partCount})`;
  const maxOriginalCharacters = 120 - [...suffix].length;
  return `${[...originalName].slice(0, maxOriginalCharacters).join('').trimEnd()}${suffix}`;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function packZip(files: Record<string, Uint8Array>, level: 0 | 6): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => zip(files, { level }, (error, bytes) => error ? reject(error) : resolve(bytes)));
}

function inspectExportInventory(packed: Uint8Array, manifest: PortableManifest) {
  const directory = inspectZipDirectory(packed);
  const inventory = directory.map((entry) => ({
    path: entry.path,
    size: entry.uncompressedSize,
    compressedSize: entry.compressedSize,
    mediaType: entry.path.toLowerCase().endsWith('.json') ? 'application/json' : 'image/webp',
    directory: entry.directory,
    symbolicLink: entry.special,
  }));
  return { directory, result: validatePackageInventory(manifest, inventory, packed.length) };
}

async function packageBytes(kind: 'library' | 'monster', systemCode: Library['systemCode'], schemaKey: string, schemaVersion: number, moduleVersion: string, entries: FileEntry[], monsters: { total: number; active: number; archived: number }, libraryCount: number, onProgress?: ProgressCallback): Promise<Uint8Array> {
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const files = await Promise.all(entries.map(async (entry) => ({ path: entry.path, role: entry.role, mediaType: entry.mediaType, size: entry.bytes.length, sha256: await sha256(entry.bytes) })));
  const manifest = { format: 'biblioteca-de-monstros-digital.package', formatVersion: 2, kind: 'package-manifest', packageKind: kind, systemCode, schemaKey, schemaVersion, moduleVersion, exportedAt: new Date().toISOString(), generator: { name: 'Biblioteca de Monstros Digital', version: '1.0.0' }, counts: { libraries: libraryCount, monsters: monsters.total, activeMonsters: monsters.active, archivedMonsters: monsters.archived, images: entries.filter((item) => item.role.endsWith('-image')).length, files: files.length }, totalUncompressedBytes: files.reduce((sum, item) => sum + item.size, 0), files };
  if (!validatePortableV2Manifest(manifest)) throw new Error('PACKAGE_EXPORT_VALIDATION_FAILED: manifesto v2 inválido.');
  const zipFiles: Record<string, Uint8Array> = { 'manifest.json': encodeJson(manifest) };
  for (const entry of entries) {
    if (zipFiles[entry.path] !== undefined) throw new Error(`PACKAGE_PATH_CONFLICT: ${entry.path}`);
    zipFiles[entry.path] = entry.bytes;
  }
  onProgress?.({ completed: monsters.total, total: monsters.total, currentMonsterName: null, message: 'Compactando pacote' });
  let packed = await packZip(zipFiles, 6);
  let { directory: verifiedDirectory, result: inventoryResult } = inspectExportInventory(packed, manifest as unknown as PortableManifest);
  if (!inventoryResult.valid && inventoryResult.issues.every((issue) => issue.code === 'PACKAGE_COMPRESSION_RATIO_EXCEEDED')) {
    packed = await packZip(zipFiles, 0);
    ({ directory: verifiedDirectory, result: inventoryResult } = inspectExportInventory(packed, manifest as unknown as PortableManifest));
  }
  if (!inventoryResult.valid) throw new Error(`PACKAGE_EXPORT_LIMIT_EXCEEDED: ${inventoryResult.issues.map((issue) => issue.code).join(',')}`);
  const reopened = unzipSync(packed);
  const mismatches = entries.filter((entry) => !reopened[entry.path]?.every((byte, index) => byte === entry.bytes[index])).map((entry) => entry.path);
  if (verifiedDirectory[0]?.path !== 'manifest.json' || verifiedDirectory.some((entry) => entry.directory) || !reopened['manifest.json'] || mismatches.length) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: ${JSON.stringify({ firstEntry: verifiedDirectory[0]?.path, directories: verifiedDirectory.filter((entry) => entry.directory).map((entry) => entry.path), mismatches })}`);
  return packed;
}

async function portableMonsterFiles(records: MonsterRecord[], packageKind: 'library' | 'monster', module: Awaited<ReturnType<SystemRegistry['load']>>, onProgress?: ProgressCallback, startIndex = 0, signal?: AbortSignal): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  for (const [index, record] of records.entries()) {
    throwIfAborted(signal);
    onProgress?.({ completed: index, total: records.length, currentMonsterName: record.document.name, message: 'Preparando ficha' });
    if (record.document.image && !record.imageDataUrl) throw new Error(`A imagem de “${record.document.name}” não pôde ser lida para exportação.`);
    const image = record.imageDataUrl ? parseDataUrl(record.imageDataUrl) : null;
    const number = String(startIndex + index + 1).padStart(6, '0');
    const imagePath = image ? (packageKind === 'monster' ? 'images/monster/main.webp' : `images/monsters/${number}.webp`) : 'images/monster/main.webp';
    const source = record.document;
    const supportedVersions = module.descriptor.monster.supportedSchemaVersions;
    if (source.systemCode !== module.descriptor.code
      || source.schemaKey !== module.descriptor.monster.schemaKey
      || !Number.isInteger(source.schemaVersion)
      || !supportedVersions.includes(source.schemaVersion)) {
      throw new Error(`PACKAGE_EXPORT_FAILED: cabeçalho de origem incompatível ou schema não suportado para ${source.name} (sistema=${source.systemCode}, schema=${source.schemaKey}, versão=${source.schemaVersion}; suportadas=${supportedVersions.join(', ')}).`);
    }
    const validation = module.validateDocument(record.document);
    if (isValidationBlocking(validation)) throw new Error(`PACKAGE_EXPORT_FAILED: ${record.document.name} ${validation.issues.map((issue) => issue.path).join(',')}`);
    const document = source.schemaVersion === module.descriptor.monster.currentSchemaVersion ? source : module.migrateDocument(source, source.schemaVersion);
    if (document.systemCode !== source.systemCode
      || document.schemaKey !== source.schemaKey
      || document.systemCode !== module.descriptor.code
      || document.schemaKey !== module.descriptor.monster.schemaKey
      || document.schemaVersion !== module.descriptor.monster.currentSchemaVersion) {
      throw new Error(`PACKAGE_EXPORT_FAILED: migração não produziu o schema corrente de ${module.descriptor.code}.`);
    }
    const migratedValidation = module.validateDocument(document);
    if (isValidationBlocking(migratedValidation)) throw new Error(`PACKAGE_EXPORT_FAILED: migração de ${document.name} produziu dados inválidos ${migratedValidation.issues.map((issue) => issue.path).join(',')}`);
    const envelope = module.portable.exportMonster(document as never, imagePath) as { monster?: { image?: PortableImageRef | null } };
    if (!validatePortableV2Monster(envelope)) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: codec ${module.descriptor.code} produziu envelope v2 inválido.`);
    const codecValidation = module.portable.validatePortable(envelope, 2);
    if (isValidationBlocking(codecValidation)) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: ${codecValidation.issues.map((issue) => issue.path).join(',')}`);
    entries.push({ path: packageKind === 'monster' ? 'monster.json' : `monsters/${number}.monster.json`, role: 'monster-data', mediaType: 'application/json', bytes: encodeJson(envelope) });
    if (record.imageDataUrl) {
      if (!image) throw new Error('A imagem do monstro não pôde ser preparada para exportação.');
      const dimensions = record.document.image ? { width: record.document.image.width, height: record.document.image.height } : await imageDimensions(record.imageDataUrl);
      if (image.mediaType !== 'image/webp') throw new Error(`PACKAGE_IMAGE_INVALID: ${record.document.name} não está normalizada para WebP.`);
      const reference: PortableImageRef = { path: imagePath, mediaType: 'image/webp', ...dimensions };
      envelope.monster!.image = reference;
      if (!validatePortableV2Monster(envelope)) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: envelope v2 inválido para ${record.document.name}.`);
      entries[entries.length - 1].bytes = encodeJson(envelope);
      entries.push({ path: imagePath, role: 'monster-image', mediaType: 'image/webp', bytes: image.bytes });
    }
    onProgress?.({ completed: index + 1, total: records.length, currentMonsterName: record.document.name, message: 'Ficha preparada' });
  }
  return entries;
}

export async function buildMonsterPackageFromRecord(record: MonsterRecord, registryOverride?: SystemRegistry, onProgress?: ProgressCallback): Promise<Uint8Array> {
  if (record.document.status === 'trashed') throw new Error('PACKAGE_STATUS_NOT_EXPORTABLE');
  const module = await (registryOverride ?? registry).load(record.document.systemCode);
  assertCanWritePortableV2(module);
  const entries = await portableMonsterFiles([record], 'monster', module, onProgress);
  return packageBytes('monster', record.document.systemCode, module.descriptor.monster.schemaKey, module.descriptor.monster.currentSchemaVersion, module.descriptor.moduleVersion, entries, { total: 1, active: record.document.status === 'active' ? 1 : 0, archived: record.document.status === 'archived' ? 1 : 0 }, 0, onProgress);
}

export async function buildMonsterPackage(monsterId: string, onProgress?: ProgressCallback): Promise<Uint8Array> {
  return buildMonsterPackageFromRecord(await getMonster(monsterId), registry, onProgress);
}

type PlannedMonster = { reference: MonsterExportReference; estimatedBytes: number; estimatedManifestBytes: number };
type PlannedPart = { monsters: PlannedMonster[]; estimatedBytes: number; active: number; archived: number };

function checkLibraryPackageSize(packed: Uint8Array): number {
  const entries = inspectZipDirectory(packed);
  const uncompressedBytes = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  if (packed.byteLength > PACKAGE_LIMITS.libraryCompressedBytes) throw new Error('PACKAGE_TOO_LARGE');
  if (uncompressedBytes > PACKAGE_LIMITS.libraryUncompressedBytes) throw new Error('PACKAGE_UNCOMPRESSED_LIMIT_EXCEEDED');
  if (entries.length > PACKAGE_LIMITS.libraryEntries) throw new Error('PACKAGE_ENTRY_LIMIT_EXCEEDED');
  return uncompressedBytes;
}

function plannedMonsterBytes(entries: FileEntry[]): number {
  // Reserve more manifest/library JSON space than the current v2 envelope needs per item.
  return entries.reduce((sum, entry) => sum + entry.bytes.byteLength, 0)
    + entries.length * EXPORT_MANIFEST_OVERHEAD_PER_FILE_BYTES
    + EXPORT_LIBRARY_METADATA_OVERHEAD_PER_MONSTER_BYTES;
}

function assertExportReferenceUnchanged(reference: MonsterExportReference, record: MonsterRecord): void {
  const document = record.document;
  if (document.id !== reference.id || document.name !== reference.name || document.status !== reference.status
    || document.createdAt !== reference.createdAt || document.updatedAt !== reference.updatedAt
    || (document.rowVersion ?? 1) !== reference.rowVersion) {
    throw new Error(`PACKAGE_EXPORT_SOURCE_CHANGED: ${reference.name} foi alterado durante a exportação. Reexporte a biblioteca para gerar um conjunto consistente.`);
  }
}

export function partitionLibraryExportItems<T extends { estimatedBytes: number; estimatedManifestBytes?: number; reference: MonsterExportReference }>(items: T[], fixedBytes: number, maxMonsters = PACKAGE_LIMITS.libraryMonsters, maxBytes = EXPORT_PART_TARGET_UNCOMPRESSED_BYTES, maxManifestBytes = PACKAGE_LIMITS.libraryJsonBytes * 0.75): Array<{ items: T[]; estimatedBytes: number }> {
  const parts: Array<{ items: T[]; estimatedBytes: number }> = [];
  let current = { items: [] as T[], estimatedBytes: fixedBytes };
  let currentManifestBytes = 0;
  for (const item of items) {
    if (item.estimatedBytes + fixedBytes > maxBytes) throw new Error(`PACKAGE_EXPORT_MONSTER_TOO_LARGE: ${item.reference.name}`);
    const manifestBytes = item.estimatedManifestBytes ?? 0;
    if (manifestBytes > maxManifestBytes) throw new Error(`PACKAGE_EXPORT_MONSTER_TOO_LARGE: ${item.reference.name}`);
    if (current.items.length > 0 && (current.items.length >= maxMonsters || current.estimatedBytes + item.estimatedBytes > maxBytes || currentManifestBytes + manifestBytes > maxManifestBytes)) {
      parts.push(current);
      current = { items: [], estimatedBytes: fixedBytes };
      currentManifestBytes = 0;
    }
    current.items.push(item);
    current.estimatedBytes += item.estimatedBytes;
    currentManifestBytes += manifestBytes;
  }
  if (current.items.length || parts.length === 0) parts.push(current);
  return parts;
}

function createLibraryEnvelope(library: Library, module: Awaited<ReturnType<SystemRegistry['load']>>, name: string, monsters: MonsterExportReference[], coverImage: { mediaType: string; bytes: Uint8Array } | null, coverDimensions: { width: number; height: number } | null): Record<string, unknown> {
  const value: Record<string, unknown> = {
    format: 'biblioteca-de-monstros-digital.library',
    formatVersion: 2,
    kind: 'library',
    systemCode: module.descriptor.code,
    schemaKey: module.descriptor.monster.schemaKey,
    schemaVersion: module.descriptor.monster.currentSchemaVersion,
    library: {
      name,
      image: coverImage && coverDimensions
        ? { path: 'images/library/cover.webp', mediaType: 'image/webp', ...coverDimensions }
        : null,
      monsters: monsters.map((_, index) => `monsters/${String(index + 1).padStart(6, '0')}.monster.json`),
    },
  };
  if (library.imageDataUrl && coverImage?.mediaType !== 'image/webp') throw new Error('PACKAGE_IMAGE_INVALID: biblioteca precisa estar normalizada para WebP.');
  return value;
}

export async function* buildLibraryPackageParts(library: Library, onProgress?: ProgressCallback, signal?: AbortSignal, singlePackageOnly = false, registryOverride?: SystemRegistry): AsyncGenerator<LibraryPackagePart> {
  const startedAt = performanceNow();
  const module = await (registryOverride ?? registry).load(library.systemCode);
  assertCanWritePortableV2(module);
  const references = await listMonsterExportReferences(library.id, signal);
  const coverImage = library.imageDataUrl ? parseDataUrl(library.imageDataUrl) : null;
  const coverDimensions = library.imageDataUrl ? await imageDimensions(library.imageDataUrl) : null;
  if (coverImage && coverImage.mediaType !== 'image/webp') throw new Error('PACKAGE_IMAGE_INVALID: biblioteca precisa estar normalizada para WebP.');

  let estimatedSoFar = (coverImage?.bytes.byteLength ?? 0) + EXPORT_FIXED_METADATA_OVERHEAD_BYTES;
  let peakHeap = heapUsedBytes();
  const planned: PlannedMonster[] = [];
  for (const [index, reference] of references.entries()) {
    throwIfAborted(signal);
    const record = await getMonster(reference.id);
    assertExportReferenceUnchanged(reference, record);
    const entries = await portableMonsterFiles([record], 'library', module, undefined, 0, signal);
    const estimatedBytes = plannedMonsterBytes(entries);
    if (estimatedBytes + (coverImage?.bytes.byteLength ?? 0) + EXPORT_FIXED_METADATA_OVERHEAD_BYTES > EXPORT_PART_TARGET_UNCOMPRESSED_BYTES) {
      throw new Error(`PACKAGE_EXPORT_MONSTER_TOO_LARGE: ${reference.name} excede o alvo operacional por parte de ${(EXPORT_PART_TARGET_UNCOMPRESSED_BYTES / 1024 ** 2).toFixed(0)} MiB.`);
    }
    planned.push({ reference, estimatedBytes, estimatedManifestBytes: entries.length * EXPORT_MANIFEST_OVERHEAD_PER_FILE_BYTES + EXPORT_LIBRARY_METADATA_OVERHEAD_PER_MONSTER_BYTES });
    estimatedSoFar += estimatedBytes;
    const heap = heapUsedBytes();
    if (heap !== null) peakHeap = peakHeap === null ? heap : Math.max(peakHeap, heap);
    if ((index + 1) % 25 === 0 || index + 1 === references.length) {
      onProgress?.({ completed: index + 1, total: references.length, currentMonsterName: reference.name, message: 'Estimando as partes', phase: 'preparing', elapsedMs: performanceNow() - startedAt, estimatedBytes: estimatedSoFar, heapUsedBytes: heap, peakHeapUsedBytes: peakHeap });
    }
  }

  const initialPartBytes = (coverImage?.bytes.byteLength ?? 0) + EXPORT_FIXED_METADATA_OVERHEAD_BYTES;
  const parts: PlannedPart[] = partitionLibraryExportItems(planned, initialPartBytes).map(({ items, estimatedBytes }) => ({
    monsters: items,
    estimatedBytes,
    active: items.filter((item) => item.reference.status === 'active').length,
    archived: items.filter((item) => item.reference.status === 'archived').length,
  }));
  if (singlePackageOnly && parts.length > 1) throw new Error(`PACKAGE_EXPORT_PARTITION_REQUIRED: biblioteca dividida em ${parts.length} partes; use a exportação em partes.`);

  let completed = 0;
  for (const [partOffset, part] of parts.entries()) {
    throwIfAborted(signal);
    const partIndex = partOffset + 1;
    const name = partLibraryName(library.name, partIndex, parts.length);
    onProgress?.({ completed, total: references.length, currentMonsterName: null, message: `Preparando parte ${partIndex} de ${parts.length}`, phase: 'building', partIndex, partCount: parts.length, elapsedMs: performanceNow() - startedAt, estimatedBytes: part.estimatedBytes, heapUsedBytes: heapUsedBytes(), peakHeapUsedBytes: peakHeap });
    let entries: FileEntry[] = [];
    if (coverImage) entries.push({ path: 'images/library/cover.webp', role: 'library-image', mediaType: 'image/webp', bytes: coverImage.bytes });
    for (const [index, item] of part.monsters.entries()) {
      throwIfAborted(signal);
      const record = await getMonster(item.reference.id);
      assertExportReferenceUnchanged(item.reference, record);
      entries.push(...await portableMonsterFiles([record], 'library', module, undefined, index, signal));
      completed += 1;
      const heap = heapUsedBytes();
      if (heap !== null) peakHeap = peakHeap === null ? heap : Math.max(peakHeap, heap);
      if (completed % 25 === 0 || completed === references.length) {
        onProgress?.({ completed, total: references.length, currentMonsterName: item.reference.name, message: `Preparando parte ${partIndex} de ${parts.length}`, phase: 'building', partIndex, partCount: parts.length, elapsedMs: performanceNow() - startedAt, estimatedBytes: part.estimatedBytes, heapUsedBytes: heap, peakHeapUsedBytes: peakHeap });
      }
    }
    const portableLibrary = createLibraryEnvelope(library, module, name, part.monsters.map((item) => item.reference), coverImage, coverDimensions);
    if (!validatePortableV2Library(portableLibrary)) throw new Error('PACKAGE_EXPORT_VALIDATION_FAILED: envelope de biblioteca v2 inválido.');
    entries.push({ path: 'library.json', role: 'library-data', mediaType: 'application/json', bytes: encodeJson(portableLibrary) });
    const bytes = await packageBytes('library', library.systemCode, module.descriptor.monster.schemaKey, module.descriptor.monster.currentSchemaVersion, module.descriptor.moduleVersion, entries, {
      total: part.monsters.length,
      active: part.active,
      archived: part.archived,
    }, 1, (progress) => onProgress?.({
      ...progress,
      completed,
      total: references.length,
      message: `Compactando parte ${partIndex} de ${parts.length}`,
      phase: 'building',
      partIndex,
      partCount: parts.length,
      elapsedMs: performanceNow() - startedAt,
      estimatedBytes: part.estimatedBytes,
      heapUsedBytes: heapUsedBytes(),
      peakHeapUsedBytes: peakHeap,
    }));
    const uncompressedBytes = checkLibraryPackageSize(bytes);
    if (uncompressedBytes > EXPORT_PART_TARGET_UNCOMPRESSED_BYTES) {
      throw new Error(`PACKAGE_EXPORT_ESTIMATE_EXCEEDED: parte ${partIndex} excedeu o alvo de memória estimado; nenhum ZIP foi salvo para esta parte.`);
    }
    const filename = `${slug(library.name)}${parts.length === 1 ? '' : `.parte-${String(partIndex).padStart(5, '0')}-de-${String(parts.length).padStart(5, '0')}`}.library.zip`;
    yield { bytes, filename, partIndex, partCount: parts.length, monsterCount: part.monsters.length, estimatedUncompressedBytes: uncompressedBytes };
    entries = [];
  }
}

export async function buildLibraryPackage(library: Library, onProgress?: ProgressCallback): Promise<Uint8Array> {
  const generator = buildLibraryPackageParts(library, onProgress, undefined, true);
  const first = await generator.next();
  if (first.done) throw new Error('PACKAGE_EXPORT_FAILED');
  return first.value.bytes;
}
type SaveFilePicker = (options: { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<{ name: string; createWritable: () => Promise<{ write: (data: Uint8Array) => Promise<void>; close: () => Promise<void>; abort?: () => Promise<void> }> }>;

export async function downloadPackage(bytes: Uint8Array, filename: string, signal?: AbortSignal): Promise<string | null> {
  const picker = (window as Window & { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (!picker) throw new Error('A janela para salvar arquivos não está disponível neste ambiente.');
  let handle: Awaited<ReturnType<SaveFilePicker>>;
  try {
    handle = await picker.call(window, { suggestedName: filename, types: [{ description: 'Pacote ZIP', accept: { 'application/zip': ['.zip'] } }] });
  } catch (reason) {
    if ((reason as { name?: string })?.name === 'AbortError') return null;
    throw reason;
  }
  throwIfAborted(signal);
  const file = await handle.createWritable();
  try {
    throwIfAborted(signal);
    await file.write(bytes);
    await file.close();
  } catch (reason) {
    try { await file.abort?.(); } catch { /* preserve the original write error */ }
    throw reason;
  }
  return handle.name;
}

export async function exportLibrary(libraryId: string, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<LibraryExportResult> {
  const library = (await listLibraries()).find((item) => item.id === libraryId);
  if (!library) throw new Error('A biblioteca selecionada nao esta disponivel para exportacao.');
  const savedParts: SavedLibraryPart[] = [];
  let currentPart = 0;
  let partCount = 0;
  const reportProgress: ProgressCallback = (progress) => {
    if (progress.partIndex !== undefined) currentPart = progress.partIndex;
    if (progress.partCount !== undefined) partCount = progress.partCount;
    onProgress?.(progress);
  };
  try {
    for await (const part of buildLibraryPackageParts(library, reportProgress, signal)) {
      currentPart = part.partIndex;
      partCount = part.partCount;
      throwIfAborted(signal);
      onProgress?.({ completed: part.monsterCount, total: part.monsterCount, currentMonsterName: null, message: `Salvando parte ${part.partIndex} de ${part.partCount}`, phase: 'saving', partIndex: part.partIndex, partCount: part.partCount, estimatedBytes: part.estimatedUncompressedBytes, savedBytes: part.bytes.byteLength });
      const filename = await downloadPackage(part.bytes, part.filename, signal);
      if (!filename) return { savedParts, cancelled: true, partCount };
      savedParts.push({ filename, partIndex: part.partIndex, partCount: part.partCount, monsterCount: part.monsterCount, zipBytes: part.bytes.byteLength });
    }
    return { savedParts, cancelled: false, partCount };
  } catch (reason) {
    if (reason instanceof Error && reason.name === 'AbortError') return { savedParts, cancelled: true, partCount };
    const detail = reason instanceof Error ? reason.message : 'Falha inesperada na exportacao.';
    if (savedParts.length) {
      throw new LibraryExportError(`A exportacao falhou na parte ${currentPart || savedParts.length + 1} de ${partCount || '?'}: ${detail}. Partes ja salvas: ${savedParts.map((part) => part.filename).join(', ')}. Reexporte a biblioteca para recriar as mesmas partes; os arquivos salvos permanecem validos.`, savedParts, currentPart, partCount, { cause: reason });
    }
    throw reason;
  }
}

export async function exportMonster(monsterId: string, onProgress?: ProgressCallback): Promise<string | null> {
  const record = await getMonster(monsterId);
  const bytes = await buildMonsterPackageFromRecord(record, registry, onProgress);
  const filename = await downloadPackage(bytes, `${slug(record.document.name)}.monster.zip`);
  if (filename) onProgress?.({ completed: 1, total: 1, currentMonsterName: null, message: 'Exportação concluída' });
  return filename;
}
