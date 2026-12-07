import { unzipSync, zip } from 'fflate';
import type { Library } from '../infrastructure/libraries';
import { getMonster, listMonsters, type MonsterRecord } from '../infrastructure/monsters';
import { listLibraries } from '../infrastructure/libraries';
import { SystemRegistry } from '../core/systems/registry';
import { registeredSystems } from '../generated/system-registry';
import { validatePortableV2Manifest, validatePortableV2Monster, validatePortableV2Library } from '../generated/ajv-portable-validators';
import { inspectZipDirectory } from './zip-directory';
import type { PortableImageRef } from './types';

type FileEntry = { path: string; role: 'library-data' | 'monster-data' | 'library-image' | 'monster-image'; mediaType: string; bytes: Uint8Array };
export type ExportProgress = { completed: number; total: number; currentMonsterName: string | null; message: string };
type ProgressCallback = (progress: ExportProgress) => void;
const registry = new SystemRegistry(registeredSystems);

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

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function packageBytes(kind: 'library' | 'monster', systemCode: Library['systemCode'], schemaKey: string, schemaVersion: number, moduleVersion: string, entries: FileEntry[], monsters: MonsterRecord[], libraryCount: number, onProgress?: ProgressCallback): Promise<Uint8Array> {
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const files = await Promise.all(entries.map(async (entry) => ({ path: entry.path, role: entry.role, mediaType: entry.mediaType, size: entry.bytes.length, sha256: await sha256(entry.bytes) })));
  const manifest = { format: 'biblioteca-de-monstros-digital.package', formatVersion: 2, kind: 'package-manifest', packageKind: kind, systemCode, schemaKey, schemaVersion, moduleVersion, exportedAt: new Date().toISOString(), generator: { name: 'Biblioteca de Monstros Digital', version: '1.0.0' }, counts: { libraries: libraryCount, monsters: monsters.length, activeMonsters: monsters.filter((item) => item.document.status === 'active').length, archivedMonsters: monsters.filter((item) => item.document.status === 'archived').length, images: entries.filter((item) => item.role.endsWith('-image')).length, files: files.length }, totalUncompressedBytes: files.reduce((sum, item) => sum + item.size, 0), files };
  if (!validatePortableV2Manifest(manifest)) throw new Error('PACKAGE_EXPORT_VALIDATION_FAILED: manifesto v2 invÃ¡lido.');
  const zipFiles: Record<string, Uint8Array> = { 'manifest.json': encodeJson(manifest) };
  for (const entry of entries) {
    if (zipFiles[entry.path] !== undefined) throw new Error(`PACKAGE_PATH_CONFLICT: ${entry.path}`);
    zipFiles[entry.path] = entry.bytes;
  }
  onProgress?.({ completed: monsters.length, total: monsters.length, currentMonsterName: null, message: 'Compactando pacote' });
  const packed = await new Promise<Uint8Array>((resolve, reject) => zip(zipFiles, { level: 6 }, (error, bytes) => error ? reject(error) : resolve(bytes)));
  const reopened = unzipSync(packed);
  const verifiedDirectory = inspectZipDirectory(packed);
  const mismatches = entries.filter((entry) => !reopened[entry.path]?.every((byte, index) => byte === entry.bytes[index])).map((entry) => entry.path);
  if (verifiedDirectory[0]?.path !== 'manifest.json' || verifiedDirectory.some((entry) => entry.directory) || !reopened['manifest.json'] || mismatches.length) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: ${JSON.stringify({ firstEntry: verifiedDirectory[0]?.path, directories: verifiedDirectory.filter((entry) => entry.directory).map((entry) => entry.path), mismatches })}`);
  return packed;
}

async function portableMonsterFiles(records: MonsterRecord[], packageKind: 'library' | 'monster', module: Awaited<ReturnType<SystemRegistry['load']>>, onProgress?: ProgressCallback): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  for (const [index, record] of records.entries()) {
    onProgress?.({ completed: index, total: records.length, currentMonsterName: record.document.name, message: 'Preparando ficha' });
    if (record.document.image && !record.imageDataUrl) throw new Error(`A imagem de “${record.document.name}” não pôde ser lida para exportação.`);
    const image = record.imageDataUrl ? parseDataUrl(record.imageDataUrl) : null;
    const number = String(index + 1).padStart(6, '0');
    const imagePath = image ? (packageKind === 'monster' ? 'images/monster/main.webp' : `images/monsters/${number}.webp`) : 'images/monster/main.webp';
    const source = record.document;
    const supportedVersions = module.descriptor.monster.supportedSchemaVersions;
    if (source.systemCode !== module.descriptor.code
      || source.schemaKey !== module.descriptor.monster.schemaKey
      || !Number.isInteger(source.schemaVersion)
      || !supportedVersions.includes(source.schemaVersion)) {
      throw new Error(`PACKAGE_EXPORT_FAILED: cabeçalho de origem incompatível ou schema não suportado para ${source.name}.`);
    }
    const validation = module.validateDocument(record.document);
    if (!validation.valid) throw new Error(`PACKAGE_EXPORT_FAILED: ${record.document.name} ${validation.issues.map((issue) => issue.path).join(',')}`);
    const document = source.schemaVersion === module.descriptor.monster.currentSchemaVersion ? source : module.migrateDocument(source, source.schemaVersion);
    if (document.systemCode !== source.systemCode
      || document.schemaKey !== source.schemaKey
      || document.systemCode !== module.descriptor.code
      || document.schemaKey !== module.descriptor.monster.schemaKey
      || document.schemaVersion !== module.descriptor.monster.currentSchemaVersion) {
      throw new Error(`PACKAGE_EXPORT_FAILED: migração não produziu o schema corrente de ${module.descriptor.code}.`);
    }
    const migratedValidation = module.validateDocument(document);
    if (!migratedValidation.valid) throw new Error(`PACKAGE_EXPORT_FAILED: migração de ${document.name} produziu dados inválidos ${migratedValidation.issues.map((issue) => issue.path).join(',')}`);
    const envelope = module.portable.exportMonster(document as never, imagePath) as { monster?: { image?: PortableImageRef | null } };
    if (!validatePortableV2Monster(envelope)) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: codec ${module.descriptor.code} produziu envelope v2 invÃ¡lido.`);
    const codecValidation = module.portable.validatePortable(envelope, 2);
    if (!codecValidation.valid) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: ${codecValidation.issues.map((issue) => issue.path).join(',')}`);
    entries.push({ path: packageKind === 'monster' ? 'monster.json' : `monsters/${number}.monster.json`, role: 'monster-data', mediaType: 'application/json', bytes: encodeJson(envelope) });
    if (record.imageDataUrl) {
      if (!image) throw new Error('A imagem do monstro não pôde ser preparada para exportação.');
      const dimensions = record.document.image ? { width: record.document.image.width, height: record.document.image.height } : await imageDimensions(record.imageDataUrl);
      if (image.mediaType !== 'image/webp') throw new Error(`PACKAGE_IMAGE_INVALID: ${record.document.name} nÃ£o estÃ¡ normalizada para WebP.`);
      const reference: PortableImageRef = { path: imagePath, mediaType: 'image/webp', ...dimensions };
      envelope.monster!.image = reference;
      if (!validatePortableV2Monster(envelope)) throw new Error(`PACKAGE_EXPORT_VALIDATION_FAILED: envelope v2 invÃ¡lido para ${record.document.name}.`);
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
  return packageBytes('monster', record.document.systemCode, module.descriptor.monster.schemaKey, module.descriptor.monster.currentSchemaVersion, module.descriptor.moduleVersion, entries, [record], 0, onProgress);
}

export async function buildMonsterPackage(monsterId: string, onProgress?: ProgressCallback): Promise<Uint8Array> {
  return buildMonsterPackageFromRecord(await getMonster(monsterId), registry, onProgress);
}

export async function buildLibraryPackage(library: Library, onProgress?: ProgressCallback): Promise<Uint8Array> {
  const module = await registry.load(library.systemCode);
  assertCanWritePortableV2(module);
  const [active, archived] = await Promise.all([listMonsters(library.id, 'active'), listMonsters(library.id, 'archived')]);
  const sortName = (name: string) => name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
  const summaries = [...active, ...archived].sort((a, b) => {
    const left = sortName(a.name); const right = sortName(b.name);
    return (left < right ? -1 : left > right ? 1 : 0) || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  const records: MonsterRecord[] = [];
  for (const [index, summary] of summaries.entries()) {
    onProgress?.({ completed: index, total: summaries.length, currentMonsterName: summary.name, message: 'Lendo ficha' });
    records.push(await getMonster(summary.id));
  }
  const entries: FileEntry[] = [];
  const imageRef: PortableImageRef | null = null;
  const portableLibrary: Record<string, unknown> = { format: 'biblioteca-de-monstros-digital.library', formatVersion: 2, kind: 'library', systemCode: module.descriptor.code, schemaKey: module.descriptor.monster.schemaKey, schemaVersion: module.descriptor.monster.currentSchemaVersion, library: { name: library.name, image: imageRef, monsters: records.map((_, index) => `monsters/${String(index + 1).padStart(6, '0')}.monster.json`) } };
  if (library.imageDataUrl) {
    const image = parseDataUrl(library.imageDataUrl);
    const dimensions = await imageDimensions(library.imageDataUrl);
    const imagePath = 'images/library/cover.webp';
    if (image.mediaType !== 'image/webp') throw new Error('PACKAGE_IMAGE_INVALID: capa nÃ£o estÃ¡ normalizada para WebP.');
    (portableLibrary.library as Record<string, unknown>).image = { path: imagePath, mediaType: 'image/webp', ...dimensions };
    entries.push({ path: imagePath, role: 'library-image', mediaType: 'image/webp', bytes: image.bytes });
  }
  if (!validatePortableV2Library(portableLibrary)) throw new Error('PACKAGE_EXPORT_VALIDATION_FAILED: biblioteca v2 invÃ¡lida.');
  entries.push({ path: 'library.json', role: 'library-data', mediaType: 'application/json', bytes: encodeJson(portableLibrary) });
  entries.push(...await portableMonsterFiles(records, 'library', module, onProgress));
  return packageBytes('library', library.systemCode, module.descriptor.monster.schemaKey, module.descriptor.monster.currentSchemaVersion, module.descriptor.moduleVersion, entries, records, 1, onProgress);
}

type SaveFilePicker = (options: { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<{ name: string; createWritable: () => Promise<{ write: (data: Uint8Array) => Promise<void>; close: () => Promise<void> }> }>;

export async function downloadPackage(bytes: Uint8Array, filename: string): Promise<string | null> {
  const picker = (window as Window & { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (!picker) throw new Error('A janela para salvar arquivos não está disponível neste ambiente.');
  let handle: Awaited<ReturnType<SaveFilePicker>>;
  try {
    handle = await picker.call(window, { suggestedName: filename, types: [{ description: 'Pacote ZIP', accept: { 'application/zip': ['.zip'] } }] });
  } catch (reason) {
    if ((reason as { name?: string })?.name === 'AbortError') return null;
    throw reason;
  }
  const file = await handle.createWritable();
  try {
    await file.write(bytes);
    await file.close();
  } catch (reason) {
    try { await file.close(); } catch { /* preserve the original write error */ }
    throw reason;
  }
  return handle.name;
}

export async function exportLibrary(libraryId: string, onProgress?: ProgressCallback): Promise<string | null> {
  const library = (await listLibraries()).find((item) => item.id === libraryId);
  if (!library) throw new Error('A biblioteca selecionada não está disponível para exportação.');
  const bytes = await buildLibraryPackage(library, onProgress);
  const filename = await downloadPackage(bytes, `${slug(library.name)}.library.zip`);
  if (filename) onProgress?.({ completed: 1, total: 1, currentMonsterName: null, message: 'Exportação concluída' });
  return filename;
}

export async function exportMonster(monsterId: string, onProgress?: ProgressCallback): Promise<string | null> {
  const record = await getMonster(monsterId);
  const bytes = await buildMonsterPackageFromRecord(record, registry, onProgress);
  const filename = await downloadPackage(bytes, `${slug(record.document.name)}.monster.zip`);
  if (filename) onProgress?.({ completed: 1, total: 1, currentMonsterName: null, message: 'Exportação concluída' });
  return filename;
}
