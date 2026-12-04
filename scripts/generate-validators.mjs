import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { discoverSystems } from './generate-system-registry.mjs';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeUcs2Length = resolve(repositoryRoot, 'src/generated/ajv-runtime-ucs2length.js');
const runtimeEqual = resolve(repositoryRoot, 'src/generated/ajv-runtime-equal.js');
const commonMonsterSchemaPath = resolve(repositoryRoot, 'schemas/core/v1/monster-common.schema.json');
const checkOnly = process.argv.includes('--check');
let stale = false;

function relativeDisplay(path) {
  return relative(repositoryRoot, path).split(sep).join('/');
}

function moduleOutputPath(systemRoot) {
  return resolve(systemRoot, 'web/generated/validators.js');
}

function runtimeSpecifier(outputPath, runtimePath) {
  let specifier = relative(dirname(outputPath), runtimePath).split(sep).join('/');
  if (!specifier.startsWith('.')) specifier = `./${specifier}`;
  return specifier;
}

function rewriteRuntimeImports(code, outputPath) {
  return code
    .replace(
      /const (func\d+) = require\("ajv\/dist\/runtime\/ucs2length"\)\.default;/g,
      `import $1 from ${JSON.stringify(runtimeSpecifier(outputPath, runtimeUcs2Length))};`,
    )
    .replace(
      /const (func\d+) = require\("ajv\/dist\/runtime\/equal"\)\.default;/g,
      `import $1 from ${JSON.stringify(runtimeSpecifier(outputPath, runtimeEqual))};`,
    );
}

async function writeOrCheck(files) {
  for (const [path, content] of files) {
    if (checkOnly) {
      let current = '';
      try { current = await readFile(path, 'utf8'); } catch { /* generated output is missing */ }
      if (current !== content) {
        console.error(`Validadores gerados desatualizados: ${relativeDisplay(path)}`);
        stale = true;
      }
    } else {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, 'utf8');
      console.log(`Validadores gerados: ${relativeDisplay(path)}`);
    }
  }
}

function createAjv() {
  return new Ajv2020({
    allErrors: true,
    strict: true,
    formats: { 'date-time': true },
    code: { source: true, esm: true },
  });
}

async function generateSystemValidators(system) {
  const ajv = createAjv();
  const commonMonsterSchema = JSON.parse(await readFile(commonMonsterSchemaPath, 'utf8'));
  ajv.addSchema(commonMonsterSchema);
  const schemaIds = {};
  const declarations = ["import type { ValidateFunction } from 'ajv';"];
  for (const { version, path: schemaRelativePath } of system.schemas) {
    const schemaPath = resolve(system.systemRoot, schemaRelativePath);
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    ajv.compile(schema);
    const exportName = `validateMonsterV${version}`;
    schemaIds[exportName] = schema.$id;
    declarations.push(`export declare const ${exportName}: ValidateFunction;`);
  }
  declarations.push('');
  const outputPath = moduleOutputPath(system.systemRoot);
  const generated = rewriteRuntimeImports(standaloneCode(ajv, schemaIds), outputPath);
  await writeOrCheck([
    [outputPath, generated],
    [outputPath.replace(/\.js$/, '.d.ts'), declarations.join('\n')],
  ]);
}

async function generateLegacyPortableValidators() {
  // Portable v1 is an immutable compatibility contract. Its four validators
  // remain explicit until the separately specified portable v2 phase.
  const output = resolve(repositoryRoot, 'src/generated/ajv-portable-validators.js');
  const declaration = resolve(repositoryRoot, 'src/generated/ajv-portable-validators.d.ts');
  const schemas = [
    ['validateAdd2ePortable', 'schemas/portable/v1/add2e-monster.schema.json'],
    ['validateShadowlordsPortable', 'schemas/portable/v1/shadowlords3e-monster.schema.json'],
    ['validateLibraryPortable', 'schemas/portable/v1/library.schema.json'],
    ['validateManifestPortable', 'schemas/portable/v1/manifest.schema.json'],
  ];
  const common = JSON.parse(await readFile(resolve(repositoryRoot, 'schemas/portable/v1/common.schema.json'), 'utf8'));
  const ajv = createAjv();
  ajv.addSchema(common);
  const schemaIds = {};
  for (const [exportName, schemaRelativePath] of schemas) {
    const schema = JSON.parse(await readFile(resolve(repositoryRoot, schemaRelativePath), 'utf8'));
    ajv.compile(schema);
    schemaIds[exportName] = schema.$id;
  }
  const declarations = [
    "import type { ValidateFunction } from 'ajv';",
    ...schemas.map(([exportName]) => `export declare const ${exportName}: ValidateFunction;`),
    '',
  ].join('\n');
  await writeOrCheck([
    [output, rewriteRuntimeImports(standaloneCode(ajv, schemaIds), output)],
    [declaration, declarations],
  ]);
}

try {
  const systems = await discoverSystems();
  if (!systems.length) throw new Error('Nenhum manifest de sistema foi encontrado.');
  for (const system of systems) await generateSystemValidators(system);
  await generateLegacyPortableValidators();
  if (stale) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
