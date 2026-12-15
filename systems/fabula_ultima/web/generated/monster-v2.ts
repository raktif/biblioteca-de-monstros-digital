/* Gerado automaticamente dos schemas JSON. Não editar manualmente. */

export type Uuid = string;
export type Hash = string;
export type UtcDateTime = string;
export type Affinity = 'neutral' | 'vulnerable' | 'resistant' | 'immune' | 'absorbed';
export type FreeText = string | null;

export interface FabulaUltimaMonsterDomainV2 {
  id: Uuid;
  libraryId: Uuid;
  systemCode: 'fabula_ultima';
  schemaKey: 'fabula_ultima.monster';
  schemaVersion: 2;
  name: string;
  status: 'active' | 'archived' | 'trashed';
  image: Image | null;
  contentHash: Hash;
  createdAt: UtcDateTime;
  updatedAt: UtcDateTime;
  rowVersion?: number;
  species: 'construct' | 'demon' | 'elemental' | 'beast' | 'humanoid' | 'monster' | 'undead' | 'plant';
  level: number;
  rank: {
    kind: 'soldier' | 'elite' | 'champion';
    soldiersEquivalent?: number;
  };
  villain: {
    kind: 'none' | 'minor' | 'major' | 'supreme';
  };
  attributes: {
    might: 6 | 8 | 10 | 12;
    dexterity: 6 | 8 | 10 | 12;
    insight: 6 | 8 | 10 | 12;
    will: 6 | 8 | 10 | 12;
  };
  affinities: {
    physical: Affinity;
    air: Affinity;
    bolt: Affinity;
    dark: Affinity;
    earth: Affinity;
    fire: Affinity;
    ice: Affinity;
    light: Affinity;
    poison: Affinity;
  };
  bonuses?: {
    defense: '0/0' | '1/2' | '2/1' | '3/3' | '2/4' | '4/2';
    initiative: boolean;
    precision: boolean;
    magic: boolean;
    extraInitiative: number;
  };
  equipment: Equipment[];
  attacks: Attack[];
  traits: TextEntry[];
  spells: Spell[];
  /**
   * @minItems 1
   */
  phases: Phase[];
  notes: string;
  sources: Source[];
  description?: string;
  traitSummary?: string;
  sourceLocale?: string;
  actions?: TextEntry[];
  /**
   * @maxItems 6
   */
  conditionImmunities?: ('shaken' | 'dazed' | 'enraged' | 'poisoned' | 'weak' | 'slow')[];
  sourceMetadata?: {
    sourceFormat: 'fultimator-json';
    adapterVersion: 1;
    /**
     * @maxItems 32
     */
    unmapped: UnmappedSourceValue[];
  };
  legacyTraits: TextEntry[];
  powers: Power[];
}
export interface Image {
  path: string;
  mediaType: 'image/webp';
  width: number;
  height: number;
  sha256: Hash;
}
export interface Equipment {
  kind: 'weapon' | 'armor' | 'shield' | 'custom';
  itemCode?: string | null;
  name: string;
  category?:
    'dagger' | 'arcane' | 'bow' | 'firearm' | 'throwing' | 'sword' | 'spear' | 'brawling' | 'flail' | 'heavy' | null;
  hands?: 1 | 2 | null;
  notes: FreeText;
  price?: number | null;
}
export interface Attack {
  name: string;
  range: 'melee' | 'ranged';
  targetDefense: 'defense' | 'magicDefense' | 'none';
  damageType: 'physical' | 'air' | 'bolt' | 'dark' | 'earth' | 'fire' | 'ice' | 'light' | 'poison';
  condition?: 'shaken' | 'dazed' | 'enraged' | 'poisoned' | 'weak' | 'slow' | null;
  text: FreeText;
  weaponItemCode?: string | null;
  testAttributes: unknown[] | null;
  modifier: number | null;
  target: FreeText;
  damageFormula: FreeText;
  effect: FreeText;
}
export interface TextEntry {
  name: string;
  text: FreeText;
}
export interface Spell {
  name: string;
  cost: {
    kind: 'fixed' | 'perTarget' | 'special';
    value: number | string | null;
  };
  text: FreeText;
  testAttribute: 'might' | 'dexterity' | 'insight' | 'will' | null;
  testAttributes?: ('might' | 'dexterity' | 'insight' | 'will')[] | null;
  target: FreeText;
  duration: FreeText;
  damageType: 'physical' | 'air' | 'bolt' | 'dark' | 'earth' | 'fire' | 'ice' | 'light' | 'poison' | null;
  effect: FreeText;
  custom?: boolean;
  offensive?: boolean;
  modifier?: number | null;
}
export interface Phase {
  name: string;
  trigger: FreeText;
  changes: FreeText;
  text: FreeText;
}
export interface Source {
  title: string;
  page: FreeText;
  notes: FreeText;
}
export interface UnmappedSourceValue {
  path: string;
  rawJson: string;
}
export interface Power {
  name: string;
  text: FreeText;
  budgetCost: number;
}
