export type ZipDirectoryEntry = { path: string; flags: number; method: number; compressedSize: number; uncompressedSize: number; directory: boolean; special: boolean };

export function inspectZipDirectory(bytes: Uint8Array): ZipDirectoryEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const invalid = (): never => { throw new Error('PACKAGE_ZIP_INVALID'); };
  const read32 = (offset: number) => { if (offset < 0 || offset + 4 > bytes.length) invalid(); return view.getUint32(offset, true); };
  const read16 = (offset: number) => { if (offset < 0 || offset + 2 > bytes.length) invalid(); return view.getUint16(offset, true); };
  const earliest = Math.max(0, bytes.length - 65_557);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= earliest; offset--) {
    if (read32(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0 || read16(end + 4) !== 0 || read16(end + 6) !== 0 || read16(end + 8) !== read16(end + 10)) invalid();
  const count = read16(end + 10); const centralSize = read32(end + 12); const centralOffset = read32(end + 16);
  const commentLength = read16(end + 20);
  if (end + 22 + commentLength !== bytes.length || centralOffset + centralSize !== end || !count || count > 25_000) invalid();
  const entries: ZipDirectoryEntry[] = []; const localFiles = new Map<number, string>(); let cursor = centralOffset;
  for (let index = 0; index < count; index++) {
    if (read32(cursor) !== 0x02014b50) invalid();
    const madeBy = read16(cursor + 4); const flags = read16(cursor + 8); const method = read16(cursor + 10);
    const compressedSize = read32(cursor + 20); const uncompressedSize = read32(cursor + 24);
    const nameLength = read16(cursor + 28); const extraLength = read16(cursor + 30); const entryCommentLength = read16(cursor + 32);
    const externalAttributes = read32(cursor + 38); const localOffset = read32(cursor + 42);
    if (flags & (1 | 0x40 | 0x2000)) throw new Error('PACKAGE_ENCRYPTED');
    if (method !== 0 && method !== 8) throw new Error('PACKAGE_COMPRESSION_UNSUPPORTED');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) invalid();
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    if (nameBytes.length !== nameLength || cursor + 46 + nameLength + extraLength + entryCommentLength > end) invalid();
    let path = '';
    try { path = new TextDecoder(flags & 0x0800 ? 'utf-8' : 'windows-1252', { fatal: true }).decode(nameBytes); } catch { invalid(); }
    if (read32(localOffset) !== 0x04034b50 || read16(localOffset + 6) !== flags || read16(localOffset + 8) !== method) invalid();
    const localNameLength = read16(localOffset + 26); const localExtraLength = read16(localOffset + 28);
    const localName = bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength);
    if (localNameLength !== nameLength || localName.some((byte, position) => byte !== nameBytes[position]) || localOffset + 30 + localNameLength + localExtraLength + compressedSize > centralOffset) invalid();
    const mode = madeBy >>> 8 === 3 ? externalAttributes >>> 16 : 0;
    const fileType = mode & 0xf000;
    const directory = path.endsWith('/');
    const special = fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000;
    if (special || (directory && (uncompressedSize !== 0 || (fileType !== 0 && fileType !== 0x4000))) || (!directory && fileType === 0x4000)) throw new Error('PACKAGE_ENTRY_UNSAFE');
    const previousPath = localFiles.get(localOffset);
    if (previousPath !== undefined && previousPath !== path) throw new Error('PACKAGE_ENTRY_UNSAFE');
    localFiles.set(localOffset, path);
    entries.push({ path, flags, method, compressedSize, uncompressedSize, directory, special });
    cursor += 46 + nameLength + extraLength + entryCommentLength;
    if (flags & 8) {
      // Data descriptors are outside the central directory and validated by the ZIP decoder.
    }
    if (cursor > centralOffset + centralSize) invalid();
    void localExtraLength;
  }
  if (cursor !== centralOffset + centralSize) invalid();
  return entries;
}
