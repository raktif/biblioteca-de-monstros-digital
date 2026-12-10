import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultSystemsRoot = resolve(repositoryRoot, 'systems');
const defaultOutput = resolve(repositoryRoot, 'src/generated/system-registry.ts');

function fail(message) {
  throw new Error(`SYSTEM_MANIFEST_INVALID: ${message}`);
}

function positiveVersions(value, field, code) {
  if (!Array.isArray(value) || value.length === 0 || value.some((version) => !Number.isInteger(version) || version < 1)) {
    fail(`${code}.${field} deve ser uma lista não vazia de inteiros positivos.`);
  }
  if (new Set(value).size !== value.length) fail(`${code}.${field} contém versões duplicadas.`);
  return [...value].sort((a, b) => a - b);
}

async function requireFile(allowedRoot, baseDirectory, relativePath, label, code) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || isAbsolute(relativePath)) {
    fail(`${code}.${label} deve ser um caminho relativo.`);
  }
  const target = resolve(baseDirectory, relativePath);
  const insideRoot = relative(allowedRoot, target);
  if (insideRoot === '..' || insideRoot.startsWith(`..${sep}`) || isAbsolute(insideRoot)) {
    fail(`${code}.${label} não pode sair da raiz do repositório.`);
  }
  try {
    const [canonicalRoot, canonicalTarget] = await Promise.all([realpath(allowedRoot), realpath(target)]);
    const canonicalRelative = relative(canonicalRoot, canonicalTarget);
    if (canonicalRelative === '..' || canonicalRelative.startsWith(`..${sep}`) || isAbsolute(canonicalRelative)) {
      fail(`${code}.${label} escapes the repository root.`);
    }
    if (!(await stat(canonicalTarget)).isFile()) fail(`${code}.${label} is not a file.`);
    return canonicalTarget;
  } catch (error) {
    if (error.message.startsWith('SYSTEM_MANIFEST_INVALID:')) throw error;
    fail(`${code}.${label} not found: ${relativePath}`);
  }
}

function validateDescriptor(manifest, directoryCode) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail(`${directoryCode}: manifest deve ser objeto.`);
  if (manifest.manifestVersion !== 1) fail(`${directoryCode}: manifestVersion não suportada.`);
  if (typeof manifest.code !== 'string' || !/^[a-z][a-z0-9_-]{1,31}$/.test(manifest.code)) fail(`${directoryCode}: code inválido.`);
  if (manifest.code !== directoryCode) fail(`${directoryCode}: code diverge do diretório.`);
  if (typeof manifest.displayName !== 'string' || !manifest.displayName.trim()) fail(`${directoryCode}: displayName obrigatório.`);
  if (typeof manifest.moduleVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.moduleVersion)) fail(`${directoryCode}: moduleVersion deve ser semver.`);
  if (!manifest.monster || typeof manifest.monster !== 'object') fail(`${directoryCode}: monster obrigatório.`);
  const { schemaKey, currentSchemaVersion } = manifest.monster;
  if (typeof schemaKey !== 'string' || !schemaKey.trim()) fail(`${directoryCode}: monster.schemaKey obrigatório.`);
  const schemaVersions = positiveVersions(manifest.monster.supportedSchemaVersions, 'monster.supportedSchemaVersions', directoryCode);
  if (!Number.isInteger(currentSchemaVersion) || !schemaVersions.includes(currentSchemaVersion)) fail(`${directoryCode}: currentSchemaVersion deve estar em supportedSchemaVersions.`);
  if (!manifest.monster.contracts || typeof manifest.monster.contracts !== 'object' || Array.isArray(manifest.monster.contracts)) fail(`${directoryCode}: monster.contracts obrigatório.`);
  const contractVersions = Object.keys(manifest.monster.contracts).map(Number).sort((a, b) => a - b);
  if (contractVersions.length !== schemaVersions.length || contractVersions.some((version, index) => version !== schemaVersions[index])) {
    fail(`${directoryCode}: cada schema suportado deve possuir exatamente um contrato declarado.`);
  }
  if (!manifest.portable || typeof manifest.portable !== 'object') fail(`${directoryCode}: portable obrigatório.`);
  const readFormatVersions = positiveVersions(manifest.portable.readFormatVersions, 'portable.readFormatVersions', directoryCode);
  if (!Number.isInteger(manifest.portable.writeFormatVersion) || !readFormatVersions.includes(manifest.portable.writeFormatVersion)) {
    fail(`${directoryCode}: writeFormatVersion deve estar entre readFormatVersions.`);
  }
  const portableContracts = manifest.portable.contracts ?? {};
  for (const formatVersion of readFormatVersions.filter((version) => version >= 2)) {
    const contracts = portableContracts[String(formatVersion)];
    if (!contracts || typeof contracts !== 'object' || Array.isArray(contracts)) fail(`${directoryCode}: portable.contracts.${formatVersion} obrigatório.`);
    const versions = Object.keys(contracts).map(Number).sort((a, b) => a - b);
    if (versions.length !== schemaVersions.length || versions.some((version, index) => version !== schemaVersions[index])) fail(`${directoryCode}: portable.contracts.${formatVersion} deve declarar cada schemaVersion suportada.`);
  }
  if (!manifest.fixtures || typeof manifest.fixtures.validMonster !== 'string') fail(`${directoryCode}: fixtures.validMonster obrigatório.`);
  return {
    manifestVersion: 1,
    code: manifest.code,
    displayName: manifest.displayName,
    moduleVersion: manifest.moduleVersion,
    monster: {
      schemaKey,
      currentSchemaVersion,
      supportedSchemaVersions: schemaVersions,
      contracts: manifest.monster.contracts,
    },
    portable: { readFormatVersions, writeFormatVersion: manifest.portable.writeFormatVersion, contracts: portableContracts },
    fixtures: manifest.fixtures,
  };
}

export async function discoverSystems(systemsRoot = defaultSystemsRoot) {
  const root = resolve(systemsRoot);
  const allowedRoot = dirname(root);
  const commonSchemaPath = resolve(allowedRoot, 'schemas/core/v1/monster-common.schema.json');
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
  const entries = [];
  for (const code of names) {
    const systemRoot = resolve(root, code);
    const manifestCandidate = resolve(systemRoot, 'system.json');
    try {
      await stat(manifestCandidate);
    } catch {
      continue;
    }
    const manifestPath = await requireFile(allowedRoot, systemRoot, 'system.json', 'system.json', code);
    let raw;
    try {
      raw = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch (error) {
      fail(`${code}: JSON inválido (${error.message}).`);
    }
    const manifest = validateDescriptor(raw, code);
    await requireFile(allowedRoot, systemRoot, 'web/index.ts', 'web/index.ts', code);
    await requireFile(allowedRoot, systemRoot, 'native/mod.rs', 'native/mod.rs', code);
    const fixtureByVersion = new Map();
    for (const version of manifest.monster.supportedSchemaVersions) {
      const fixtureRelativePath = manifest.fixtures.bySchemaVersion?.[String(version)] ?? manifest.fixtures.validMonster;
      const fixturePath = await requireFile(allowedRoot, systemRoot, fixtureRelativePath, `fixtures.bySchemaVersion.${version}`, code);
      try { fixtureByVersion.set(version, JSON.parse(await readFile(fixturePath, 'utf8'))); }
      catch { fail(`${code}: fixture JSON parse failed for schema ${version}.`); }
    }
    const schemas = [];
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    try {
      const commonSchema = JSON.parse(await readFile(commonSchemaPath, 'utf8'));
      ajv.addSchema(commonSchema);
    } catch (error) {
      if (error.code !== 'ENOENT') fail(`${code}: schema comum inválido (${error.message}).`);
    }
    const portableSchemas = [];
    const portableV1CommonPath = resolve(allowedRoot, 'schemas/portable/v1/common.schema.json');
    const portableV2CommonPath = resolve(allowedRoot, 'schemas/portable/v2/common.schema.json');
    for (const [formatVersion, commonPath] of [[1, portableV1CommonPath], [2, portableV2CommonPath]]) {
      if (!manifest.portable.readFormatVersions.includes(formatVersion)) continue;
      try { ajv.addSchema(JSON.parse(await readFile(commonPath, 'utf8'))); }
      catch (error) { if (error.code !== 'ENOENT') fail(`${code}: common portable ${formatVersion} inválido (${error.message}).`); }
    }
    for (const formatVersion of manifest.portable.readFormatVersions) {
      if (formatVersion === 1 && typeof manifest.portable.contracts['1'] !== 'string') continue;
      for (const schemaVersion of manifest.monster.supportedSchemaVersions) {
        const portablePath = formatVersion === 1 ? manifest.portable.contracts['1'] : manifest.portable.contracts[String(formatVersion)][String(schemaVersion)];
        const resolved = await requireFile(allowedRoot, systemRoot, portablePath, `portable.contracts.${formatVersion}.${schemaVersion}`, code);
        let schema;
        try { schema = JSON.parse(await readFile(resolved, 'utf8')); } catch { fail(`${code}: portable schema ${formatVersion}/${schemaVersion} inválido.`); }
        try { ajv.compile(schema); } catch (error) { fail(`${code}: portable schema ${formatVersion}/${schemaVersion} inválido (${error.message}).`); }
        portableSchemas.push({ formatVersion, schemaVersion, path: portablePath });
      }
    }
    for (const version of manifest.monster.supportedSchemaVersions) {
      const schemaPath = manifest.monster.contracts[String(version)];
      const resolved = await requireFile(allowedRoot, systemRoot, schemaPath, `monster.contracts.${version}`, code);
      try {
        const schema = JSON.parse(await readFile(resolved, 'utf8'));
        schemas.push({ version, path: schemaPath, schema });
      } catch {
        fail(`${code}: schema ${version} não contém JSON válido.`);
      }
    }
    for (const { version, schema } of schemas) {
      const fixture = fixtureByVersion.get(version);
      let validate;
      try { validate = ajv.compile(schema); } catch (error) { fail(`${code}: schema ${version} inválido (${error.message}).`); }
      if (!validate(fixture)) fail(`${code}: fixture inválida para schema ${version}: ${ajv.errorsText(validate.errors)}`);
    }
    for (const schema of schemas) delete schema.schema;
    entries.push({ code, systemRoot, manifestPath, manifest, schemas, portableSchemas });
  }
  const codes = new Set();
  const schemas = new Set();
  for (const entry of entries) {
    if (codes.has(entry.code)) fail(`código duplicado: ${entry.code}`);
    codes.add(entry.code);
    for (const { version } of entry.schemas) {
      const key = `${entry.manifest.monster.schemaKey}\0${version}`;
      if (schemas.has(key)) fail(`schemaKey/schemaVersion duplicado: ${entry.manifest.monster.schemaKey}@${version}`);
      schemas.add(key);
    }
  }
  return entries;
}

function quote(value) {
  return JSON.stringify(value);
}

function descriptorSource(manifest) {
  const descriptor = {
    manifestVersion: manifest.manifestVersion,
    code: manifest.code,
    displayName: manifest.displayName,
    moduleVersion: manifest.moduleVersion,
    monster: {
      schemaKey: manifest.monster.schemaKey,
      currentSchemaVersion: manifest.monster.currentSchemaVersion,
      supportedSchemaVersions: manifest.monster.supportedSchemaVersions,
    },
    portable: manifest.portable,
  };
  return [
    "import type { SystemDescriptor } from '../../../src/core/systems/system-module';",
    '',
    `export const systemDescriptor: SystemDescriptor = ${JSON.stringify(descriptor, null, 2).replace(/"([a-zA-Z_$][\w$]*)":/g, '$1:')};`,
    '',
  ].join('\n');
}

export function renderRegistry(entries, outputPath = defaultOutput) {
  const outputDirectory = dirname(resolve(outputPath));
  const lines = [
    "import type { RegisteredSystem } from '../core/systems/registry';",
    "import type { SystemDescriptor } from '../core/systems/system-module';",
    '',
  ];
  for (const [index, { systemRoot }] of entries.entries()) {
    const symbol = `systemDescriptor${index}`;
    const descriptorFile = resolve(systemRoot, 'web/system-descriptor.generated.ts');
    let descriptorImport = relative(outputDirectory, descriptorFile).split(sep).join('/');
    if (!descriptorImport.startsWith('.')) descriptorImport = `./${descriptorImport}`;
    descriptorImport = descriptorImport.replace(/\.ts$/, '');
    lines.push(`import { systemDescriptor as ${symbol} } from ${quote(descriptorImport)};`);
  }
  lines.push('');
  for (const [index, { systemRoot }] of entries.entries()) {
    const symbol = `systemDescriptor${index}`;
    const moduleFile = resolve(systemRoot, 'web/index.ts');
    let importPath = relative(outputDirectory, moduleFile).split(sep).join('/');
    if (!importPath.startsWith('.')) importPath = `./${importPath}`;
    importPath = importPath.replace(/\.ts$/, '');
    lines.push(`const system${index}: RegisteredSystem = { descriptor: ${symbol}, load: async () => (await import(${quote(importPath)})).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };`);
    lines.push('');
  }
  lines.push('export const systemDescriptors: readonly SystemDescriptor[] = [');
  for (const [index] of entries.entries()) lines.push(`  systemDescriptor${index},`);
  lines.push('];', '');
  lines.push('export const registeredSystems: readonly RegisteredSystem[] = [');
  for (const [index] of entries.entries()) lines.push(`  system${index},`);
  lines.push('];', '');
  lines.push("export { SystemRegistry } from '../core/systems/registry';", '');
  return `${lines.join('\n')}\n`;
}

export async function generateRegistry({ systemsRoot = defaultSystemsRoot, outputPath = defaultOutput, checkOnly = false } = {}) {
  const entries = await discoverSystems(systemsRoot);
  if (entries.length === 0) fail('nenhum manifest de sistema foi encontrado.');
  const generated = renderRegistry(entries, outputPath);
  const generatedDescriptors = entries.map(({ manifest, systemRoot }) => ({
    path: resolve(systemRoot, 'web/system-descriptor.generated.ts'),
    content: descriptorSource(manifest),
  }));
  if (checkOnly) {
    let existing = '';
    try { existing = await readFile(outputPath, 'utf8'); } catch { /* generated output is missing */ }
    if (existing.replace(/\r\n/g, '\n') !== generated) throw new Error('SYSTEM_REGISTRY_STALE: execute systems:generate.');
    for (const descriptor of generatedDescriptors) {
      let current = '';
      try { current = await readFile(descriptor.path, 'utf8'); } catch { /* generated descriptor is missing */ }
      if (current.replace(/\r\n/g, '\n') !== descriptor.content) throw new Error('SYSTEM_REGISTRY_STALE: execute systems:generate.');
    }
    return { entries, changed: false };
  }
  for (const descriptor of generatedDescriptors) {
    await mkdir(dirname(descriptor.path), { recursive: true });
    await writeFile(descriptor.path, descriptor.content, 'utf8');
  }
  await writeFile(outputPath, generated, 'utf8');
  return { entries, changed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const checkOnly = process.argv.includes('--check');
  try {
    const { entries, changed } = await generateRegistry({ checkOnly });
    console.log(`${changed ? 'Registry gerado' : 'Registry atualizado'}: ${entries.map(({ code }) => code).join(', ')}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
