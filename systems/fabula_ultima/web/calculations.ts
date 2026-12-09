import type { Affinity, FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';

export type AttributeDice = 6 | 8 | 10 | 12;
export type DamageType = keyof FabulaUltimaMonsterDomainV1['affinities'];
export type Condition = 'shaken' | 'dazed' | 'enraged' | 'poisoned' | 'weak' | 'slow';
export type Stat = 'hp' | 'mp' | 'initiative' | 'defense' | 'magicDefense' | 'precision' | 'magic' | 'damageBonus' | 'turnsPerRound';
export type Origin = { path: string; source: 'rule' | 'document' | 'species' | 'rank' | 'equipment' | 'condition' | 'manual' | 'session'; detail: string };
export type Contribution = { stat: Stat; operation: 'base' | 'add' | 'multiply' | 'fixed'; value: number; origin: Origin };
export type CalculationNotice = { severity: 'warning' | 'error'; code: string; path: string; origin: Origin; message: string; justification?: string };
export type CalculationInput = Pick<FabulaUltimaMonsterDomainV1, 'species' | 'level' | 'rank' | 'villain' | 'attributes' | 'affinities' | 'equipment'> & {
  /** Current dice are session state and never replace the basic attributes. */
  currentAttributes?: Partial<Record<keyof FabulaUltimaMonsterDomainV1['attributes'], AttributeDice>>;
  /** Explicitly chosen damage types for species powers. */
  speciesChoices?: Partial<Record<'demonResistances' | 'elementalSecondImmunity' | 'plantVulnerability', DamageType[]>>;
  /** Current condition effects in dice steps, keyed by basic attribute. */
  conditionDiceSteps?: Partial<Record<keyof FabulaUltimaMonsterDomainV1['attributes'], number>>;
  /** Optional documented manual adjustments. These are additive and never persisted by this engine. */
  adjustments?: Partial<Record<Stat, { value: number; path: string; origin: string; justification?: string }>>;
  /** If the caller knows the number of purchased powers, provide it for comparison. */
  authoredPowerCount?: number;
  progressionJustification?: string;
  /** Separate session state; it is returned unchanged and is never clamped into the sheet. */
  currentUltima?: number;
};

const attributes = ['might', 'will', 'dexterity', 'insight'] as const;
const dieSteps: AttributeDice[] = [6, 8, 10, 12];
const presets: Record<string, Record<typeof attributes[number], AttributeDice>> = {
  balanced: { might: 8, will: 8, dexterity: 8, insight: 8 },
  standard: { might: 10, will: 8, dexterity: 8, insight: 6 },
  specialized: { might: 10, will: 10, dexterity: 6, insight: 6 },
  superSpecialized: { might: 12, will: 8, dexterity: 6, insight: 6 },
};
const speciesPowerCounts = { construct: 2, demon: 3, elemental: 2, beast: 4, humanoid: 3, monster: 4, undead: 2, plant: 3 } as const;
const villainUltima = { none: 0, minor: 5, major: 10, supreme: 15 } as const;
const affinityOrder: DamageType[] = ['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison'];

function baselineProgresses(input: CalculationInput): boolean {
  const milestones = [20, 40, 60].filter((level) => input.level >= level).length;
  return Object.values(presets).some((preset) => {
    let reachable = new Set([JSON.stringify(preset)]);
    for (let i = 0; i < milestones; i += 1) {
      const next = new Set<string>();
      for (const encoded of reachable) {
        const state = JSON.parse(encoded) as Record<string, number>;
        for (const key of attributes) {
          const index = dieSteps.indexOf(state[key] as AttributeDice);
          if (index >= 0 && index < dieSteps.length - 1) next.add(JSON.stringify({ ...state, [key]: dieSteps[index + 1] }));
        }
      }
      reachable = next;
    }
    return [...reachable].some((encoded) => {
      const state = JSON.parse(encoded) as Record<string, number>;
      return attributes.every((key) => state[key] === input.attributes[key]);
    });
  });
}

function add(notices: CalculationNotice[], severity: CalculationNotice['severity'], code: string, path: string, source: Origin['source'], detail: string, message: string, justification?: string) {
  notices.push({ severity, code, path, origin: { path, source, detail }, message, ...(justification ? { justification } : {}) });
}

/** Deterministic, non-mutating FU-2 calculation. Operation order: base, rank, equipment, manual adjustments; condition dice affect only current DEF/DEF.M. */
export function calculateFabulaUltima(input: CalculationInput) {
  const contributions: Contribution[] = [];
  const notices: CalculationNotice[] = [];
  const contribute = (stat: Stat, operation: Contribution['operation'], value: number, path: string, source: Origin['source'], detail: string) => {
    contributions.push({ stat, operation, value, origin: { path, source, detail } });
  };
  if (!baselineProgresses(input)) {
    add(notices, 'warning', 'FU_ATTRIBUTE_PROGRESSION_UNPROVEN', '/attributes', 'document', 'progression', 'A distribuição não demonstra um dos quatro modelos e aumentos de nível; preserve a ficha e informe justificativa.', input.progressionJustification);
    if (!input.progressionJustification?.trim()) add(notices, 'warning', 'FU_ATTRIBUTE_PROGRESSION_JUSTIFICATION_REQUIRED', '/attributes', 'document', 'progression', 'A justificativa da progressão não demonstrável está ausente; registre o motivo sem alterar os dados atuais.');
  }

  const level = input.level;
  const soldierHp = 2 * level + 5 * input.attributes.might;
  const soldierMp = level + 5 * input.attributes.will;
  contribute('hp', 'base', soldierHp, '/attributes/might', 'rule', 'PV soldado = 2 × nível + 5 × VIG');
  contribute('mp', 'base', soldierMp, '/attributes/will', 'rule', 'PM soldado = nível + 5 × VON');
  const validChampionCount = Number.isInteger(input.rank.soldiersEquivalent) && (input.rank.soldiersEquivalent ?? 0) >= 1;
  const rankCountValid = input.rank.kind !== 'champion' || validChampionCount;
  const championCount = validChampionCount ? input.rank.soldiersEquivalent! : 0;
  const rankHpFactor = input.rank.kind === 'elite' ? 2 : input.rank.kind === 'champion' ? championCount : 1;
  const rankMpFactor = input.rank.kind === 'champion' ? 2 : 1;
  const rankInitiative = input.rank.kind === 'elite' ? 2 : input.rank.kind === 'champion' ? championCount : 0;
  if (input.rank.kind === 'champion' && !validChampionCount) add(notices, 'error', 'FU_CHAMPION_COUNT_INVALID', '/rank/soldiersEquivalent', 'document', 'rank', 'Campeão exige soldiersEquivalent inteiro positivo; cálculos dependentes do número são zero até a correção.');
  contribute('hp', 'multiply', rankHpFactor, '/rank', 'rank', `PV × ${rankHpFactor}`);
  contribute('mp', 'multiply', rankMpFactor, '/rank', 'rank', `PM × ${rankMpFactor}`);
  const soldierInitiative = (input.attributes.dexterity + input.attributes.insight) / 2;
  contribute('initiative', 'base', rankCountValid ? soldierInitiative : 0, rankCountValid ? '/attributes' : '/rank/soldiersEquivalent', rankCountValid ? 'rule' : 'rank', rankCountValid ? 'Iniciativa-base = (DES + AST) / 2' : 'Iniciativa efetiva indisponível até corrigir N do campeão');
  if (rankInitiative) contribute('initiative', 'add', rankInitiative, '/rank', 'rank', 'Bônus de iniciativa da patente');
  const rankTurnsBonus = input.rank.kind === 'elite' ? 1 : input.rank.kind === 'champion' ? Math.max(0, championCount - 1) : 0;
  contribute('turnsPerRound', 'base', rankCountValid ? 1 : 0, '/rank', rankCountValid ? 'rule' : 'rank', rankCountValid ? 'Soldado realiza 1 turno por rodada' : 'Turnos efetivos indisponíveis até corrigir N do campeão');
  if (rankTurnsBonus) contribute('turnsPerRound', 'add', rankTurnsBonus, '/rank', 'rank', 'Turnos adicionais da patente');

  const current = { ...input.attributes, ...input.currentAttributes };
  for (const attr of attributes) {
    const step = input.conditionDiceSteps?.[attr] ?? 0;
    const base = current[attr];
    if (step !== 0) {
      const targetIndex = dieSteps.indexOf(base) + step;
      if (!Number.isInteger(step) || targetIndex < 0 || targetIndex >= dieSteps.length) add(notices, 'warning', 'FU_CONDITION_DICE_STEP_INVALID', `/conditionDiceSteps/${attr}`, 'condition', 'dice step', 'Modificador de dado deve ser inteiro e manter o dado na escala; o dado atual foi preservado.');
      else current[attr] = dieSteps[targetIndex]!;
    }
  }
  const armor = input.equipment.find((item) => item.kind === 'armor' && item.itemCode === 'armor.brigandine.v1');
  const defBase = armor ? 10 : current.dexterity;
  contribute('defense', armor ? 'fixed' : 'base', defBase, armor ? '/equipment' : '/attributes/dexterity', armor ? 'equipment' : 'rule', armor ? 'Brigantina: DEF fixa 10' : 'DEF = dado atual de DES');
  contribute('magicDefense', 'base', current.insight, '/attributes/insight', 'rule', 'DEF.M = dado atual de AST');
  contribute('initiative', 'add', armor ? -2 : 0, '/equipment', armor ? 'equipment' : 'rule', armor ? 'Brigantina: iniciativa -2' : 'Sem modificador de armadura');
  contribute('precision', 'base', Math.floor(level / 10), '/level', 'rule', 'Precisão = floor(nível / 10)');
  contribute('magic', 'base', Math.floor(level / 10), '/level', 'rule', 'Magia = floor(nível / 10)');
  contribute('damageBonus', 'base', level < 20 ? 0 : level < 40 ? 5 : level < 60 ? 10 : 15, '/level', 'rule', 'Bônus de dano por faixa de nível');

  const baseAffinities: Partial<Record<DamageType, Affinity>> = {};
  const conditionImmunities: Condition[] = [];
  const requiredChoices: Array<[string, number, DamageType[]?]> = [];
  switch (input.species) {
    case 'construct': baseAffinities.poison = 'immune'; baseAffinities.earth = 'resistant'; conditionImmunities.push('poisoned'); break;
    case 'demon': requiredChoices.push(['demonResistances', 2]); break;
    case 'elemental': baseAffinities.poison = 'immune'; conditionImmunities.push('poisoned'); requiredChoices.push(['elementalSecondImmunity', 1, affinityOrder.filter((type) => type !== 'poison')]); break;
    case 'beast': break;
    case 'humanoid': break;
    case 'monster': break;
    case 'undead': baseAffinities.dark = 'immune'; baseAffinities.poison = 'immune'; baseAffinities.light = 'vulnerable'; conditionImmunities.push('poisoned'); break;
    case 'plant': conditionImmunities.push('shaken','dazed','enraged'); requiredChoices.push(['plantVulnerability', 1, ['air','fire','ice','bolt']]); break;
  }
  for (const [choiceKey, count, allowed] of requiredChoices) {
    const choices = input.speciesChoices?.[choiceKey as keyof NonNullable<CalculationInput['speciesChoices']>] ?? [];
    const choicesValid = choices.length === count && new Set(choices).size === choices.length && choices.every((type) => affinityOrder.includes(type) && (!allowed || allowed.includes(type)));
    if (!choicesValid) add(notices, 'warning', 'FU_SPECIES_CHOICE_REQUIRED', `/speciesChoices/${choiceKey}`, 'species', 'escolha da espécie', `A espécie exige ${count} escolha(s) válida(s); escolhas inválidas foram preservadas, mas não aplicadas.`);
    if (choicesValid && choiceKey === 'demonResistances') for (const type of choices) baseAffinities[type] = 'resistant';
    if (choicesValid && choiceKey === 'elementalSecondImmunity') for (const type of choices) baseAffinities[type] = 'immune';
    if (choicesValid && choiceKey === 'plantVulnerability') for (const type of choices) baseAffinities[type] = 'vulnerable';
  }
  const effectiveAffinities = { ...baseAffinities, ...Object.fromEntries(affinityOrder.filter((type) => input.affinities[type] !== undefined && input.affinities[type] !== 'neutral').map((type) => [type, input.affinities[type]])) } as Partial<Record<DamageType, Affinity>>;
  for (const type of affinityOrder) if (baseAffinities[type] && input.affinities[type] !== 'neutral' && input.affinities[type] !== baseAffinities[type]) add(notices, 'warning', 'FU_SPECIES_AFFINITY_OVERRIDE', `/affinities/${type}`, 'document', 'afinidade explícita', 'Afinidade registrada diverge do padrão da espécie; o valor explícito prevalece no cálculo e o padrão segue visível.');
  const vulnerabilityPowerBonus = affinityOrder.reduce((sum, type) => sum + (effectiveAffinities[type] === 'vulnerable' ? type === 'physical' ? 2 : 1 : 0), 0);
  const rankPowerBonus = input.rank.kind === 'elite' ? 1 : input.rank.kind === 'champion' ? championCount : 0;
  const powerBudget = speciesPowerCounts[input.species] + Math.floor(level / 10) + vulnerabilityPowerBonus + rankPowerBonus;
  if (input.authoredPowerCount !== undefined && rankCountValid && input.authoredPowerCount !== powerBudget) add(notices, 'warning', 'FU_POWER_BUDGET_MISMATCH', '/powers', 'document', 'contagem livre de poderes', `Orçamento calculado ${powerBudget}; contagem informada ${input.authoredPowerCount}. O motor não altera poderes.`);
  const maximumUltima = villainUltima[input.villain.kind];
  if (input.currentUltima !== undefined && (!Number.isInteger(input.currentUltima) || input.currentUltima < 0 || input.currentUltima > maximumUltima)) add(notices, 'warning', 'FU_CURRENT_ULTIMA_OUT_OF_RANGE', '/session/currentUltima', 'session', 'estado de sessão', `Ultima atual preservada; o valor precisa ser inteiro entre 0 e o máximo da ficha (${maximumUltima}).`);

  const manual: Partial<Record<Stat, number>> = {};
  for (const [stat, adjustment] of Object.entries(input.adjustments ?? {}) as [Stat, NonNullable<CalculationInput['adjustments']>[Stat]][]) {
    if (!adjustment) continue;
    manual[stat] = adjustment.value;
    contribute(stat, 'add', adjustment.value, adjustment.path, 'manual', adjustment.origin);
    if (!adjustment.justification?.trim()) add(notices, 'warning', 'FU_MANUAL_ADJUSTMENT_JUSTIFICATION_REQUIRED', adjustment.path, 'manual', adjustment.origin, 'Ajuste manual preservado sem justificativa; registre o motivo.');
  }
  const sum = (stat: Stat) => contributions.filter((entry) => entry.stat === stat).reduce((total, entry) => total + (entry.operation === 'base' || entry.operation === 'fixed' ? entry.value : entry.operation === 'add' ? entry.value : 0), 0) + (stat === 'hp' ? soldierHp * (rankHpFactor - 1) : stat === 'mp' ? soldierMp * (rankMpFactor - 1) : 0);
  const maxHp = soldierHp * rankHpFactor + (manual.hp ?? 0);
  const maxMp = soldierMp * rankMpFactor + (manual.mp ?? 0);
  const stats = { hp: rankCountValid ? maxHp : null, crisis: rankCountValid ? maxHp / 2 : null, mp: maxMp, initiative: rankCountValid ? sum('initiative') : null, defense: defBase + (manual.defense ?? 0), magicDefense: current.insight + (manual.magicDefense ?? 0), precision: Math.floor(level / 10) + (manual.precision ?? 0), magic: Math.floor(level / 10) + (manual.magic ?? 0), damageBonus: (level < 20 ? 0 : level < 40 ? 5 : level < 60 ? 10 : 15) + (manual.damageBonus ?? 0), turnsPerRound: rankCountValid ? sum('turnsPerRound') : null };
  return { stats, soldierBase: { hp: soldierHp, mp: soldierMp, initiative: soldierInitiative }, baseAttributes: { ...input.attributes }, currentAttributes: current, contributions, notices, species: { initialPowerCount: speciesPowerCounts[input.species], affinities: baseAffinities, effectiveAffinities, conditionImmunities: [...new Set(conditionImmunities)], equipmentRule: input.species === 'beast' ? 'cannot-acquire-equipment-use' : input.species === 'humanoid' ? 'equipment-use-free' : null, unresolvedRules: input.species === 'undead' ? ['healing-interaction-unspecified'] : [] }, powerBudget: { base: speciesPowerCounts[input.species], level: Math.floor(level / 10), vulnerability: vulnerabilityPowerBonus, rank: rankCountValid ? rankPowerBonus : null, total: rankCountValid ? powerBudget : null }, villain: { maximumUltima, currentUltima: input.currentUltima ?? null } };
}
