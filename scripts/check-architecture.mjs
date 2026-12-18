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

async function rustFilesUnder(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await rustFilesUnder(path));
    else if (entry.name.endsWith('.rs')) files.push(path);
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

for (const path of await filesUnder(resolve(root, 'src'))) {
  const relativePath = display(path);
  if ((await readFile(path, 'utf8')).includes('fixture_system')) {
    violations.push(relativePath + ': production host contains the test fixture system.');
  }
}

for (const path of await rustFilesUnder(resolve(root, 'src-tauri/src'))) {
  const relativePath = display(path);
  const fullSource = await readFile(path, 'utf8');
  const testBlock = fullSource.indexOf('\n#[cfg(test)]');
  const source = testBlock < 0 ? fullSource : fullSource.slice(0, testBlock);

  if (/\.get(?:_mut)?\(\s*["']profiles["']\s*\)|\[\s*["']profiles["']\s*\]|\.profiles\b|\b(?:monster_profiles|profile_climates|profile_terrains|profile_activity_periods)\b/.test(source)) {
    violations.push(relativePath + ': production Rust code depends on frozen legacy profile storage.');
  }
  if (source.includes('fixture_system')) {
    violations.push(relativePath + ': production Rust code contains the test fixture system.');
  }
  if (/\.get(?:_mut)?\(\s*["'](?:rating|notes|tags)["']\s*\)|\[\s*["'](?:rating|notes|tags)["']\s*\]|\.(?:rating|notes|tags)\b/.test(source)) {
    violations.push(relativePath + ': production Rust code contains fixture-specific fields.');
  }

  const globalRegistryCalls = [...source.matchAll(/(?:crate::)?system_registry::registry\s*\(/g)];
  if (relativePath === 'src-tauri/src/system_registry.rs') continue;
  if (relativePath === 'src-tauri/src/database.rs') {
    const allowedCompositionRoot = 'Self::with_registry(app_data_dir, system_registry::registry())';
    const remaining = source.split(allowedCompositionRoot).join('');
    if (remaining.match(/(?:crate::)?system_registry::registry\s*\(/g)?.length) {
      violations.push(relativePath + ': registry global may only be resolved by AppState::new.');
    }
  } else if (globalRegistryCalls.length) {
    violations.push(relativePath + ': domain or persistence code resolves the production registry globally.');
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
