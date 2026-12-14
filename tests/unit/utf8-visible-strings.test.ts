import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fixture from '../../systems/shadowlords3e/fixtures/valid-monster.json';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import { mapShadowlordsMonster } from '../../systems/shadowlords3e/web/portable-v1/export-mapper';
import { systemModule } from '../../systems/shadowlords3e/web/index';

const textFiles = [
  'README.md',
  'scripts/generate-validators.mjs',
  'scripts/generate-system-registry.mjs',
  'src/portable/package-export.ts',
  'src/portable/package-security.ts',
  'src/infrastructure/monsters.ts',
  'systems/shadowlords3e/web/index.ts',
  'src-tauri/src/monsters.rs',
] as const;

describe('textos UTF-8 visíveis e mensagens de validação', () => {
  it('não contém sequências comuns de mojibake ou caracteres substitutos nos arquivos inventariados', () => {
    const mojibake = /(?:\u00C3[\u00A0-\u00BF]|\u00C2[\u0080-\u00BF]|\u00E2\u20AC|\uFFFD|[\p{L}]\?{2,}[\p{L}]|can\?nico|Raz\?o|serializa\?\?o)/u;
    for (const file of textFiles) {
      const contents = readFileSync(file, 'utf8');
      expect(contents, file).not.toMatch(mojibake);
    }
  });

  it('normaliza textos ausentes ao importar uma ficha Shadowlords v1', () => {
    const source = structuredClone(fixture) as ShadowlordsMonster;
    const envelope = mapShadowlordsMonster(source) as any;
    const profile = envelope.monster.profiles[0];
    delete profile.specialDefensesSummary;
    delete profile.magicProtectionSummary;
    profile.statistics.activeDefense.enabled = true;
    delete profile.statistics.activeDefense.restrictions;

    const imported = systemModule.portable!.importMonster(envelope, {
      monsterId: 'monster-imported',
      libraryId: 'library-imported',
      now: '2026-12-08T12:00:00.000Z',
      nextId: () => 'generated-id',
    }) as ShadowlordsMonster;

    expect(imported.profiles[0].specialDefensesSummary).toBe('Não informado');
    expect(imported.profiles[0].magicProtectionSummary).toBe('Não informado');
    expect(imported.profiles[0].statistics.activeDefense.restrictions).toBe('Não especificado');
  });
});
