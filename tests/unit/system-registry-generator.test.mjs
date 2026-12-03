import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { discoverSystems, generateRegistry } from '../../scripts/generate-system-registry.mjs';

const temporaryRoots = [];

async function fixtureRoot() {
  const root = await mkdtemp(join(tmpdir(), 'bmd-system-registry-'));
  temporaryRoots.push(root);
  return root;
}

async function addModule(root, code, schemaKey = `${code}.monster`) {
  const systemsRoot = join(root, 'systems');
  const systemRoot = join(systemsRoot, code);
  await mkdir(join(systemRoot, 'web'), { recursive: true });
  await mkdir(join(systemRoot, 'native'), { recursive: true });
  await mkdir(join(systemRoot, 'fixtures'), { recursive: true });
  await mkdir(join(root, 'schemas', code), { recursive: true });
  await writeFile(join(systemRoot, 'web', 'index.ts'), 'export const systemModule = {};');
  await writeFile(join(systemRoot, 'native', 'mod.rs'), 'pub struct Module;');
  await writeFile(join(systemRoot, 'fixtures', 'valid.json'), '{"name":"fixture"}');
  await writeFile(join(root, 'schemas', code, 'v1.json'), JSON.stringify({ type: 'object', required: ['name'], properties: { name: { type: 'string' } } }));
  await writeFile(join(systemRoot, 'system.json'), JSON.stringify({
    manifestVersion: 1,
    code,
    displayName: code,
    moduleVersion: '1.0.0',
    monster: { schemaKey, currentSchemaVersion: 1, supportedSchemaVersions: [1], contracts: { 1: `../../schemas/${code}/v1.json` } },
    portable: { readFormatVersions: [1], writeFormatVersion: 1 },
    fixtures: { validMonster: 'fixtures/valid.json' },
  }));
  return { systemsRoot, systemRoot };
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('descoberta dos manifests de sistema', () => {
  it('ordena módulos, valida schemas e fixtures explícitos e gera saída determinística', async () => {
    const root = await fixtureRoot();
    const { systemsRoot } = await addModule(root, 'zeta-system');
    await addModule(root, 'alpha-system');
    const outputPath = join(root, 'generated', 'registry.ts');
    await mkdir(join(root, 'generated'));
    const first = await generateRegistry({ systemsRoot, outputPath });
    const generated = await readFile(outputPath, 'utf8');
    const second = await generateRegistry({ systemsRoot, outputPath });
    expect(first.entries.map(({ code }) => code)).toEqual(['alpha-system', 'zeta-system']);
    expect(second.changed).toBe(true);
    expect(await readFile(outputPath, 'utf8')).toBe(generated);
    expect(generated).toContain('import("../systems/alpha-system/web/index")');
    expect(generated).toContain('writeFormatVersion: 1');
  });

  it('falha com schemaKey/schemaVersion duplicado e com fixture declarada ausente', async () => {
    const root = await fixtureRoot();
    const { systemsRoot, systemRoot } = await addModule(root, 'alpha-system', 'duplicate.monster');
    await addModule(root, 'beta-system', 'duplicate.monster');
    await expect(discoverSystems(systemsRoot)).rejects.toThrow('schemaKey/schemaVersion duplicado');
    const manifestPath = join(systemRoot, 'system.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.fixtures.validMonster = 'fixtures/missing.json';
    await writeFile(manifestPath, JSON.stringify(manifest));
    await expect(discoverSystems(systemsRoot)).rejects.toThrow('fixtures.validMonster not found');
  });

  it('rejeita fixture JSON sintaticamente valida que nao cumpre o schema', async () => {
    const root = await fixtureRoot();
    const { systemsRoot, systemRoot } = await addModule(root, 'alpha-system');
    await writeFile(join(systemRoot, 'fixtures', 'valid.json'), '{"other":true}');
    await expect(discoverSystems(systemsRoot)).rejects.toThrow('fixture inválida para schema');
  });

  it('rejeita arquivo declarado cujo symlink escapa da raiz dos sistemas', async () => {
    const root = await fixtureRoot();
    const { systemsRoot, systemRoot } = await addModule(root, 'alpha-system');
    const outside = join(tmpdir(), `bmd-outside-${Date.now()}.json`);
    try {
      await writeFile(outside, '{"name":"outside"}');
      await rm(join(systemRoot, 'fixtures', 'valid.json'));
      await symlink(outside, join(systemRoot, 'fixtures', 'valid.json'));
    } catch (error) {
      await rm(outside, { force: true });
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return;
      throw error;
    }
    await expect(discoverSystems(systemsRoot)).rejects.toThrow('escapes the repository root');
    await rm(outside, { force: true });
  });

  it('check detecta arquivo gerado ausente ou desatualizado', async () => {
    const root = await fixtureRoot();
    const { systemsRoot } = await addModule(root, 'alpha-system');
    const outputPath = join(root, 'generated', 'registry.ts');
    await expect(generateRegistry({ systemsRoot, outputPath, checkOnly: true })).rejects.toThrow('SYSTEM_REGISTRY_STALE');
    await mkdir(join(root, 'generated'));
    await writeFile(outputPath, 'stale');
    await expect(generateRegistry({ systemsRoot, outputPath, checkOnly: true })).rejects.toThrow('SYSTEM_REGISTRY_STALE');
    await generateRegistry({ systemsRoot, outputPath });
    await expect(generateRegistry({ systemsRoot, outputPath, checkOnly: true })).resolves.toMatchObject({ changed: false });
  });
});
