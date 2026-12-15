import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import { calculateFabulaUltima, type MonsterBonuses } from './calculations';
import {
  affinityStates, attackRangeLabel, conditionLabel, damageTypes, equipmentKindLabel,
  handCountLabel, ranks, species, spellCostKindLabel, targetDefenseLabel, weaponCategoryLabel,
  villains,
} from './vocabularies';
import equipmentCatalog from '../catalogs/v1/equipment.json';

type Monster = FabulaUltimaMonsterDomainV1 & { bonuses?: MonsterBonuses };
const affinityStateLabel = (value: Monster['affinities'][keyof Monster['affinities']]) => affinityStates.find(([code]) => code === value)?.[1] ?? 'Outro valor';
const speciesLabel = (value: Monster['species']) => species.find(([code]) => code === value)?.[1] ?? 'Outra espécie';
const rankLabel = (value: Monster['rank']['kind']) => ranks.find(([code]) => code === value)?.[1] ?? 'Outra patente';
const villainLabel = (value: Monster['villain']['kind']) => villains.find(([code]) => code === value)?.[1] ?? 'Outro tipo de vilão';
const nonEmpty = (value: string | null | undefined): value is string => Boolean(value?.trim());
const sectionOrNull = <T,>(items: T[]): T[] | null => items.length ? items : null;

export type FabulaUltimaViewModel = ReturnType<typeof buildFabulaUltimaViewModel>;

/** Maps schema v1 into display-ready, explicitly non-inferential game and technical data. */
export function buildFabulaUltimaViewModel(document: Monster, structuredPowers?: readonly { name?: string; budgetCost: number }[]) {
  const calculation = calculateFabulaUltima({
    species: document.species, level: document.level, rank: document.rank, villain: document.villain,
    attributes: document.attributes, affinities: document.affinities, equipment: document.equipment,
    bonuses: document.bonuses, conditionImmunities: document.conditionImmunities,
    authoredPowerCount: structuredPowers?.reduce((sum, power) => sum + power.budgetCost, 0),
    hpPowerIncrements: structuredPowers?.filter((power) => power.name === 'Mais Pontos de Vida').reduce((sum, power) => sum + power.budgetCost, 0),
    mpPowerIncrements: structuredPowers?.filter((power) => power.name === 'Conjurador (+10 PM)').reduce((sum, power) => sum + power.budgetCost, 0),
  });
  const equipment = document.equipment.map((item) => ({
    name: item.name,
    kind: equipmentKindLabel(item.kind),
    category: item.kind === 'weapon' ? weaponCategoryLabel(item.category) : null,
    hands: item.hands,
    handLabel: handCountLabel(item.hands),
    notes: item.notes,
    technical: {
      itemCode: item.itemCode ?? null,
      catalogReference: !item.itemCode ? 'none' as const : equipmentCatalog.items.some((entry) => entry.code === item.itemCode) ? 'known' as const : 'unknown' as const,
      catalogName: equipmentCatalog.items.find((entry) => entry.code === item.itemCode)?.name ?? null,
      nameOverride: Boolean(equipmentCatalog.items.find((entry) => entry.code === item.itemCode) && item.name.trim() !== equipmentCatalog.items.find((entry) => entry.code === item.itemCode)?.name),
      categoryMismatch: item.kind !== 'weapon' && (item.category != null || item.hands != null)
        || Boolean(item.itemCode && equipmentCatalog.items.some((entry) => entry.code === item.itemCode && entry.kind !== item.kind)),
    },
  }));
  const unresolvedSourceData = document.sourceMetadata?.unmapped ?? [];
  const unresolvedSpells = unresolvedSourceData.filter((item) => item.path === '/spells' || item.path.startsWith('/spells/'));
  const phases = document.phases
    .filter((phase) => nonEmpty(phase.name) || [phase.trigger, phase.changes, phase.text].some(nonEmpty))
    .map((phase) => ({ name: phase.name, trigger: phase.trigger, changes: phase.changes, text: phase.text }));
  const legacyTraitsSummary = !document.traitSummary && nonEmpty(document.description) && document.description.length <= 255;

  return {
    identity: {
      name: document.name,
      level: document.level,
      species: speciesLabel(document.species),
      rank: rankLabel(document.rank.kind),
      soldiersEquivalent: document.rank.kind === 'champion' ? document.rank.soldiersEquivalent ?? null : null,
      villain: villainLabel(document.villain.kind),
      traitSummary: nonEmpty(document.traitSummary) ? document.traitSummary : legacyTraitsSummary ? document.description! : null,
      description: legacyTraitsSummary || !nonEmpty(document.description) ? null : document.description,
    },
    attributes: [
      { key: 'dexterity', label: 'DES', die: document.attributes.dexterity },
      { key: 'insight', label: 'AST', die: document.attributes.insight },
      { key: 'might', label: 'VIG', die: document.attributes.might },
      { key: 'will', label: 'VON', die: document.attributes.will },
    ] as const,
    statistics: {
      hp: calculation.stats.hp,
      crisis: calculation.stats.crisis,
      mp: calculation.stats.mp,
      initiative: calculation.stats.initiative,
      defense: calculation.stats.defense,
      magicDefense: calculation.stats.magicDefense,
      precision: calculation.stats.precision,
      magic: calculation.stats.magic,
      damageBonus: calculation.stats.damageBonus,
      turnsPerRound: calculation.stats.turnsPerRound,
    },
    affinities: damageTypes.map(([key, label]) => {
      const state = document.affinities[key];
      return { key, label, state, stateLabel: affinityStateLabel(state), code: state === 'neutral' ? null : ({ vulnerable: 'VU', resistant: 'RE', immune: 'IM', absorbed: 'AB' } as const)[state] };
    }),
    sections: {
      attacks: sectionOrNull(document.attacks.map((attack) => ({
        name: attack.name, range: attackRangeLabel(attack.range), target: targetDefenseLabel(attack.targetDefense),
        damageType: damageTypes.find(([key]) => key === attack.damageType)?.[1] ?? attack.damageType,
        condition: attack.condition ? conditionLabel(attack.condition) : null, text: attack.text,
      }))),
      spells: sectionOrNull(document.spells.map((spell) => ({
        name: spell.name, offensive: spell.offensive ?? false, cost: `${spellCostKindLabel(spell.cost.kind)}: ${spell.cost.value === null ? 'detalhes na descrição' : typeof spell.cost.value === 'number' && spell.cost.kind !== 'special' ? `${spell.cost.value} PM` : spell.cost.value}`,
        text: spell.text,
      }))),
      actions: sectionOrNull((document.actions ?? []).map((action) => ({ name: action.name, text: action.text }))),
      registeredTraits: sectionOrNull(document.traits.map((trait) => ({ name: trait.name, text: trait.text }))),
      equipment: sectionOrNull(equipment.map(({ technical: _technical, ...item }) => item)),
      conditionImmunities: {
        speciesDefaults: calculation.species.conditionImmunities.map((code) => ({ code, label: conditionLabel(code) })),
        recorded: (document.conditionImmunities ?? []).map((code) => ({ code, label: conditionLabel(code) }))
          .sort((left, right) => left.label.localeCompare(right.label, 'pt-BR')),
      },
      notes: nonEmpty(document.notes) ? document.notes : null,
      phases: sectionOrNull(phases),
      references: sectionOrNull(document.sources.map((source) => ({ title: source.title, page: source.page, notes: source.notes }))),
    },
    technical: {
      calculations: calculation.contributions,
      notices: calculation.notices,
      equipment: equipment.filter((item) => item.technical.itemCode || item.technical.categoryMismatch).map((item) => ({
        name: item.name, itemCode: item.technical.itemCode, catalogReference: item.technical.catalogReference, catalogName: item.technical.catalogName, nameOverride: item.technical.nameOverride, categoryMismatch: item.technical.categoryMismatch,
      })),
      source: document.sources,
      sourceLocale: document.sourceLocale ?? null,
      sourceMetadata: document.sourceMetadata ? {
        sourceFormat: document.sourceMetadata.sourceFormat,
        adapterVersion: document.sourceMetadata.adapterVersion,
      } : null,
      unresolvedSourceData,
      unresolvedSpells,
      spellsNeedReview: unresolvedSpells.length > 0,
    },
    powerBudget: {
      available: calculation.powerBudget.total,
      availableBreakdown: calculation.powerBudget,
      used: structuredPowers === undefined ? null : structuredPowers.reduce((sum, power) => sum + power.budgetCost, calculation.powerBudget.bonusCost),
      usedStatus: structuredPowers === undefined ? 'not-verified' as const : 'verified' as const,
      remaining: structuredPowers === undefined || calculation.powerBudget.total === null ? null : calculation.powerBudget.total - structuredPowers.reduce((sum, power) => sum + power.budgetCost, calculation.powerBudget.bonusCost),
      remainingStatus: structuredPowers === undefined || calculation.powerBudget.total === null ? 'review-required' as const : 'calculated' as const,
    },
  };
}
