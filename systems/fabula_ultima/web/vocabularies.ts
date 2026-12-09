export const vocabularyVersion = 1 as const;

export const species = [
  ['construct', 'Construto'], ['demon', 'Demônio'], ['elemental', 'Elemental'], ['beast', 'Fera'],
  ['humanoid', 'Humanoide'], ['monster', 'Monstro'], ['undead', 'Morto-vivo'], ['plant', 'Planta'],
] as const;
export const ranks = [['soldier', 'Soldado'], ['elite', 'Elite'], ['champion', 'Campeão']] as const;
export const villains = [['none', 'Nenhum'], ['minor', 'Menor'], ['major', 'Maior'], ['supreme', 'Supremo']] as const;
export const attributeDice = [6, 8, 10, 12] as const;
export const damageTypes = [['physical', 'Físico'], ['air', 'Ar'], ['bolt', 'Raio'], ['dark', 'Trevas'], ['earth', 'Terra'], ['fire', 'Fogo'], ['ice', 'Gelo'], ['light', 'Luz'], ['poison', 'Veneno']] as const;
export const affinityStates = [['neutral', 'Neutro'], ['vulnerable', 'Vulnerável'], ['resistant', 'Resistente'], ['immune', 'Imune'], ['absorbed', 'Absorvido']] as const;
export const conditions = [['shaken', 'Abalado'], ['dazed', 'Atordoado'], ['enraged', 'Enfurecido'], ['poisoned', 'Envenenado'], ['weak', 'Fraco'], ['slow', 'Lento']] as const;
export const attackRanges = [['melee', 'Corpo a corpo'], ['ranged', 'À distância']] as const;
export const targetDefenses = [['defense', 'Defesa'], ['magicDefense', 'Defesa Mágica'], ['none', 'Nenhuma']] as const;
export const handCounts = [1, 2] as const;
export const weaponCategories = [['dagger', 'Adaga'], ['arcane', 'Arcano'], ['bow', 'Arco'], ['firearm', 'Arma de fogo'], ['throwing', 'Arremesso'], ['sword', 'Espada'], ['spear', 'Lança'], ['brawling', 'Briga'], ['flail', 'Mangual'], ['heavy', 'Pesada']] as const;
