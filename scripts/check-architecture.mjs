import { readdir, readFile, stat } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const violations = [];
const importPattern = /\b(?:from\s*|import\s*\()\s*['"]([^'"]+)['"]/g;

async function filesUnder(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(path));
    else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) files.push(path);
  }
  return files;
}

function display(path) { return relative(root, path).split(sep).join('/'); }

for (const path of [...await filesUnder(resolve(root, 'src')), ...await filesUnder(resolve(root, 'systems'))]) {
  const relativePath = display(path);
  const source = await readFile(path, 'utf8');
  const moduleMatch = /^systems\/([^/]+)\//.exec(relativePath);
  const isGeneratedRegistry = relativePath === 'src/generated/system-registry.ts';
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[1];
    const target = resolve(path.slice(0, path.lastIndexOf(sep)), specifier);
    const targetPath = display(target);
    if (relativePath.startsWith('src/') && !isGeneratedRegistry && targetPath.startsWith('systems/')) {
      violations.push(`${relativePath}: host imports a concrete system module (${specifier}).`);
    }
    const targetModule = /^systems\/([^/]+)\//.exec(targetPath);
    if (moduleMatch && targetModule && moduleMatch[1] !== targetModule[1]) {
      violations.push(`${relativePath}: system module imports another system (${specifier}).`);
    }
  }
  if (/^src\/(?:core|app|infrastructure|domain|portable)\//.test(relativePath)
      && /systemCode\s*===\s*['"](?:add2e|shadowlords3e)['"]/.test(source)) {
    violations.push(`${relativePath}: host contains a system-code branch.`);
  }
}

for (const obsolete of [
  'src/domain/validation.ts',
  'src/domain/add2e-vocabularies.ts',
  'src/domain/shadowlords-vocabularies.ts',
  'src/portable/mappers.ts',
  'src/portable/import-mappers.ts',
]) {
  try { await stat(resolve(root, obsolete)); violations.push(`${obsolete}: obsolete global implementation remains.`); } catch { /* removed */ }
}

for (const directory of await readdir(resolve(root, 'systems'), { withFileTypes: true })) {
  if (!directory.isDirectory()) continue;
  const manifestPath = resolve(root, 'systems', directory.name, 'system.json');
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.portable?.readFormatVersions?.includes(1) && typeof manifest.portable?.contracts?.['1'] !== 'string') {
      violations.push(`${display(manifestPath)}: portable v1 schema must be declared by its system manifest.`);
    }
    if (typeof manifest.fixtures?.validMonster !== 'string' || manifest.fixtures.validMonster.startsWith('..')) {
      violations.push(`${display(manifestPath)}: valid monster fixture must be owned by the system module.`);
    } else {
      try { await stat(resolve(root, 'systems', directory.name, manifest.fixtures.validMonster)); }
      catch { violations.push(`${display(manifestPath)}: declared valid monster fixture is missing.`); }
    }
  } catch (error) { violations.push(`${display(manifestPath)}: manifest could not be read (${error.message}).`); }
}

if (violations.length) {
  console.error(`ARCHITECTURE_CHECK_FAILED\n${violations.map((item) => `- ${item}`).join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('Architecture check passed.');
}
