export const vocabularyVersion = 1 as const;

export const species = [
  ['construct', 'Construto'], ['demon', 'Demônio'], ['elemental', 'Elemental'], ['beast', 'Fera'],
  ['humanoid', 'Humanoide'], ['monster', 'Monstro'], ['undead', 'Morto-vivo'], ['plant', 'Planta'],
] as const;
export const ranks = [['soldier', 'Soldado'], ['elite', 'Elite'], ['champion', 'Campeão']] as const;
export const villains = [['none', 'Nenhum'], ['minor', 'Menor'], ['major', 'Maior'], ['supreme', 'Supremo']] as const;
export const attributeDice = [6, 8, 10, 12] as const;
export const attributeAbbreviations = { dexterity: 'DES', insight: 'AST', might: 'VIG', will: 'VON' } as const;
export const attributePairOptions = [
  ['dexterity,dexterity', '[DES+DES]'], ['dexterity,insight', '[DES+AST]'], ['dexterity,might', '[DES+VIG]'], ['dexterity,will', '[DES+VON]'],
  ['insight,insight', '[AST+AST]'], ['insight,might', '[AST+VIG]'], ['insight,will', '[AST+VON]'],
  ['might,might', '[VIG+VIG]'], ['might,will', '[VIG+VON]'], ['will,will', '[VON+VON]'],
] as const;
export const attributePairLabel = (values: readonly string[] | null | undefined) => values?.length === 2
  ? `[${values.map((value) => attributeAbbreviations[value as keyof typeof attributeAbbreviations] ?? 'Atributo').join('+')}]`
  : null;
export const damageTypes = [['physical', 'Físico'], ['air', 'Ar'], ['bolt', 'Raio'], ['dark', 'Trevas'], ['earth', 'Terra'], ['fire', 'Fogo'], ['ice', 'Gelo'], ['light', 'Luz'], ['poison', 'Veneno']] as const;
export const affinityStates = [['neutral', 'Neutro'], ['vulnerable', 'Vulnerável'], ['resistant', 'Resistente'], ['immune', 'Imune'], ['absorbed', 'Absorvido']] as const;
export const conditions = [['shaken', 'Abalado'], ['dazed', 'Atordoado'], ['enraged', 'Enfurecido'], ['poisoned', 'Envenenado'], ['weak', 'Fraco'], ['slow', 'Lento']] as const;
export const handCounts = [1, 2] as const;
export const weaponCategories = [['dagger', 'Adaga'], ['arcane', 'Arcana'], ['bow', 'Arco'], ['firearm', 'Arma de fogo'], ['throwing', 'Arremessável'], ['sword', 'Espada'], ['spear', 'Lança'], ['brawling', 'Luta'], ['flail', 'Malho'], ['heavy', 'Pesada']] as const;
export const equipmentKinds = [['weapon', 'Arma'], ['armor', 'Armadura'], ['shield', 'Escudo'], ['custom', 'Acessório ou item personalizado']] as const;
export const attackRanges = [['melee', 'Corpo a corpo'], ['ranged', 'À distância']] as const;
export const targetDefenses = [['defense', 'Defesa'], ['magicDefense', 'Defesa Mágica'], ['none', 'Sem defesa-alvo']] as const;
export const spellCostKinds = [['fixed', 'Custo fixo'], ['perTarget', 'Custo por alvo'], ['special', 'Custo especial']] as const;
export const conditionLabel = (value: string | null | undefined) => conditions.find(([code]) => code === value)?.[1] ?? 'Nenhuma';
export const equipmentKindLabel = (value: string) => equipmentKinds.find(([code]) => code === value)?.[1] ?? 'Outro tipo de equipamento';
export const weaponCategoryLabel = (value: string | null | undefined) => weaponCategories.find(([code]) => code === value)?.[1] ?? (value ? 'Outra categoria' : 'Não se aplica');
export const handCountLabel = (value: number | null | undefined) => value === 1 ? 'Uma mão' : value === 2 ? 'Duas mãos' : 'Não se aplica';
export const attackRangeLabel = (value: string) => attackRanges.find(([code]) => code === value)?.[1] ?? 'Não informado';
export const targetDefenseLabel = (value: string) => targetDefenses.find(([code]) => code === value)?.[1] ?? 'Não informado';
export const spellCostKindLabel = (value: string) => spellCostKinds.find(([code]) => code === value)?.[1] ?? 'Custo não informado';
