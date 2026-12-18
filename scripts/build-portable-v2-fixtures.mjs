import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync } from 'fflate';

const root = path.resolve('fixtures/portable-v2');
const expected = JSON.parse(await readFile('fixtures/expected-results.json', 'utf8'));
const read = async (name) => JSON.parse(await readFile(path.join(root, 'examples', name), 'utf8'));
const add = await read('add2e-monster.json');
const shadow = await read('shadowlords3e-monster.json');
const fixture = await read('fixture-system-monster.json');
const png = makePng(8, 8);
function crc32(bytes) { let c = 0xffffffff; for (const byte of bytes) { c ^= byte; for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const name = Buffer.from(type); const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); name.copy(out, 4); data.copy(out, 8); out.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length); return out; }
function makePng(width, height) { const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6; const raw = Buffer.alloc(height * (1 + width * 4)); for (let y = 0; y < height; y++) raw[y * (1 + width * 4)] = 0; return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
function setImage(monster, imagePath) { monster.monster.image = { path: imagePath, mediaType: 'image/png', width: 8, height: 8 }; }
function json(value) { return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8'); }
function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function makeManifest(kind, system, schemaKey, schemaVersion, files, monsters, libraries = 0) {
  const entries = Object.entries(files).map(([filePath, bytes]) => ({ path: filePath, role: filePath === 'library.json' ? 'library-data' : filePath.endsWith('.json') ? 'monster-data' : filePath.includes('/library/') ? 'library-image' : 'monster-image', mediaType: filePath.endsWith('.json') ? 'application/json' : 'image/png', size: bytes.length, sha256: hash(bytes) })).sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const active = monsters.filter((item) => item.monster.status === 'active').length;
  const archived = monsters.length - active;
  return { format: 'biblioteca-de-monstros-digital.package', formatVersion: 2, kind: 'package-manifest', packageKind: kind, systemCode: system, schemaKey, schemaVersion, moduleVersion: '1.0.0', exportedAt: '2026-12-04T18:30:00Z', generator: { name: 'Biblioteca de Monstros Digital', version: '1.0.0' }, counts: { libraries, monsters: monsters.length, activeMonsters: active, archivedMonsters: archived, images: entries.filter((item) => item.role.endsWith('-image')).length, files: entries.length }, totalUncompressedBytes: entries.reduce((sum, item) => sum + item.size, 0), files: entries };
}
async function packageFile(name, files, manifest) { const archive = { 'manifest.json': json(manifest), ...files }; const bytes = zipSync(archive, { level: 6 }); const out = path.join(root, name); await mkdir(path.dirname(out), { recursive: true }); await writeFile(out, bytes); return bytes; }
async function monsterPackage(name, envelope, withImage = false) { const value = structuredClone(envelope); const files = {}; if (withImage) { setImage(value, 'images/monster/main.webp'); files['images/monster/main.webp'] = png; } files['monster.json'] = json(value); const manifest = makeManifest('monster', value.systemCode, value.schemaKey, value.schemaVersion, files, [value]); return packageFile(name, files, manifest); }
await monsterPackage('valid/add2e-monster-with-image-v2.zip', add, true);
await monsterPackage('valid/shadowlords3e-monster-v2.zip', shadow);
await monsterPackage('valid/fixture-system-monster-v2.zip', fixture);
const one = structuredClone(add); const two = structuredClone(add); two.monster.name = 'Bugbear do segundo ordinal';
setImage(one, 'images/monsters/000001.webp'); setImage(two, 'images/monsters/000002.webp');
const library = { format: 'biblioteca-de-monstros-digital.library', formatVersion: 2, kind: 'library', systemCode: add.systemCode, schemaKey: add.schemaKey, schemaVersion: 1, library: { name: 'Biblioteca AD&D de Referência v2', image: { path: 'images/library/cover.webp', mediaType: 'image/png', width: 8, height: 8 }, monsters: ['monsters/000001.monster.json', 'monsters/000002.monster.json'] } };
const libFiles = { 'images/library/cover.webp': png, 'images/monsters/000001.webp': png, 'images/monsters/000002.webp': png, 'library.json': json(library), 'monsters/000001.monster.json': json(one), 'monsters/000002.monster.json': json(two) };
await packageFile('valid/add2e-library-two-monsters-v2.zip', libFiles, makeManifest('library', add.systemCode, add.schemaKey, 1, libFiles, [one, two], 1));
const unknown = structuredClone(add); unknown.systemCode = 'unknown_rpg';
const unknownFiles = { 'monster.json': json(unknown) }; await packageFile('invalid/unknown-system-v2.zip', unknownFiles, makeManifest('monster', unknown.systemCode, unknown.schemaKey, 1, unknownFiles, [unknown]));
const traversalFiles = { 'monster.json': json(add), '../evil.json': Buffer.from('{}') }; const traversalManifest = makeManifest('monster', add.systemCode, add.schemaKey, 1, traversalFiles, [add]); await packageFile('invalid/path-traversal-v2.zip', traversalFiles, traversalManifest);
const extraFiles = { 'monster.json': json(add), 'extra.json': Buffer.from('{}') }; await packageFile('invalid/unlisted-extra-v2.zip', extraFiles, makeManifest('monster', add.systemCode, add.schemaKey, 1, { 'monster.json': extraFiles['monster.json'] }, [add]));
const hashFiles = { 'monster.json': json(add) }; const hashManifest = makeManifest('monster', add.systemCode, add.schemaKey, 1, hashFiles, [add]); hashManifest.files[0].sha256 = '0'.repeat(64); await packageFile('invalid/hash-mismatch-v2.zip', hashFiles, hashManifest);
const unsupported = structuredClone(add); unsupported.schemaVersion = 2; const unsupportedFiles = { 'monster.json': json(unsupported) }; await packageFile('invalid/unsupported-schema-version-v2.zip', unsupportedFiles, makeManifest('monster', unsupported.systemCode, unsupported.schemaKey, 2, unsupportedFiles, [unsupported]));
const missingFiles = { 'monster.json': json(add) }; const missingManifest = makeManifest('monster', add.systemCode, add.schemaKey, 1, missingFiles, [add]); const missing = Buffer.from('{}'); missingManifest.files.push({ path: 'missing.json', role: 'monster-data', mediaType: 'application/json', size: missing.length, sha256: hash(missing) }); missingManifest.files.sort((a,b)=>a.path.localeCompare(b.path,'en')); missingManifest.counts.files++; missingManifest.totalUncompressedBytes += missing.length; await packageFile('invalid/missing-file-v2.zip', missingFiles, missingManifest);
const invalidImage = structuredClone(add); setImage(invalidImage, 'images/monster/main.webp'); const invalidImageFiles = { 'images/monster/main.webp': Buffer.from('not a png'), 'monster.json': json(invalidImage) }; await packageFile('invalid/invalid-image-v2.zip', invalidImageFiles, makeManifest('monster', invalidImage.systemCode, invalidImage.schemaKey, 1, invalidImageFiles, [invalidImage]));
const duplicateFiles = { 'monster.json': json(add) }; const duplicateManifest = makeManifest('monster', add.systemCode, add.schemaKey, 1, duplicateFiles, [add]); duplicateManifest.files.push({ ...duplicateManifest.files[0], role: 'library-data' }); duplicateManifest.counts.files++; duplicateManifest.totalUncompressedBytes += duplicateManifest.files[0].size; await packageFile('invalid/duplicate-path-v2.zip', duplicateFiles, duplicateManifest);
await writeFile(path.join(root, 'invalid/malformed-v2.zip'), Buffer.from('not a zip'));
for (const name of Object.keys(expected)) { if (!await import('node:fs/promises').then(({ access }) => access(path.join(root, name)).then(() => true, () => false))) throw Error('fixture absent: ' + name); }
function duplicateCentralDirectory(zip) {
  const data = Buffer.from(zip); let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error('EOCD absent');
  const centralOffset = data.readUInt32LE(eocd + 16); const centralSize = data.readUInt32LE(eocd + 12); const count = data.readUInt16LE(eocd + 10);
  let cursor = centralOffset; let duplicate;
  for (let index = 0; index < count; index++) {
    const nameLength = data.readUInt16LE(cursor + 28); const extraLength = data.readUInt16LE(cursor + 30); const commentLength = data.readUInt16LE(cursor + 32);
    const length = 46 + nameLength + extraLength + commentLength; const name = data.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (name === 'monster.json') duplicate = Buffer.from(data.subarray(cursor, cursor + length));
    cursor += length;
  }
  if (!duplicate) throw Error('monster.json central entry absent');
  const addition = duplicate.length; const out = Buffer.concat([data.subarray(0, centralOffset), data.subarray(centralOffset, centralOffset + centralSize), duplicate, data.subarray(centralOffset + centralSize)]);
  const newEnd = eocd + addition; out.writeUInt16LE(count + 1, newEnd + 8); out.writeUInt16LE(count + 1, newEnd + 10); out.writeUInt32LE(centralSize + addition, newEnd + 12);
  return out;
}
const duplicateZip=duplicateCentralDirectory(await readFile(path.join(root,'invalid/duplicate-path-v2.zip'))); await writeFile(path.join(root,'invalid/duplicate-path-v2.zip'),duplicateZip);
