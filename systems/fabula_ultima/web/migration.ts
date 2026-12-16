import { validateMonsterV1, validateMonsterV2 } from './generated/validators';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import type { FabulaUltimaMonsterDomainV2 } from './generated/monster-v2';

/** Lossless v1 -> v2 migration: ambiguous old traits remain legacy and unclassified. */
export function migrateFabulaUltimaDocument(value: unknown, fromVersion: number): FabulaUltimaMonsterDomainV2 {
  if (fromVersion === 2 && validateMonsterV2(value)) return value as FabulaUltimaMonsterDomainV2;
  if (fromVersion !== 1 || !validateMonsterV1(value)) throw new Error('FABULA_ULTIMA_MIGRATION_SOURCE_INVALID');
  const source = value as FabulaUltimaMonsterDomainV1;
  const legacyTraitsSummary = !source.traitSummary && source.description && source.description.length <= 255;
  const migrated = {
    ...source,
    ...(legacyTraitsSummary ? { traitSummary: source.description, description: undefined } : {}),
    schemaVersion: 2 as const,
    traits: [],
    legacyTraits: structuredClone(source.traits),
    powers: [],
    attacks: source.attacks.map((attack) => ({ ...attack, testAttributes: null, modifier: null, target: null, damageFormula: attack.damageFormula ?? null, effect: null, damageExtra: attack.damageExtra ?? false })),
    spells: source.spells.map((spell) => ({ ...spell, testAttribute: null, testAttributes: null, target: null, duration: null, damageType: null, effect: null })),
  };
  if (!validateMonsterV2(migrated)) throw new Error('FABULA_ULTIMA_MIGRATION_RESULT_INVALID');
  return migrated as FabulaUltimaMonsterDomainV2;
}
