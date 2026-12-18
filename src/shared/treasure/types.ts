export type TreasureCode = 'A'|'B'|'C'|'D'|'E'|'F'|'G'|'H'|'I'|'J'|'K'|'L'|'M'|'N'|'O'|'P'|'Q'|'R'|'S'|'T'|'U'|'V'|'W'|'X'|'Y'|'Z';
export type TreasureScope = 'lair' | 'individual';

export type TreasurePresence =
  | { kind: 'always' }
  | { kind: 'percent'; value: number }
  | { kind: 'roll-under'; dice: '3d6'; target: number };

export interface TreasureComponent {
  amount: string;
  presence: TreasurePresence;
}

export interface TreasureEntry {
  code: TreasureCode;
  scope: TreasureScope;
  components: Record<string, TreasureComponent | undefined>;
}

export interface TreasureCatalog {
  title: string;
  scopeLabels: Record<TreasureScope, string>;
  columns: Record<TreasureScope, readonly { key: string; label: string }[]>;
  entries: Record<TreasureCode, TreasureEntry>;
}

export const always = (amount: string): TreasureComponent => ({ amount, presence: { kind: 'always' } });
export const percent = (amount: string, value: number): TreasureComponent => ({ amount, presence: { kind: 'percent', value } });
export const roll = (amount: string, target: number): TreasureComponent => ({ amount, presence: { kind: 'roll-under', dice: '3d6', target } });

export function withCodes(entries: Record<TreasureCode, Omit<TreasureEntry, 'code'>>): Record<TreasureCode, TreasureEntry> {
  return Object.fromEntries(Object.entries(entries).map(([code, entry]) => [code, { code, ...entry }])) as Record<TreasureCode, TreasureEntry>;
}

export function formatTreasurePresence(presence: TreasurePresence): string {
  if (presence.kind === 'always') return 'Sempre';
  if (presence.kind === 'percent') return `${presence.value}%`;
  return `${presence.dice} ≤ ${presence.target}`;
}

