import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';
import { calculateFabulaUltima } from '../web/calculations';

const base = fixture as FabulaUltimaMonsterDomainV1;
const attrs = { might: 8, will: 8, dexterity: 8, insight: 8 } as const;
const input = (overrides: Record<string, unknown> = {}) => ({ ...base, level: 5, rank: { kind: 'soldier' }, villain: { kind: 'none' }, attributes: attrs, equipment: [], affinities: Object.fromEntries(Object.keys(base.affinities).map((key) => [key, 'neutral'])), ...overrides }) as unknown as Parameters<typeof calculateFabulaUltima>[0];

describe('FU-2 deterministic calculations', () => {
  it.each([
    [5, 0, 0], [19, 0, 1], [20, 5, 2], [39, 5, 3], [40, 10, 4], [59, 10, 5], [60, 15, 6],
  ])('applies level boundary %i', (level, damageBonus, levelPowers) => {
    const result = calculateFabulaUltima(input({ level }));
    expect(result.stats.damageBonus).toBe(damageBonus);
    expect(result.stats.precision).toBe(Math.floor(level / 10));
    expect(result.stats.magic).toBe(Math.floor(level / 10));
    expect(result.powerBudget.level).toBe(levelPowers);
  });

  it.each([
    [{ might: 8, will: 8, dexterity: 8, insight: 8 }],
    [{ might: 10, will: 8, dexterity: 8, insight: 6 }],
    [{ might: 10, will: 10, dexterity: 6, insight: 6 }],
    [{ might: 12, will: 8, dexterity: 6, insight: 6 }],
  ])('accepts a level-5 creation preset: %o', (attributes) => {
    expect(calculateFabulaUltima(input({ attributes })).notices.some((notice) => notice.code === 'FU_ATTRIBUTE_PROGRESSION_UNPROVEN')).toBe(false);
  });

  it('accepts demonstrated milestones and warns without overwriting an unproven custom spread', () => {
    const demonstrated = { might: 10, will: 10, dexterity: 8, insight: 8 };
    expect(calculateFabulaUltima(input({ level: 40, attributes: demonstrated })).notices).toEqual([]);
    const custom = { might: 6, will: 6, dexterity: 6, insight: 6 };
    const result = calculateFabulaUltima(input({ level: 20, attributes: custom, progressionJustification: 'Variação de suplemento' }));
    expect(result.baseAttributes).toEqual(custom);
    expect(result.notices.find((notice) => notice.code === 'FU_ATTRIBUTE_PROGRESSION_UNPROVEN')?.justification).toBe('Variação de suplemento');
    const missingJustification = calculateFabulaUltima(input({ level: 20, attributes: custom }));
    expect(missingJustification.notices.find((notice) => notice.code === 'FU_ATTRIBUTE_PROGRESSION_JUSTIFICATION_REQUIRED')?.message).toContain('justificativa');
  });

  it('uses the documented soldier formulas, rank rules and independent villain Ultima', () => {
    const stats = calculateFabulaUltima(input({ level: 20, attributes: { might: 10, will: 8, dexterity: 8, insight: 6 }, rank: { kind: 'elite' }, villain: { kind: 'minor' }, equipment: [{ kind: 'armor', itemCode: 'armor.brigandine.v1', name: 'Brigantina', notes: null }] }));
    expect(stats.soldierBase).toEqual({ hp: 90, mp: 60, initiative: 7 });
    expect(stats.stats).toMatchObject({ hp: 180, crisis: 90, mp: 60, initiative: 7, defense: 10, magicDefense: 6, precision: 2, magic: 2, damageBonus: 5, turnsPerRound: 2 });
    expect(stats.powerBudget).toMatchObject({ rank: 1 });
    expect(stats.villain.maximumUltima).toBe(5);
    expect(calculateFabulaUltima(input({ rank: { kind: 'elite' } })).villain.maximumUltima).toBe(0);
    expect(calculateFabulaUltima(input({ rank: { kind: 'champion', soldiersEquivalent: 4 }, villain: { kind: 'supreme' } })).stats).toMatchObject({ hp: 4 * 50, mp: 2 * 45, initiative: 12, turnsPerRound: 4 });
    expect(calculateFabulaUltima(input({ rank: { kind: 'champion', soldiersEquivalent: 4 } })).powerBudget.rank).toBe(4);
    expect(calculateFabulaUltima(input({ rank: { kind: 'soldier' } })).stats.turnsPerRound).toBe(1);
    for (const soldiersEquivalent of [0, -2, 1.5]) {
      const invalid = input({ rank: { kind: 'champion', soldiersEquivalent } });
      const before = JSON.stringify(invalid);
      const result = calculateFabulaUltima(invalid);
      expect(result.notices.some((notice) => notice.code === 'FU_CHAMPION_COUNT_INVALID')).toBe(true);
      expect(result.stats).toMatchObject({ hp: null, crisis: null, initiative: null, turnsPerRound: null });
      expect(result.powerBudget).toMatchObject({ rank: null, total: null });
      expect(result.stats.mp).toBe(90); // Champion PM is doubled independently of N.
      expect(JSON.stringify(invalid)).toBe(before);
    }
  });

  it('applies purchased HP and MP increments before rank multipliers and rounds crisis down', () => {
    expect(calculateFabulaUltima(input({ hpPowerIncrements: 1, mpPowerIncrements: 2 })).stats).toMatchObject({ hp: 60, crisis: 30, mp: 65 });
    expect(calculateFabulaUltima(input({ rank: { kind: 'elite' }, hpPowerIncrements: 1, mpPowerIncrements: 1 })).stats).toMatchObject({ hp: 120, crisis: 60, mp: 55 });
    expect(calculateFabulaUltima(input({ adjustments: { hp: { value: 1, path: '/adjustments/hp', origin: 'ajuste' } } })).stats.crisis).toBe(25);
  });

  it('treats the power budget as a maximum rather than requiring every available point', () => {
    expect(calculateFabulaUltima(input({ authoredPowerCount: 1 })).notices.some((notice) => notice.code === 'FU_POWER_BUDGET_MISMATCH')).toBe(false);
    expect(calculateFabulaUltima(input({ authoredPowerCount: 99 })).notices.some((notice) => notice.code === 'FU_POWER_BUDGET_MISMATCH')).toBe(true);
  });

  it('keeps all villain maximums independent of rank', () => {
    for (const [kind, expected] of [['none', 0], ['minor', 5], ['major', 10], ['supreme', 15]] as const) {
      expect(calculateFabulaUltima(input({ rank: { kind: 'elite' }, villain: { kind } })).villain.maximumUltima).toBe(expected);
    }
    const session = calculateFabulaUltima(input({ villain: { kind: 'minor' }, currentUltima: 3 }));
    expect(session.villain).toEqual({ maximumUltima: 5, currentUltima: 3 });
    expect(calculateFabulaUltima(input({ currentUltima: 3 })).villain.currentUltima).toBe(3);
    expect(calculateFabulaUltima(input({ currentUltima: 3 })).notices.some((notice) => notice.code === 'FU_CURRENT_ULTIMA_OUT_OF_RANGE')).toBe(true);
  });

  it('provides species defaults, distinct condition immunity and validates choices', () => {
    const construct = calculateFabulaUltima(input({ species: 'construct' }));
    expect(construct.species.affinities).toEqual({ poison: 'immune', earth: 'resistant' });
    expect(construct.species.conditionImmunities).toEqual(['poisoned']);
    expect(construct.species.initialPowerCount).toBe(2);
    const demon = calculateFabulaUltima(input({ species: 'demon', speciesChoices: { demonResistances: ['air', 'fire'] } }));
    expect(demon.species.affinities).toEqual({ air: 'resistant', fire: 'resistant' });
    expect(calculateFabulaUltima(input({ species: 'demon' })).notices.some((notice) => notice.code === 'FU_SPECIES_CHOICE_REQUIRED')).toBe(true);
    expect(calculateFabulaUltima(input({ species: 'elemental', speciesChoices: { elementalSecondImmunity: ['physical'] } })).species.affinities).toMatchObject({ poison: 'immune', physical: 'immune' });
    const undead = calculateFabulaUltima(input({ species: 'undead' }));
    expect(undead.species.affinities).toEqual({ dark: 'immune', poison: 'immune', light: 'vulnerable' });
    expect(undead.species.conditionImmunities).toEqual(['poisoned']);
    const plant = calculateFabulaUltima(input({ species: 'plant', speciesChoices: { plantVulnerability: ['bolt'] } }));
    expect(plant.species.conditionImmunities).toEqual(['shaken', 'dazed', 'enraged']);
    expect(plant.species.affinities).toEqual({ bolt: 'vulnerable' });
    const invalidPlantChoice = calculateFabulaUltima(input({ species: 'plant', speciesChoices: { plantVulnerability: ['poison'] } }));
    expect(invalidPlantChoice.species.affinities).toEqual({});
    expect(invalidPlantChoice.powerBudget.vulnerability).toBe(0);
    expect(invalidPlantChoice.notices.some((notice) => notice.code === 'FU_SPECIES_CHOICE_REQUIRED')).toBe(true);
    expect(calculateFabulaUltima(input({ species: 'demon', speciesChoices: { demonResistances: ['air', 'fire', 'earth'] } })).species.affinities).toEqual({});
    expect(calculateFabulaUltima(input({ species: 'elemental', speciesChoices: { elementalSecondImmunity: ['air', 'fire'] } })).species.affinities).toEqual({ poison: 'immune' });
    expect(calculateFabulaUltima(input({ species: 'beast' })).species.equipmentRule).toBe('cannot-acquire-equipment-use');
    expect(calculateFabulaUltima(input({ species: 'humanoid' })).species.equipmentRule).toBe('equipment-use-free');
    expect(calculateFabulaUltima(input({ species: 'monster' })).species.conditionImmunities).toEqual([]);
  });

  it('counts vulnerabilities separately and leaves an explicit affinity visible with a warning', () => {
    const neutral = Object.fromEntries(Object.keys(base.affinities).map((key) => [key, 'neutral']));
    const result = calculateFabulaUltima(input({ species: 'construct', affinities: { ...neutral, physical: 'vulnerable', earth: 'immune' } }));
    expect(result.powerBudget.vulnerability).toBe(2);
    expect(result.species.affinities.earth).toBe('resistant');
    expect(result.species.effectiveAffinities.earth).toBe('immune');
    expect(result.notices.some((notice) => notice.code === 'FU_SPECIES_AFFINITY_OVERRIDE' && notice.path === '/affinities/earth')).toBe(true);
    expect(calculateFabulaUltima(input({ affinities: { ...neutral, fire: 'vulnerable' } })).powerBudget.vulnerability).toBe(1);
  });

  it('uses current dice for conditions, fixed Brigantina DEF, and applies manual adjustments once', () => {
    const source = input({ level: 20, rank: { kind: 'elite' }, attributes: { might: 10, will: 8, dexterity: 8, insight: 6 }, currentAttributes: { dexterity: 10 }, conditionDiceSteps: { insight: 1 }, equipment: [{ kind: 'armor', itemCode: 'armor.brigandine.v1', name: 'Brigantina', notes: null }], adjustments: { initiative: { value: 3, path: '/manual/initiative', origin: 'poder caseiro', justification: 'Teste' }, defense: { value: 2, path: '/manual/defense', origin: 'escudo', justification: 'Equipamento separado' } } });
    const before = JSON.stringify(source);
    const result = calculateFabulaUltima(source);
    expect(result.currentAttributes).toMatchObject({ dexterity: 10, insight: 8 });
    expect(result.stats.defense).toBe(12); // Fixed 10 + explicit shield adjustment, not DES + armor.
    expect(result.stats.magicDefense).toBe(8);
    expect(result.stats.initiative).toBe(10); // (8+6)/2 - 2 armor + 2 elite + 3 manual.
    expect(JSON.stringify(source)).toBe(before);
  });

  it('rejects fractional and out-of-scale condition dice steps while preserving current dice', () => {
    const fractional = calculateFabulaUltima(input({ equipment: [], conditionDiceSteps: { dexterity: 0.5 } }));
    expect(fractional.currentAttributes.dexterity).toBe(8);
    expect(fractional.stats.defense).toBe(8);
    expect(fractional.notices.some((notice) => notice.code === 'FU_CONDITION_DICE_STEP_INVALID' && notice.path === '/conditionDiceSteps/dexterity')).toBe(true);
    const outOfScale = calculateFabulaUltima(input({ equipment: [], currentAttributes: { dexterity: 10 }, conditionDiceSteps: { dexterity: 2 } }));
    expect(outOfScale.currentAttributes.dexterity).toBe(10);
    expect(outOfScale.stats.defense).toBe(10);
    expect(outOfScale.notices.some((notice) => notice.code === 'FU_CONDITION_DICE_STEP_INVALID')).toBe(true);
  });

  it('preserves custom power counts and warns for unexplained adjustments', () => {
    const result = calculateFabulaUltima(input({ authoredPowerCount: 99, adjustments: { hp: { value: 12, path: '/adjustments/hp', origin: 'power' } } }));
    expect(result.stats.hp).toBe(62);
    expect(result.notices.map(({ code }) => code)).toContain('FU_POWER_BUDGET_MISMATCH');
    expect(result.notices.map(({ code }) => code)).toContain('FU_MANUAL_ADJUSTMENT_JUSTIFICATION_REQUIRED');
    expect(result.contributions.some(({ origin }) => origin.path === '/adjustments/hp' && origin.source === 'manual')).toBe(true);
  });
});
