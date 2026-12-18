import { describe, expect, it } from 'vitest';
import { add2eTreasureCatalog } from '../../systems/add2e/web/treasure/catalog';
import { shadowlordsTreasureCatalog } from '../../systems/shadowlords3e/web/treasure/catalog';
import { parseAlphabeticTreasureReferences } from '../../src/shared/treasure/parse-alphabetic-references';

describe('referências de tesouro', () => {
  it('reconhece letras separadas por vírgula ou hífen e multiplicadores', () => {
    expect(parseAlphabeticTreasureReferences('H-I; V x 4')).toEqual([
      { kind: 'reference', value: 'H', code: 'H', multiplier: null },
      { kind: 'text', value: '-' },
      { kind: 'reference', value: 'I', code: 'I', multiplier: null },
      { kind: 'text', value: '; ' },
      { kind: 'reference', value: 'V x 4', code: 'V', multiplier: 4 },
    ]);
  });

  it('preserva palavras e valores legados sem convertê-los em letras', () => {
    expect(parseAlphabeticTreasureReferences('Individual: pequeno')).toEqual([{ kind: 'text', value: 'Individual: pequeno' }]);
  });

  it('mantém catálogos separados e as correções editoriais confirmadas', () => {
    expect(add2eTreasureCatalog.entries.G.components.gold?.presence).toEqual({ kind: 'percent', value: 50 });
    expect(add2eTreasureCatalog.entries.Z.components.silver?.amount).toBe('100');
    expect(add2eTreasureCatalog.entries.B.components.magic?.amount).toBe('Arma ou Armadura');
    expect(add2eTreasureCatalog.entries.A.components.gold?.presence.kind).toBe('percent');
    expect(shadowlordsTreasureCatalog.entries.A.components.gold?.presence).toEqual({ kind: 'roll-under', dice: '3d6', target: 9 });
  });
});
