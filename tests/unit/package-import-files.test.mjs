import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLibrary, listLibraries } from '../../src/infrastructure/libraries.ts';
import { getMonster, listMonsters } from '../../src/infrastructure/monsters.ts';
import { cancelPortableImport, executePortableImport, executePortableImportBatch, inspectPortableFile } from '../../src/portable/package-import.ts';
import { buildLibraryPackage, buildMonsterPackage } from '../../src/portable/package-export.ts';

const examples = path.resolve('docs/examples/import-export');
function exampleFile(name) {
  const bytes = readFileSync(path.join(examples, name));
  return new File([new Uint8Array(bytes)], name, { type: 'application/zip' });
}

function semanticValue(value) {
  if (Array.isArray(value)) return value.map(semanticValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !['id', 'libraryId', 'createdAt', 'updatedAt', 'contentHash', 'rowVersion'].includes(key))
      .map(([key, item]) => [key, semanticValue(item)]));
  }
  return value;
}

describe('importação dos pacotes de exemplo', () => {
  it('permite os Web Workers blob usados pela compactação assíncrona na release', () => {
    const config = JSON.parse(readFileSync(path.resolve('src-tauri/tauri.conf.json'), 'utf8'));
    expect(config.app.security.csp).toContain("worker-src 'self' blob:");
  });

  it('inspeciona os quatro ZIPs de referência', async () => {
    const files = [
      'add2e-library-reference.zip',
      'add2e-monster-reference.zip',
      'shadowlords3e-library-reference.zip',
      'shadowlords3e-monster-reference.zip',
    ];
    const inspections = await Promise.all(files.map((name) => inspectPortableFile(exampleFile(name))));
    expect(inspections.map(({ inspection }) => [inspection.packageKind, inspection.systemCode, inspection.monsterCount])).toEqual([
      ['library', 'add2e', 1], ['monster', 'add2e', 1], ['library', 'shadowlords3e', 1], ['monster', 'shadowlords3e', 1],
    ]);
  });

  it.each([
    ['add2e', 'add2e-library-reference.zip', 'add2e-monster-reference.zip'],
    ['shadowlords3e', 'shadowlords3e-library-reference.zip', 'shadowlords3e-monster-reference.zip'],
  ])('importa os ZIPs oficiais e faz round-trip biblioteca/monstro sem perda semântica: %s', async (systemCode, libraryFile, monsterFile) => {
    const importedLibraryPlan = await inspectPortableFile(exampleFile(libraryFile));
    expect(importedLibraryPlan.inspection.systemCode).toBe(systemCode);
    const importedLibraryReport = await executePortableImport({ planId: importedLibraryPlan.planId, createLibrary: true }, 'library');
    const sourceLibrary = (await listLibraries()).find((item) => item.id === importedLibraryReport.createdLibraryId);
    expect(sourceLibrary).toBeTruthy();
    const sourceLibraryMonsters = await listMonsters(sourceLibrary.id, 'all');
    expect(sourceLibraryMonsters).toHaveLength(1);

    const exportedLibraryBytes = await buildLibraryPackage(sourceLibrary);
    const roundTripLibraryPlan = await inspectPortableFile(new File([new Uint8Array(exportedLibraryBytes)], 'round-trip.library.zip', { type: 'application/zip' }));
    expect(roundTripLibraryPlan.inspection.packageKind).toBe('library');
    expect(roundTripLibraryPlan.inspection.systemCode).toBe(systemCode);
    const roundTripLibraryReport = await executePortableImport({ planId: roundTripLibraryPlan.planId, createLibrary: true }, 'library');
    const roundTripMonsters = await listMonsters(roundTripLibraryReport.createdLibraryId, 'all');
    expect(roundTripMonsters).toHaveLength(sourceLibraryMonsters.length);
    const sourceLibraryRecord = await getMonster(sourceLibraryMonsters[0].id);
    const roundTripLibraryRecord = await getMonster(roundTripMonsters[0].id);
    expect(semanticValue(roundTripLibraryRecord.document)).toEqual(semanticValue(sourceLibraryRecord.document));
    expect(roundTripLibraryRecord.imageDataUrl).toBe(sourceLibraryRecord.imageDataUrl);

    const targetLibrary = await createLibrary({ name: `Destino ${systemCode} ${crypto.randomUUID()}`, systemCode });
    const importedMonsterPlan = await inspectPortableFile(exampleFile(monsterFile), targetLibrary.id);
    expect(importedMonsterPlan.inspection.systemCode).toBe(systemCode);
    const importedMonsterReport = await executePortableImport({ planId: importedMonsterPlan.planId, targetLibraryId: targetLibrary.id }, 'monster');
    const sourceMonster = await getMonster(importedMonsterReport.importedMonsterIds[0]);

    const exportedMonsterBytes = await buildMonsterPackage(sourceMonster.document.id);
    const roundTripMonsterPlan = await inspectPortableFile(new File([new Uint8Array(exportedMonsterBytes)], 'round-trip.monster.zip', { type: 'application/zip' }));
    expect(roundTripMonsterPlan.inspection.packageKind).toBe('monster');
    expect(roundTripMonsterPlan.inspection.systemCode).toBe(systemCode);
    const secondTarget = await createLibrary({ name: `Segundo destino ${systemCode} ${crypto.randomUUID()}`, systemCode });
    const roundTripMonsterReport = await executePortableImport({ planId: roundTripMonsterPlan.planId, targetLibraryId: secondTarget.id }, 'monster');
    const roundTripMonster = await getMonster(roundTripMonsterReport.importedMonsterIds[0]);
    expect(semanticValue(roundTripMonster.document)).toEqual(semanticValue(sourceMonster.document));
    expect(roundTripMonster.imageDataUrl).toBe(sourceMonster.imageDataUrl);
  });

  it('importa um pacote de biblioteca e mantém disponíveis os monstros', async () => {
    const peer = await createLibrary({ name: `Outra biblioteca AD&D ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const otherSystem = await createLibrary({ name: `Biblioteca Shadowlords ${crypto.randomUUID()}`, systemCode: 'shadowlords3e' });
    const { planId, inspection } = await inspectPortableFile(exampleFile('add2e-library-reference.zip'));
    expect(inspection.errors).toEqual([]);
    const report = await executePortableImport({ planId, createLibrary: true }, 'library');
    const library = (await listLibraries()).find((item) => item.id === report.createdLibraryId);
    expect(library?.name).toMatch(/^Biblioteca AD&D de Referência(?: - Importado(?: \(\d+\))?)?$/);
    expect(library?.activeMonsterCount).toBe(1);
    expect(library?.totalMonsterCount).toBe(1);
    expect((await listMonsters(library.id, 'active')).map((monster) => monster.name)).toEqual(['Bugbear']);
    expect(await listMonsters(peer.id, 'all')).toEqual([]);
    expect(await listMonsters(otherSystem.id, 'all')).toEqual([]);
  });

  it('importa um monstro individual no destino escolhido', async () => {
    const library = await createLibrary({ name: `Destino de importação ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const peer = await createLibrary({ name: `Outro destino AD&D ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const otherSystem = await createLibrary({ name: `Destino Shadowlords ${crypto.randomUUID()}`, systemCode: 'shadowlords3e' });
    const { planId } = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    const report = await executePortableImport({ planId, targetLibraryId: library.id }, 'monster');
    expect(report.importedMonsterCount).toBe(1);
    expect((await listMonsters(library.id, 'active')).map((monster) => monster.name)).toEqual(['Bugbear']);
    expect((await listMonsters(library.id, 'archived')).map((monster) => monster.name)).toEqual([]);
    expect(await listMonsters(peer.id, 'all')).toEqual([]);
    expect(await listMonsters(otherSystem.id, 'all')).toEqual([]);
  });

  it('reverte todos os monstros se um pacote do lote expirar durante a gravação', async () => {
    const library = await createLibrary({ name: `Destino lote ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const first = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    const second = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    cancelPortableImport(second.planId);
    await expect(executePortableImportBatch([
      { planId: first.planId, targetLibraryId: library.id },
      { planId: second.planId, targetLibraryId: library.id },
    ], 'monster')).rejects.toThrow(/expirou/);
    expect(await listMonsters(library.id, 'all')).toEqual([]);
  });

  it('resolve colisões de nomes entre pacotes do mesmo lote', async () => {
    const library = await createLibrary({ name: `Destino nomes lote ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const first = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    const second = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    const report = await executePortableImportBatch([
      { planId: first.planId, targetLibraryId: library.id },
      { planId: second.planId, targetLibraryId: library.id },
    ], 'monster');
    expect(report.importedMonsterCount).toBe(2);
    expect((await listMonsters(library.id, 'all')).map((monster) => monster.name).sort()).toEqual(['Bugbear', 'Bugbear - Importado'].sort());
  });

  it('reverte bibliotecas já criadas se um pacote do lote falhar', async () => {
    const before = new Set((await listLibraries()).map((item) => item.id));
    const first = await inspectPortableFile(exampleFile('add2e-library-reference.zip'));
    const second = await inspectPortableFile(exampleFile('add2e-library-reference.zip'));
    cancelPortableImport(second.planId);
    await expect(executePortableImportBatch([
      { planId: first.planId, createLibrary: true },
      { planId: second.planId, createLibrary: true },
    ], 'library')).rejects.toThrow(/expirou/);
    expect((await listLibraries()).filter((item) => !before.has(item.id))).toEqual([]);
  });

  it('gera ZIPs de exportação válidos para biblioteca e monstro', async () => {
    const library = await createLibrary({ name: `Origem exportação ${crypto.randomUUID()}`, systemCode: 'add2e' });
    const monsterImport = await inspectPortableFile(exampleFile('add2e-monster-reference.zip'), library.id);
    await executePortableImport({ planId: monsterImport.planId, targetLibraryId: library.id }, 'monster');
    const monster = (await listMonsters(library.id, 'active'))[0];
    const exportedMonster = await inspectPortableFile(new File([new Uint8Array(await buildMonsterPackage(monster.id))], 'monster.zip', { type: 'application/zip' }));
    const exportedLibrary = await inspectPortableFile(new File([new Uint8Array(await buildLibraryPackage(library))], 'library.zip', { type: 'application/zip' }));
    expect([exportedMonster.inspection.packageKind, exportedMonster.inspection.monsterCount]).toEqual(['monster', 1]);
    expect([exportedLibrary.inspection.packageKind, exportedLibrary.inspection.monsterCount]).toEqual(['library', 1]);
  });
});

describe('integridade das fixtures v1 publicadas', () => {
  it('confere todos os ZIPs contra SHA256SUMS.txt', () => {
    const names = [
      'add2e-library-reference.zip', 'add2e-monster-reference.zip',
      'shadowlords3e-library-reference.zip', 'shadowlords3e-monster-reference.zip',
    ];
    const expected = new Map(readFileSync(path.join(examples, 'SHA256SUMS.txt'), 'utf8')
      .split(/\r?\n/).filter(Boolean).map((line) => {
        const match = line.match(/^([a-f0-9]{64})\s+(.+)$/);
        expect(match, `linha de hash inválida: ${line}`).not.toBeNull();
        return [match[2], match[1]];
      }));
    expect([...expected.keys()].sort()).toEqual([...names].sort());
    for (const name of names) {
      const actual = createHash('sha256').update(readFileSync(path.join(examples, name))).digest('hex');
      expect(actual, name).toBe(expected.get(name));
    }
  });
});
