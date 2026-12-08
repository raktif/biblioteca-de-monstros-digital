import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileFromFile } from 'json-schema-to-typescript';
import { discoverSystems } from './generate-system-registry.mjs';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const coreFields = [
  'id', 'libraryId', 'systemCode', 'schemaKey', 'schemaVersion', 'name', 'status',
  'image', 'contentHash', 'createdAt', 'updatedAt',
];
const optionalCoreFields = ['rowVersion'];
const commonSchemaPath = resolve(repositoryRoot, 'schemas/core/v1/monster-common.schema.json');

function outputPathFor(systemRoot, version) {
  return resolve(systemRoot, 'web', 'generated', `monster-v${version}.ts`);
}

function relativeDisplay(path) {
  return relative(repositoryRoot, path).split(sep).join('/');
}

function resolveLocalRef(schema, root, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 16) return schema;
  if (typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/')) return schema;
  const target = schema.$ref.slice(2).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((value, key) => value?.[key], root);
  if (!target || typeof target !== 'object') return schema;
  const resolved = resolveLocalRef(target, root, depth + 1);
  return { ...resolved, ...Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$ref')) };
}

function schemaTypes(schema) {
  if (Array.isArray(schema.type)) return schema.type;
  if (typeof schema.type === 'string') return [schema.type];
  if (Object.hasOwn(schema, 'const')) return [schema.const === null ? 'null' : Number.isInteger(schema.const) ? 'integer' : typeof schema.const];
  if (Array.isArray(schema.enum)) return [...new Set(schema.enum.map((value) => value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value))];
  const branches = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(branches)) return [...new Set(branches.flatMap(schemaTypes))];
  return [];
}

function valueMatchesExpected(value, expected) {
  const types = schemaTypes(expected);
  const actualType = value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
  if (types.length && !types.some((type) => type === actualType || type === 'number' && actualType === 'integer')) return false;
  if (expected.const !== undefined && value !== expected.const) return false;
  if (Array.isArray(expected.enum) && !expected.enum.includes(value)) return false;
  if (typeof value === 'string') {
    if (expected.pattern && !new RegExp(expected.pattern, 'u').test(value)) return false;
    if (expected.minLength !== undefined && value.length < expected.minLength) return false;
    if (expected.maxLength !== undefined && value.length > expected.maxLength) return false;
  }
  if (typeof value === 'number') {
    if (expected.minimum !== undefined && value < expected.minimum) return false;
    if (expected.maximum !== undefined && value > expected.maximum) return false;
  }
  return true;
}

function actualBoundCompatible(actual, key, expectedValue, minimum) {
  if (actual[key] !== undefined) return minimum ? actual[key] >= expectedValue : actual[key] <= expectedValue;
  const values = Object.hasOwn(actual, 'const') ? [actual.const] : actual.enum;
  if (!Array.isArray(values)) return false;
  return values.every((value) => {
    const comparable = key === 'minLength' || key === 'maxLength' ? typeof value === 'string' ? value.length : undefined
      : key === 'minItems' || key === 'maxItems' ? Array.isArray(value) ? value.length : undefined
        : typeof value === 'number' ? value : undefined;
    return comparable !== undefined && (minimum ? comparable >= expectedValue : comparable <= expectedValue);
  });
}

function schemaCompatible(actualValue, expectedValue, actualRoot, expectedRoot, depth = 0) {
  if (depth > 24) return false;
  const actual = resolveLocalRef(actualValue, actualRoot);
  const expected = resolveLocalRef(expectedValue, expectedRoot);
  const actualBranches = actual.anyOf ?? actual.oneOf;
  if (Array.isArray(actualBranches)) {
    const expectedBranches = expected.anyOf ?? expected.oneOf;
    const acceptedBranches = Array.isArray(expectedBranches) ? expectedBranches : [expected];
    return actualBranches.every((branch) => acceptedBranches.some((candidate) => schemaCompatible(branch, candidate, actualRoot, expectedRoot, depth + 1)));
  }
  if (Array.isArray(expected.anyOf ?? expected.oneOf)) {
    const branches = expected.anyOf ?? expected.oneOf;
    return branches.some((branch) => schemaCompatible(actual, branch, actualRoot, expectedRoot, depth + 1));
  }

  const actualTypes = schemaTypes(actual);
  const expectedTypes = schemaTypes(expected);
  if (expectedTypes.length && (!actualTypes.length || actualTypes.some((type) => !expectedTypes.some((candidate) => candidate === type || candidate === 'number' && type === 'integer')))) return false;
  if (expected.const !== undefined && actual.const !== expected.const) return false;
  if (Array.isArray(expected.enum)) {
    const actualValues = Object.hasOwn(actual, 'const') ? [actual.const] : actual.enum;
    if (!Array.isArray(actualValues) || actualValues.some((value) => !expected.enum.includes(value))) return false;
  }
  if (expected.pattern && actual.pattern !== expected.pattern) {
    const values = Object.hasOwn(actual, 'const') ? [actual.const] : actual.enum;
    if (!Array.isArray(values) || values.some((value) => !valueMatchesExpected(value, expected))) return false;
  }
  for (const key of ['minLength', 'minimum', 'minItems']) {
    if (expected[key] !== undefined && !actualBoundCompatible(actual, key, expected[key], true)) return false;
  }
  for (const key of ['maxLength', 'maximum', 'maxItems']) {
    if (expected[key] !== undefined && !actualBoundCompatible(actual, key, expected[key], false)) return false;
  }
  if (Array.isArray(expected.required)) {
    const actualRequired = new Set(actual.required ?? []);
    if (expected.required.some((key) => !actualRequired.has(key))) return false;
  }
  if (expected.additionalProperties === false && actual.additionalProperties !== false) return false;
  if (expected.properties) {
    for (const [key, expectedProperty] of Object.entries(expected.properties)) {
      if (!actual.properties || !(key in actual.properties) || !schemaCompatible(actual.properties[key], expectedProperty, actualRoot, expectedRoot, depth + 1)) return false;
    }
  }
  return true;
}

export function validateCommonFields(entry, schema, version, commonSchema) {
  const properties = schema?.properties;
  const required = new Set(schema?.required ?? []);
  const missing = coreFields.filter((field) => !properties || !(field in properties));
  if (missing.length) {
    throw new Error(`SCHEMA_CORE_FIELDS_MISSING: ${entry.code}@${version} não declara ${missing.join(', ')}.`);
  }
  const missingRequired = coreFields.filter((field) => !required.has(field));
  if (missingRequired.length) {
    throw new Error(`SCHEMA_CORE_FIELDS_NOT_REQUIRED: ${entry.code}@${version} não exige ${missingRequired.join(', ')}.`);
  }
  for (const field of [...coreFields, ...optionalCoreFields]) {
    const expected = commonSchema?.properties?.[field];
    const actual = properties[field];
    if (expected && actual && !schemaCompatible(actual, expected, schema, commonSchema)) {
      throw new Error(`SCHEMA_CORE_FIELD_INCOMPATIBLE: ${entry.code}@${version}.${field} não é compatível com o schema comum.`);
    }
  }
}

export function validateCommonSchema(schema) {
  const properties = schema?.properties;
  const required = new Set(schema?.required ?? []);
  const missing = coreFields.filter((field) => !properties || !(field in properties));
  const missingRequired = coreFields.filter((field) => !required.has(field));
  if (missing.length || missingRequired.length) {
    throw new Error(`SCHEMA_COMMON_INVALID: campos ausentes=${missing.join(',')}; obrigatórios ausentes=${missingRequired.join(',')}.`);
  }
  if (schema.additionalProperties === false || schema.unevaluatedProperties === false) {
    throw new Error('SCHEMA_COMMON_CLOSED: o schema comum não deve fechar propriedades específicas do módulo.');
  }
}

async function generate({ check = checkOnly } = {}) {
  const systems = await discoverSystems();
  const commonSchema = JSON.parse(await readFile(commonSchemaPath, 'utf8'));
  validateCommonSchema(commonSchema);
  let stale = false;
  for (const system of systems) {
    for (const { version, path: schemaRelativePath } of system.schemas) {
      const schemaPath = resolve(system.systemRoot, schemaRelativePath);
      const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
      validateCommonFields(system, schema, version, commonSchema);
      const outputPath = outputPathFor(system.systemRoot, version);
      const generated = await compileFromFile(schemaPath, {
        cwd: dirname(schemaPath),
        bannerComment: '/* Gerado automaticamente dos schemas JSON. Não editar manualmente. */',
        ignoreMinAndMaxItems: true,
        style: { singleQuote: true, semi: true },
      });

      if (check) {
        let current = '';
        try { current = await readFile(outputPath, 'utf8'); } catch { /* generated file is missing */ }
        if (current.replace(/\r\n/g, '\n') !== generated) {
          console.error(`Tipos desatualizados: ${relativeDisplay(outputPath)}`);
          stale = true;
        }
      } else {
        await mkdir(dirname(outputPath), { recursive: true });
        await writeFile(outputPath, generated, 'utf8');
        console.log(`Tipos gerados: ${relativeDisplay(outputPath)}`);
      }
    }
  }
  if (!systems.length) throw new Error('Nenhum manifest de sistema foi encontrado.');
  if (stale) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await generate();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
