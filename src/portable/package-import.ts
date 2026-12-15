import { unzipSync } from 'fflate';
import { createLibrary, deleteLibraryPermanently, listLibraries, moveLibraryToTrash, type Library } from '../infrastructure/libraries';
import { createMonster, deleteMonsterPermanently, getMonster, listMonsters, moveMonsterToTrash, setMonsterArchived, type MonsterDocument, type MonsterRecord } from '../infrastructure/monsters';
import type { ImportInspection, ImportProgress, ImportReport } from '../infrastructure/portable';
import { validatePackageInventory, type PackageEntry } from './package-security';
import { resolveImportedName } from './name-collision';
import { assertPortableLibrary, assertPortableManifest } from './validation';
import type { PortableLibrary, PortableLibraryV2, PortableManifest, PortableMonsterEnvelope, PortableMonsterEnvelopeV2 } from './types';
import { SystemRegistry } from '../core/systems/registry';
import { isValidationBlocking, validationInfos, validationWarnings } from '../core/systems/validation';
import { registeredSystems } from '../generated/system-registry';
import type { RpgSystemModule } from '../core/systems/system-module';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { parseStrictJson } from './strict-json';
import { inspectZipDirectory } from './zip-directory';

type PackageMonster = { envelope: PortableMonsterEnvelope | PortableMonsterEnvelopeV2; entryPath: string; sourceName: string; finalName: string; status: 'active' | 'archived'; imageDataUrl: string | null };
type ImportPlan = { manifest: PortableManifest; library: PortableLibrary | PortableLibraryV2 | null; monsters: PackageMonster[]; files: Map<string, Uint8Array>; finalLibraryName: string | null; module: RpgSystemModule; registry: SystemRegistry; warnings: string[]; infos: string[] };

const plans = new Map<string, ImportPlan>();
const registry = new SystemRegistry(registeredSystems);

function uniqueWarnings(warnings: string[]): string[] {
  const seen = new Set<string>();
  return warnings.filter((warning) => {
    if (seen.has(warning)) return false;
    seen.add(warning);
    return true;
  });
}

export function importPortableMonster(envelope: PortableMonsterEnvelope | PortableMonsterEnvelopeV2, module: RpgSystemModule, context: Parameters<RpgSystemModule['portable']['importMonster']>[1]) {
  const formatVersion = 'formatVersion' in envelope ? envelope.formatVersion : 1;
  const validation = module.portable.validatePortable(envelope, formatVersion);
  if (isValidationBlocking(validation)) throw new Error(`PACKAGE_MONSTER_INVALID: ${validation.issues.map((issue) => issue.path).join(',')}`);
  return module.portable.importMonster(envelope, context);
}

export function preparePortableMonsterRecord(
  envelope: PortableMonsterEnvelope | PortableMonsterEnvelopeV2,
  module: RpgSystemModule,
  context: Parameters<RpgSystemModule['portable']['importMonster']>[1],
  imageDataUrl: string | null,
): { document: MonsterDocument; imageDataUrl: string | null } {
  const document = importPortableMonster(envelope, module, context) as MonsterDocument;
  document.status = envelope.monster.status;
  document.image = null;
  document.contentHash = '0'.repeat(64);
  document.rowVersion = 1;
  return { document, imageDataUrl };
}

function mediaTypeFor(path: string): string {
  if (path.toLowerCase().endsWith('.json')) return 'application/json';
  if (path.toLowerCase().endsWith('.jpg') || path.toLowerCase().endsWith('.jpeg')) return 'image/jpeg';
  if (path.toLowerCase().endsWith('.png')) return 'image/png';
  if (path.toLowerCase().endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function dataUrl(mediaType: string, bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

function parseJson(bytes: Uint8Array | undefined, path: string): unknown {
  if (!bytes) throw new Error(`PACKAGE_FILE_MISSING: ${path}`);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) throw new Error(`PACKAGE_JSON_INVALID: ${path}`);
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error(`PACKAGE_JSON_INVALID: ${path}`); }
  try { return parseStrictJson(source); }
  catch (error) {
    if (error instanceof Error && ['PACKAGE_JSON_DUPLICATE_KEY', 'PACKAGE_JSON_TOO_DEEP'].includes(error.message)) throw new Error(`${error.message}: ${path}`);
    throw new Error(`PACKAGE_JSON_INVALID: ${path}`);
  }
}

function imageDataUrl(image: { path: string; mediaType: string } | null, files: Map<string, Uint8Array>): string | null {
  if (!image) return null;
  const bytes = files.get(image.path);
  if (!bytes) throw new Error(`PACKAGE_IMAGE_MISSING: ${image.path}`);
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
  return dataUrl(image.mediaType, bytes);
}

async function validateRasterImage(reference: { path: string; mediaType: string; width: number; height: number }, bytes: Uint8Array): Promise<void> {
  const invalid = () => { throw new Error(`PACKAGE_IMAGE_INVALID: ${reference.path}`); };
  if (reference.width < 1 || reference.height < 1 || reference.width > 2048 || reference.height > 2048 || reference.width * reference.height > 40_000_000) invalid();
  if (reference.mediaType === 'image/png') {
    if (!(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) invalid();
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const size = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
      const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
      if (type === 'acTL') invalid();
      offset += 12 + size;
      if (type === 'IEND') break;
    }
  } else if (reference.mediaType === 'image/jpeg') {
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) invalid();
  } else if (reference.mediaType === 'image/webp') {
    if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'RIFF' || new TextDecoder().decode(bytes.subarray(8, 12)) !== 'WEBP') invalid();
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4));
      const size = new DataView(bytes.buffer, bytes.byteOffset + offset + 4, 4).getUint32(0, true);
      if (type === 'ANIM' || (type === 'VP8X' && size > 0 && (bytes[offset + 8] & 0x02) !== 0)) invalid();
      offset += 8 + size + (size & 1);
    }
  } else invalid();
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer as ArrayBuffer], { type: reference.mediaType }));
    const valid = bitmap.width === reference.width && bitmap.height === reference.height && bitmap.width * bitmap.height <= 40_000_000;
    bitmap.close();
    if (!valid) invalid();
  } catch { invalid(); }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function assertImagesExist(planManifest: PortableManifest, value: PortableLibrary | PortableLibraryV2 | PortableMonsterEnvelope | PortableMonsterEnvelopeV2, files: Map<string, Uint8Array>) {
  const image = 'library' in value ? value.library.image : value.monster.image;
  if (!image) return;
  const declaration = planManifest.files.find((entry) => entry.path === image.path);
  if (!declaration || !declaration.role.endsWith('-image') || declaration.mediaType !== image.mediaType) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
  const bytes = files.get(image.path);
  if (!bytes || bytes.length !== declaration.size) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
  if (image.mediaType === 'image/png' && !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
  if (image.mediaType === 'image/jpeg' && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
  if (image.mediaType === 'image/webp' && !(new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP')) throw new Error(`PACKAGE_IMAGE_INVALID: ${image.path}`);
}

export async function inspectPortableFile(file: File, targetLibraryId?: string, registryOverride?: SystemRegistry): Promise<{ planId: string; inspection: ImportInspection }> {
  if (!file.name.toLowerCase().endsWith('.zip')) throw new Error('Selecione um arquivo ZIP.');
  if (file.size > 2 * 1024 ** 3) throw new Error('O pacote excede o limite de 2 GiB.');
  const compressed = new Uint8Array(await file.arrayBuffer());
  const inventory: PackageEntry[] = [];
  const directory = inspectZipDirectory(compressed);
  const uncompressedZipBytes = directory.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  const compressedZipBytes = directory.reduce((sum, entry) => sum + entry.compressedSize, 0);
  if (uncompressedZipBytes > 4 * 1024 ** 3) throw new Error('PACKAGE_UNCOMPRESSED_LIMIT_EXCEEDED');
  if (uncompressedZipBytes / Math.max(compressedZipBytes, 1) > 100 || directory.some((entry) => entry.uncompressedSize / Math.max(entry.compressedSize, 1) > 100)) throw new Error('PACKAGE_COMPRESSION_RATIO_EXCEEDED');
  const seenCentralPaths = new Set<string>();
  for (const entry of directory) {
    const path = entry.directory ? entry.path.slice(0, -1) : entry.path;
    if (!path || new TextEncoder().encode(path).length > 512 || path.startsWith('/') || path.includes('\\') || path.includes(':') || /[\u0000-\u001f\u007f]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..') || path.split('/').length > 8) throw new Error(`PACKAGE_PATH_UNSAFE: ${path}`);
    const folded = path.normalize('NFC').toLowerCase();
    if (seenCentralPaths.has(folded)) throw new Error(`PACKAGE_DUPLICATE_PATH: ${path}`);
    seenCentralPaths.add(folded);
  }
  const manifestEntries = directory.filter((entry) => !entry.directory && entry.path === 'manifest.json');
  if (manifestEntries.length === 0) throw new Error('PACKAGE_MANIFEST_MISSING');
  if (manifestEntries.length !== 1) throw new Error('PACKAGE_MANIFEST_DUPLICATE');
  if (manifestEntries[0].uncompressedSize > 1024 ** 2) throw new Error('PACKAGE_FILE_TOO_LARGE: manifest.json');
  let manifestOnly: Record<string, Uint8Array>;
  try { manifestOnly = unzipSync(compressed, { filter: (entry) => entry.name === 'manifest.json' }); }
  catch { throw new Error('PACKAGE_ZIP_INVALID'); }
  const manifestValue = parseJson(manifestOnly['manifest.json'], 'manifest.json');
  const formatVersion = (manifestValue as { formatVersion?: unknown } | null)?.formatVersion;
  if (formatVersion !== 1 && formatVersion !== 2) throw new Error('PACKAGE_FORMAT_UNSUPPORTED');
  try { assertPortableManifest(manifestValue); }
  catch (error) { throw new Error(`PACKAGE_MANIFEST_INVALID: ${error instanceof Error ? error.message : ''}`); }
  const typedManifest = manifestValue as PortableManifest;
  const maxCompressedBytes = typedManifest.packageKind === 'library' ? 2 * 1024 ** 3 : 32 * 1024 ** 2;
  const maxUncompressedBytes = typedManifest.packageKind === 'library' ? 4 * 1024 ** 3 : 64 * 1024 ** 2;
  const maxZipEntries = typedManifest.packageKind === 'library' ? 25_000 : 10;
  if (compressed.length > maxCompressedBytes) throw new Error('PACKAGE_TOO_LARGE');
  if (directory.length > maxZipEntries) throw new Error('PACKAGE_ENTRY_LIMIT_EXCEEDED');
  if (uncompressedZipBytes > maxUncompressedBytes) throw new Error('PACKAGE_UNCOMPRESSED_LIMIT_EXCEEDED');
  if (typedManifest.formatVersion === 2) {
    for (const entry of directory) {
      const entryPath = entry.directory ? entry.path.slice(0, -1) : entry.path;
      if (!/^[a-z0-9._/-]+$/.test(entryPath) || entryPath.normalize('NFC') !== entryPath) throw new Error(`PACKAGE_PATH_NONCANONICAL: ${entryPath}`);
    }
  }
  let centralIndex = 0;
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(compressed, { filter: (entry) => {
      const central = directory[centralIndex++];
      if (!central || central.path !== entry.name || central.uncompressedSize !== entry.originalSize || central.compressedSize !== entry.size) throw new Error('PACKAGE_ZIP_INVALID');
      const path = entry.name;
      const isDirectory = path.endsWith('/');
      const normalizedPath = isDirectory ? path.slice(0, -1) : path;
      if (!normalizedPath || new TextEncoder().encode(normalizedPath).length > 512 || normalizedPath.startsWith('/') || normalizedPath.includes('\\') || normalizedPath.includes(':') || normalizedPath.includes('\0') || normalizedPath.split('/').some((part) => !part || part === '.' || part === '..') || normalizedPath.split('/').length > 8) throw new Error(`PACKAGE_PATH_UNSAFE: ${path}`);
      if (isDirectory) {
        if (entry.originalSize !== 0) throw new Error(`PACKAGE_ENTRY_UNSAFE: ${path}`);
        inventory.push({ path: normalizedPath, size: 0, compressedSize: 0, mediaType: 'application/octet-stream', directory: true });
        return false;
      }
      const mediaType = mediaTypeFor(path);
      const limit = path === 'manifest.json' || path === 'library.json' ? 1024 ** 2 : mediaType === 'application/json' ? 5 * 1024 ** 2 : 16 * 1024 ** 2;
      if (entry.originalSize > limit || entry.originalSize <= 0) throw new Error(`PACKAGE_FILE_TOO_LARGE: ${path}`);
      if (entry.compression !== 0 && entry.compression !== 8) throw new Error(`PACKAGE_COMPRESSION_UNSUPPORTED: ${path}`);
      inventory.push({ path, size: entry.originalSize, compressedSize: entry.size, mediaType });
      return true;
    } });
  } catch (error) {
    throw error instanceof Error ? error : new Error('O ZIP está corrompido ou usa uma compressão não suportada.');
  }
  const files = new Map(Object.entries(extracted));
  const manifest = parseJson(files.get('manifest.json'), 'manifest.json');
  assertPortableManifest(manifest);
  const declarations = new Map(typedManifest.files.map((entry) => [entry.path, entry]));
  for (const entry of inventory) {
    const declaration = declarations.get(entry.path);
    if (declaration) entry.mediaType = declaration.mediaType;
  }
  const security = validatePackageInventory(typedManifest, inventory, file.size);
  if (!security.valid) {
    const issue = security.issues[0];
    throw new Error(issue ? `${issue.code}${issue.path ? `: ${issue.path}` : ''}` : 'PACKAGE_IMPORT_FAILED');
  }
  for (const declaration of typedManifest.files) {
    const bytes = files.get(declaration.path);
    if (!bytes || await sha256(bytes) !== declaration.sha256) throw new Error(`PACKAGE_HASH_MISMATCH: ${declaration.path}`);
  }

  let module: RpgSystemModule;
  const sourceRegistry = registryOverride ?? registry;
  if (!sourceRegistry.get(typedManifest.systemCode)) throw new Error('PACKAGE_SYSTEM_UNAVAILABLE');
  try { module = await sourceRegistry.load(typedManifest.systemCode); }
  catch (error) { throw new Error(`PACKAGE_IMPORT_FAILED: MODULE_LOAD ${error instanceof Error ? error.message : ''}`); }
  if (typedManifest.formatVersion === 2) {
    if (module.descriptor.monster.schemaKey !== typedManifest.schemaKey) throw new Error('PACKAGE_SCHEMA_KEY_UNSUPPORTED');
    if (!module.descriptor.monster.supportedSchemaVersions.includes(typedManifest.schemaVersion)) {
      throw new Error(`PACKAGE_SCHEMA_VERSION_UNSUPPORTED: ${typedManifest.schemaKey} ${typedManifest.schemaVersion}; suportadas: ${module.descriptor.monster.supportedSchemaVersions.join(', ')}`);
    }
    if (!module.descriptor.portable.readFormatVersions.includes(2)) throw new Error('PACKAGE_FORMAT_UNSUPPORTED');
  } else if (!module.descriptor.portable.readFormatVersions.includes(1)) throw new Error('PACKAGE_FORMAT_UNSUPPORTED');

  let library: PortableLibrary | PortableLibraryV2 | null = null;
  const monsters: PackageMonster[] = [];
  const warnings: string[] = [];
  const infos: string[] = [];
  if (typedManifest.packageKind === 'library') {
    const libraryEntry = typedManifest.files.find((entry) => entry.role === 'library-data');
    if (!libraryEntry) throw new Error('O pacote não contém os dados da biblioteca.');
    const value = parseJson(files.get(libraryEntry.path), libraryEntry.path);
    try { assertPortableLibrary(value); } catch { throw new Error('PACKAGE_LIBRARY_INVALID'); }
    library = value as PortableLibrary | PortableLibraryV2;
    if (library.systemCode !== typedManifest.systemCode || library.schemaKey !== typedManifest.schemaKey || library.schemaVersion !== typedManifest.schemaVersion) throw new Error('PACKAGE_LIBRARY_INVALID');
    assertImagesExist(typedManifest, library, files);
  }
  const monsterEntries = typedManifest.files.filter((entry) => entry.role === 'monster-data');
  if (typedManifest.formatVersion === 2 && typedManifest.packageKind === 'library') monsterEntries.sort((left, right) => left.path.localeCompare(right.path, 'en'));
  if (typedManifest.packageKind === 'monster' && (monsterEntries.length !== 1 || monsterEntries[0]?.path !== 'monster.json')) throw new Error('PACKAGE_MONSTER_INVALID');
  if (typedManifest.formatVersion === 2 && typedManifest.packageKind === 'library') {
    const refs = (library as PortableLibraryV2 | null)?.library.monsters;
    const paths = new Set(monsterEntries.map((entry) => entry.path));
    if (!refs || refs.length !== paths.size || refs.some((path, index) => !paths.has(path) || path !== `monsters/${String(index + 1).padStart(6, '0')}.monster.json`)) throw new Error('PACKAGE_CROSS_REFERENCE_INVALID');
  }
  for (const entry of monsterEntries) {
    const value = parseJson(files.get(entry.path), entry.path);
    const contract = module.portable.validatePortable(value, typedManifest.formatVersion);
    if (isValidationBlocking(contract)) throw new Error(`PACKAGE_CODEC_VALIDATION_FAILED: ${contract.issues.map((issue) => issue.path).join(',')}`);
    warnings.push(...validationWarnings(contract).map((message) => `${entry.path}: ${message}`));
    infos.push(...validationInfos(contract).map((message) => `${entry.path}: ${message}`));
    const envelope = value as PortableMonsterEnvelope | PortableMonsterEnvelopeV2;
    if (envelope.systemCode !== typedManifest.systemCode || envelope.schemaKey !== typedManifest.schemaKey || envelope.schemaVersion !== typedManifest.schemaVersion) throw new Error(`PACKAGE_MONSTER_INVALID: ${entry.path}`);
    assertImagesExist(typedManifest, envelope, files);
    monsters.push({ envelope, entryPath: entry.path, sourceName: envelope.monster.name, finalName: envelope.monster.name, status: envelope.monster.status, imageDataUrl: imageDataUrl(envelope.monster.image, files) });
  }
  if (monsters.length !== typedManifest.counts.monsters) throw new Error('A quantidade de monstros diverge do manifesto.');
  if (typedManifest.formatVersion === 2) {
    const references: Array<{ path: string; mediaType: string; width: number; height: number }> = [];
    const libraryImage = library?.library.image;
    if (libraryImage) references.push(libraryImage);
    for (const [index, monster] of monsters.entries()) {
      const image = monster.envelope.monster.image;
      if (!image) continue;
      const expectedPath = typedManifest.packageKind === 'monster' ? 'images/monster/main.webp' : `images/monsters/${String(index + 1).padStart(6, '0')}.webp`;
      if (image.path !== expectedPath) throw new Error(`PACKAGE_CROSS_REFERENCE_INVALID: ${image.path}`);
      references.push(image);
    }
    if (libraryImage && libraryImage.path !== 'images/library/cover.webp') throw new Error(`PACKAGE_CROSS_REFERENCE_INVALID: ${libraryImage.path}`);
    const referenced = new Set<string>();
    for (const image of references) {
      if (referenced.has(image.path)) throw new Error(`PACKAGE_IMAGE_REFERENCE_CONFLICT: ${image.path}`);
      referenced.add(image.path);
      const bytes = files.get(image.path);
      if (!bytes) throw new Error(`PACKAGE_IMAGE_MISSING: ${image.path}`);
      await validateRasterImage(image, bytes);
    }
    for (const entry of typedManifest.files.filter((file) => file.role.endsWith('-image'))) {
      if (!referenced.has(entry.path)) throw new Error(`PACKAGE_IMAGE_UNREFERENCED: ${entry.path}`);
    }
  }

  const targetRows = targetLibraryId ? await listMonsters(targetLibraryId, 'all') : [];
  if (targetLibraryId) {
    const targetLibrary = (await listLibraries()).find((item) => item.id === targetLibraryId);
    if (!targetLibrary || targetLibrary.systemCode !== typedManifest.systemCode) throw new Error('PACKAGE_TARGET_SYSTEM_MISMATCH');
  }
  const reserved = targetRows.map((row) => row.name);
  for (const monster of monsters) {
    monster.finalName = resolveImportedName(monster.sourceName, reserved);
    reserved.push(monster.finalName);
  }
  const libraries = await listLibraries();
  const finalLibraryName = library ? resolveImportedName(library.library.name, libraries.map((item) => item.name)) : null;
  const planId = crypto.randomUUID();
  const planRegistry = registryOverride ?? registry;
  plans.set(planId, { manifest: typedManifest, library, monsters, files, finalLibraryName, module, registry: planRegistry, warnings, infos });
  return {
    planId,
    inspection: {
      packageKind: typedManifest.packageKind,
      systemCode: typedManifest.systemCode,
      schemaKey: typedManifest.schemaKey,
      schemaVersion: typedManifest.schemaVersion,
      libraryName: library?.library.name ?? null,
      monsterCount: monsters.length,
      activeCount: monsters.filter((monster) => monster.status === 'active').length,
      archivedCount: monsters.filter((monster) => monster.status === 'archived').length,
      imageCount: typedManifest.counts.images,
      compressedBytes: file.size,
      uncompressedBytes: typedManifest.totalUncompressedBytes,
      sameZipImportedBefore: false,
      previousImportAt: null,
      warnings: uniqueWarnings(warnings),
      infos: uniqueWarnings(infos),
      errors: [],
      monstersPreview: monsters.map(({ sourceName, finalName, status }) => ({ sourceName, finalName, status })),
    },
  };
}

export function cancelPortableImport(planId: string): void { plans.delete(planId); }

export async function executePortableImport(options: { planId: string; targetLibraryId?: string; createLibrary?: boolean }, expectedKind: 'library' | 'monster', onMonster?: (name: string, completed: number, total: number) => void, progressOffset = 0, progressTotal = 0, onNativeProgress?: (progress: ImportProgress) => void): Promise<ImportReport> {
  const plan = plans.get(options.planId);
  if (!plan) throw new Error('O pacote expirou. Selecione-o novamente para inspecionar.');
  if (plan.manifest.packageKind !== expectedKind) throw new Error(`Este pacote é do tipo ${plan.manifest.packageKind}; abra o fluxo de importação correspondente.`);
  plans.delete(options.planId);
  let createdLibrary: Library | null = null;
  const createdMonsters: MonsterRecord[] = [];
  let libraryId = options.targetLibraryId;
  try {
    if (isTauri()) {
      const createsLibrary = plan.manifest.packageKind === 'library' && options.createLibrary !== false;
      if (createsLibrary && !plan.library) throw new Error('PACKAGE_LIBRARY_INVALID');
      const recordLibraryId = libraryId ?? crypto.randomUUID();
      const records = plan.monsters.map((item) => {
        const envelope = structuredClone(item.envelope);
        envelope.monster.name = item.finalName;
        return preparePortableMonsterRecord(
          envelope,
          plan.module,
          { monsterId: crypto.randomUUID(), libraryId: recordLibraryId, now: new Date().toISOString(), nextId: () => crypto.randomUUID() },
          imageDataUrl(item.envelope.monster.image, plan.files),
        );
      });
      for (const [index, record] of records.entries()) {
        const validation = plan.module.validateDocument(record.document);
        if (isValidationBlocking(validation)) throw new Error(`PACKAGE_MONSTER_INVALID: ${validation.issues.map((issue) => issue.path).join(',')}`);
        const entryPath = plan.monsters[index]?.entryPath ?? 'monster.json';
        plan.warnings.push(...validationWarnings(validation).map((message) => `${entryPath}: ${message}`));
        plan.infos.push(...validationInfos(validation).map((message) => `${entryPath}: ${message}`));
      }
      const stopListening = await listen<ImportProgress>('portable-import-progress', ({ payload }) => onNativeProgress?.(payload));
      let batch: { libraryId: string; monsters: MonsterRecord[] };
      try {
        batch = await invoke<{ libraryId: string; monsters: MonsterRecord[] }>('portable_import_batch', {
          libraryId: createsLibrary ? null : libraryId,
          libraryName: createsLibrary ? plan.finalLibraryName ?? plan.library?.library.name : null,
          systemCode: plan.manifest.systemCode,
          libraryImageDataUrl: createsLibrary && plan.library ? imageDataUrl(plan.library.library.image, plan.files) : null,
          records,
        });
      } finally { stopListening(); }
      libraryId = batch.libraryId;
      createdMonsters.push(...batch.monsters);
      if (createsLibrary) createdLibrary = (await listLibraries()).find((library) => library.id === batch.libraryId) ?? null;
    } else {
    if (plan.manifest.packageKind === 'library' && options.createLibrary !== false) {
      if (!plan.library) throw new Error('PACKAGE_LIBRARY_INVALID');
      const cover = imageDataUrl(plan.library.library.image, plan.files);
      createdLibrary = await createLibrary({ name: plan.finalLibraryName ?? plan.library.library.name, systemCode: plan.manifest.systemCode, imageDataUrl: cover });
      libraryId = createdLibrary.id;
    }
    if (!libraryId) throw new Error('Selecione uma biblioteca de destino para importar os monstros.');
    for (const [index, item] of plan.monsters.entries()) {
      onMonster?.(item.finalName, progressOffset + index, progressTotal);
      const envelope = structuredClone(item.envelope);
      envelope.monster.name = item.finalName;
      const now = new Date().toISOString();
      const importedImage = imageDataUrl(item.envelope.monster.image, plan.files);
      const imported = preparePortableMonsterRecord(
        envelope,
        plan.module,
        { monsterId: crypto.randomUUID(), libraryId, now, nextId: () => crypto.randomUUID() },
        importedImage,
      );
      let record = await createMonster(libraryId, imported.document, imported.imageDataUrl, plan.registry);
      if (item.status === 'archived') {
        const archived = await setMonsterArchived(record.document.id, true, record.document.rowVersion ?? 1);
        record = { ...archived, validationNotices: record.validationNotices, validationWarnings: record.validationWarnings, validationInfos: record.validationInfos };
      }
      createdMonsters.push(record);
      onMonster?.(item.finalName, progressOffset + index + 1, progressTotal);
    }
    }
    const report: ImportReport = {
      operationId: crypto.randomUUID(),
      importedMonsterCount: createdMonsters.length,
      renamedMonsterCount: plan.monsters.filter((item) => item.sourceName !== item.finalName).length,
      warningCount: uniqueWarnings([...plan.warnings, ...createdMonsters.flatMap((record, index) => (record.validationWarnings ?? []).map((message) => `${plan.monsters[index]?.entryPath ?? 'monster.json'}: ${message}`))]).length,
      createdLibraryId: createdLibrary?.id ?? null,
      targetLibraryId: libraryId,
      openedMonsterId: createdMonsters[0]?.document.id ?? null,
      importedMonsterIds: createdMonsters.map((record) => record.document.id),
      warnings: uniqueWarnings([...plan.warnings, ...createdMonsters.flatMap((record, index) => (record.validationWarnings ?? []).map((message) => `${plan.monsters[index]?.entryPath ?? 'monster.json'}: ${message}`))]),
      infos: uniqueWarnings([...plan.infos, ...createdMonsters.flatMap((record, index) => (record.validationInfos ?? []).map((message) => `${plan.monsters[index]?.entryPath ?? 'monster.json'}: ${message}`))]),
    };
    return report;
  } catch (error) {
    const cleanupErrors: string[] = [];
    if (createdLibrary) {
      try {
        await moveLibraryToTrash(createdLibrary);
        await deleteLibraryPermanently(createdLibrary.id, createdLibrary.name);
      } catch { cleanupErrors.push(createdLibrary.name); }
    } else {
      for (const record of createdMonsters.reverse()) {
        try {
          await moveMonsterToTrash(record.document.id, record.document.rowVersion ?? 1);
          await deleteMonsterPermanently(record.document.id, record.document.name);
        } catch { cleanupErrors.push(record.document.name); }
      }
    }
    const detail = error instanceof Error ? error.message : 'A importação não foi concluída.';
    if (cleanupErrors.length) throw new Error(`${detail}\nNão foi possível desfazer estes registros: ${cleanupErrors.join(', ')}.`);
    throw error;
  }
}

export async function rollbackPortableImports(batch: ImportReport[]): Promise<void> {
  const errors: string[] = [];
  for (const report of [...batch].reverse()) {
    if (report.createdLibraryId) {
      const library = (await listLibraries()).find((item) => item.id === report.createdLibraryId);
      if (!library) continue;
      try { await moveLibraryToTrash(library); await deleteLibraryPermanently(library.id, library.name); }
      catch { errors.push(library.name); }
      continue;
    }
    for (const id of [...(report.importedMonsterIds ?? (report.openedMonsterId ? [report.openedMonsterId] : []))].reverse()) {
      try {
        const record = await getMonster(id);
        await moveMonsterToTrash(id, record.document.rowVersion ?? 1);
        await deleteMonsterPermanently(id, record.document.name);
      } catch { errors.push(id); }
    }
  }
  if (errors.length) throw new Error(`A importação falhou e não foi possível desfazer todos os registros: ${errors.join(', ')}.`);
}

export async function executePortableImportBatch(items: Array<{ planId: string; targetLibraryId?: string; createLibrary?: boolean }>, expectedKind: 'library' | 'monster', onProgress?: (progress: ImportProgress) => void): Promise<ImportReport> {
  if (!items.length) throw new Error('Selecione pelo menos um pacote para importar.');
  const batchPlans = items.map((item) => {
    const plan = plans.get(item.planId);
    if (!plan) throw new Error('Um pacote expirou. Valide novamente o lote antes de importar.');
    if (plan.manifest.packageKind !== expectedKind) throw new Error(`Um pacote é do tipo ${plan.manifest.packageKind}; remova-o ou use o fluxo correspondente.`);
    return { item, plan };
  });
  if (expectedKind === 'library') {
    const reserved = (await listLibraries()).map((library) => library.name);
    for (const { plan } of batchPlans) {
      if (!plan.library) throw new Error('Um pacote de biblioteca está incompleto. Valide novamente o lote.');
      plan.finalLibraryName = resolveImportedName(plan.library.library.name, reserved);
      reserved.push(plan.finalLibraryName);
    }
  } else {
    const reservedByLibrary = new Map<string, string[]>();
    for (const { item, plan } of batchPlans) {
      const libraryId = item.targetLibraryId;
      if (!libraryId) throw new Error('Selecione uma biblioteca de destino para importar os monstros.');
      if (!reservedByLibrary.has(libraryId)) reservedByLibrary.set(libraryId, (await listMonsters(libraryId, 'all')).map((monster) => monster.name));
      const reserved = reservedByLibrary.get(libraryId)!;
      for (const monster of plan.monsters) {
        monster.finalName = resolveImportedName(monster.sourceName, reserved);
        reserved.push(monster.finalName);
      }
    }
  }
  const completed: ImportReport[] = [];
  const totalMonsters = batchPlans.reduce((sum, { plan }) => sum + plan.monsters.length, 0);
  let importedMonsters = 0;
  try {
    for (const item of items) {
      const plan = plans.get(item.planId)!;
      const progressOffset = importedMonsters;
      onProgress?.({ phase: 'importing-records', completed: importedMonsters, total: totalMonsters, message: 'Importando monstros', currentMonsterName: plan.monsters[0]?.finalName ?? null });
      completed.push(await executePortableImport(item, expectedKind, (name, count, total) => {
        importedMonsters = count;
        onProgress?.({ phase: 'importing-records', completed: count, total, message: 'Importando monstro', currentMonsterName: name });
      }, importedMonsters, totalMonsters, (progress) => {
        onProgress?.({
          ...progress,
          completed: progressOffset + (progress.completed ?? 0),
          total: totalMonsters,
        });
      }));
    }
  } catch (error) {
    try { await rollbackPortableImports(completed); }
    catch (rollbackError) {
      const detail = rollbackError instanceof Error ? rollbackError.message : 'Não foi possível reverter o lote.';
      throw new Error(`${error instanceof Error ? error.message : 'A importação falhou.'} ${detail}`);
    }
    throw error;
  }
  const first = completed[0];
  return {
    ...first, operationId: crypto.randomUUID(),
    importedMonsterCount: completed.reduce((sum, report) => sum + report.importedMonsterCount, 0),
    renamedMonsterCount: completed.reduce((sum, report) => sum + report.renamedMonsterCount, 0),
    warningCount: completed.reduce((sum, report) => sum + report.warningCount, 0),
    importedMonsterIds: completed.flatMap((report) => report.importedMonsterIds ?? []),
    warnings: completed.flatMap((report) => report.warnings),
    infos: completed.flatMap((report) => report.infos ?? []),
  };
}

