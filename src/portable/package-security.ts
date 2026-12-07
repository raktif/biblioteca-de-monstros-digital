import type { PortableManifest } from './types';

export const PACKAGE_LIMITS = {
  libraryCompressedBytes: 2 * 1024 ** 3, libraryUncompressedBytes: 4 * 1024 ** 3, libraryEntries: 25_000,
  libraryMonsters: 10_000, individualCompressedBytes: 32 * 1024 ** 2, individualUncompressedBytes: 64 * 1024 ** 2,
  individualEntries: 10, jsonBytes: 5 * 1024 ** 2, libraryJsonBytes: 1 * 1024 ** 2, imageBytes: 16 * 1024 ** 2,
  pathLength: 512, maxDepth: 8,
} as const;
export type PackageEntry = { path: string; size: number; compressedSize: number; mediaType: string; role?: string; encrypted?: boolean; symbolicLink?: boolean; directory?: boolean };
export type PackageSecurityIssue = { code: string; path?: string; message: string };
export type PackageSecurityResult = { valid: boolean; issues: PackageSecurityIssue[] };

function normalizedPath(path: string): string { return path.normalize('NFC').toLowerCase(); }
function pathIssue(path: string, v2: boolean): PackageSecurityIssue | null {
  const normalized = path.normalize('NFC'); const segments = normalized.split('/');
  if (!normalized || new TextEncoder().encode(normalized).length > PACKAGE_LIMITS.pathLength || normalized.startsWith('/') || normalized.endsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.includes('\\') || normalized.includes(':') || segments.some((part) => !part || part === '.' || part === '..') || /[\u0000-\u001f\u007f]/.test(normalized)) return { code: 'PACKAGE_PATH_UNSAFE', path, message: 'Caminho de pacote inseguro.' };
  if (segments.length > PACKAGE_LIMITS.maxDepth) return { code: 'PACKAGE_PATH_DEPTH_EXCEEDED', path, message: 'Caminho profundo demais.' };
  if (v2 && (normalized !== path || !/^[a-z0-9._/-]+$/.test(path))) return { code: 'PACKAGE_PATH_NONCANONICAL', path, message: 'Caminho v2 fora do formato can?nico.' };
  return null;
}

export function validatePackageInventory(manifest: PortableManifest, entries: PackageEntry[], compressedBytes: number): PackageSecurityResult {
  const issues: PackageSecurityIssue[] = []; const library = manifest.packageKind === 'library'; const v2 = manifest.formatVersion === 2;
  const maxCompressed = library ? PACKAGE_LIMITS.libraryCompressedBytes : PACKAGE_LIMITS.individualCompressedBytes;
  const maxUncompressed = library ? PACKAGE_LIMITS.libraryUncompressedBytes : PACKAGE_LIMITS.individualUncompressedBytes;
  const maxEntries = library ? PACKAGE_LIMITS.libraryEntries : PACKAGE_LIMITS.individualEntries;
  if (compressedBytes > maxCompressed) issues.push({ code: 'PACKAGE_TOO_LARGE', message: 'Tamanho comprimido excedido.' });
  if (entries.length > maxEntries) issues.push({ code: 'PACKAGE_ENTRY_LIMIT_EXCEEDED', message: 'Quantidade de entradas excedida.' });
  const seen = new Set<string>();
  for (const entry of entries) {
    const problem = pathIssue(entry.path, v2); if (problem) issues.push(problem);
    const folded = normalizedPath(entry.path); if (seen.has(folded)) issues.push({ code: 'PACKAGE_DUPLICATE_PATH', path: entry.path, message: 'Caminho duplicado.' }); seen.add(folded);
    if (entry.encrypted) issues.push({ code: 'PACKAGE_ENCRYPTED', path: entry.path, message: 'Arquivo criptografado.' });
    if (entry.symbolicLink) issues.push({ code: 'PACKAGE_LINK_UNSAFE', path: entry.path, message: 'Link proibido.' });
    const limit = entry.path === 'manifest.json' || entry.path === 'library.json' ? PACKAGE_LIMITS.libraryJsonBytes : entry.mediaType === 'application/json' ? PACKAGE_LIMITS.jsonBytes : PACKAGE_LIMITS.imageBytes;
    if (!entry.directory && entry.size > limit) issues.push({ code: 'PACKAGE_FILE_TOO_LARGE', path: entry.path, message: 'Arquivo individual excede o limite.' });
    if (v2 && !entry.directory && entry.size / Math.max(entry.compressedSize, 1) > 100) issues.push({ code: 'PACKAGE_COMPRESSION_RATIO_EXCEEDED', path: entry.path, message: 'Raz?o de compress?o excede 100:1.' });
  }
  const uncompressed = entries.reduce((sum, entry) => sum + entry.size, 0);
  const compressed = entries.reduce((sum, entry) => sum + entry.compressedSize, 0);
  if (uncompressed > maxUncompressed) issues.push({ code: 'PACKAGE_UNCOMPRESSED_LIMIT_EXCEEDED', message: 'Tamanho descompactado excedido.' });
  if (v2 && uncompressed / Math.max(compressed, 1) > 100) issues.push({ code: 'PACKAGE_COMPRESSION_RATIO_EXCEEDED', message: 'Raz?o agregada excede 100:1.' });
  const declared = new Map(manifest.files.map((file) => [normalizedPath(file.path), file]));
  for (const entry of entries) {
    if (entry.directory || normalizedPath(entry.path) === 'manifest.json') continue;
    const file = declared.get(normalizedPath(entry.path));
    if (!file) issues.push({ code: 'PACKAGE_FILE_UNLISTED', path: entry.path, message: 'Arquivo n?o listado no manifesto.' });
    else if (file.size !== entry.size) issues.push({ code: 'PACKAGE_SIZE_MISMATCH', path: entry.path, message: 'Tamanho divergente.' });
  }
  for (const file of manifest.files) if (!entries.some((entry) => !entry.directory && normalizedPath(entry.path) === normalizedPath(file.path))) issues.push({ code: 'PACKAGE_FILE_MISSING', path: file.path, message: 'Arquivo listado ausente.' });
  if (manifest.counts.files !== manifest.files.length || manifest.counts.images !== manifest.files.filter((file) => file.role.endsWith('-image')).length || manifest.totalUncompressedBytes !== manifest.files.reduce((sum, file) => sum + file.size, 0) || manifest.counts.activeMonsters + manifest.counts.archivedMonsters !== manifest.counts.monsters) issues.push({ code: 'PACKAGE_COUNTS_INVALID', message: 'Contagens do manifesto inv?lidas.' });
  if (library ? manifest.counts.libraries !== 1 : manifest.counts.libraries !== 0 || manifest.counts.monsters !== (library ? manifest.counts.monsters : 1)) issues.push({ code: 'PACKAGE_COUNTS_INVALID', message: 'Contagens de pacote inv?lidas.' });
  return { valid: issues.length === 0, issues };
}
