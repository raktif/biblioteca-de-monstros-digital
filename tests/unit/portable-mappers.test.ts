import { describe, expect, it } from 'vitest';
import add2eFixture from '../../systems/add2e/fixtures/valid-monster.json';
import shadowlordsFixture from '../../systems/shadowlords3e/fixtures/valid-monster.json';
import type { Add2EMonster } from '../../systems/add2e/web/generated/monster-v1';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import { mapAdd2eMonster } from '../../systems/add2e/web/portable-v1/export-mapper';
import { mapShadowlordsMonster } from '../../systems/shadowlords3e/web/portable-v1/export-mapper';
import { validatePortableAdd2e } from '../../systems/add2e/web/portable-v1/validation';
import { validatePortableShadowlords } from '../../systems/shadowlords3e/web/portable-v1/validation';

describe('mappers de exportação portáteis', () => {
  it('mapeia AD&D explicitamente, sem identidade persistida', () => {
    const envelope = mapAdd2eMonster(add2eFixture as Add2EMonster);
    expect(validatePortableAdd2e(envelope)).toEqual({ valid: true, issues: [] });
    expect(JSON.stringify(envelope)).not.toMatch(/libraryId|contentHash|rowVersion|sortOrder|createdAt|updatedAt/);
  });

  it('mapeia Shadowlords e normaliza o alias de terreno', () => {
    const input = structuredClone(shadowlordsFixture) as ShadowlordsMonster;
    input.profiles[0].terrains[0].code = 'deserts';
    const envelope = mapShadowlordsMonster(input);
    expect(envelope.monster.profiles[0].terrains[0].code).toBe('desert');
    expect(validatePortableShadowlords(envelope)).toEqual({ valid: true, issues: [] });
  });
});
