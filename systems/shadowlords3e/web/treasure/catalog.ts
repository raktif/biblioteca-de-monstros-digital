import { always, roll, withCodes, type TreasureCatalog, type TreasureCode, type TreasureEntry } from '../../../../src/shared/treasure/types';

const shadowlordsLairColumns = [
  { key: 'copper', label: 'Cobre (PC)' }, { key: 'silver', label: 'Prata (PP)' }, { key: 'gold', label: 'Ouro (PO)' },
  { key: 'gems', label: 'Gemas' }, { key: 'art', label: 'Objetos de arte' }, { key: 'magicSet', label: 'Magia / conjunto' },
] as const;
const shadowlordsIndividualColumns = [
  { key: 'copper', label: 'Cobre (PC)' }, { key: 'silver', label: 'Prata (PP)' }, { key: 'gold', label: 'Ouro (PO)' },
  { key: 'gems', label: 'Gemas' }, { key: 'art', label: 'Objetos de arte' }, { key: 'potions', label: 'Poções' },
  { key: 'scrolls', label: 'Pergaminhos' }, { key: 'otherMagic', label: 'Outros itens mágicos' },
] as const;

const shadowlordsEntries = {
  A: { scope: 'lair', components: { copper: roll('250–750', 8), silver: roll('50–500', 8), gold: roll('250–1.500', 9), gems: roll('3–10', 11), art: roll('1–3', 10), magicSet: roll('1–2 itens gerais', 8) } },
  B: { scope: 'lair', components: { copper: roll('250–1.500', 10), silver: roll('250–750', 8), gold: roll('50–500', 8), gems: roll('1–2', 8), art: roll('1', 7), magicSet: roll('1 arma ou armadura encantada', 6) } },
  C: { scope: 'lair', components: { copper: roll('250–2.500', 7), silver: roll('250–1.500', 8), gems: roll('1–2', 8), art: roll('1', 7), magicSet: roll('1 item geral', 6) } },
  D: { scope: 'lair', components: { copper: roll('250–1.500', 6), silver: roll('250–2.500', 7), gold: roll('250–750', 10), gems: roll('1–3', 8), art: roll('1–2', 8), magicSet: roll('1 item geral + 1 poção', 7) } },
  E: { scope: 'lair', components: { copper: roll('250–1.500', 5), silver: roll('250–2.500', 8), gold: roll('250–1.000', 8), gems: roll('1–3', 7), art: roll('1–2', 6), magicSet: roll('1 item geral + 1 pergaminho', 8) } },
  F: { scope: 'lair', components: { silver: roll('750–4.500', 6), gold: roll('250–1.500', 9), gems: roll('1–5', 7), art: roll('1–2', 6), magicSet: roll('1–2 itens sem armas', 8) } },
  G: { scope: 'lair', components: { gold: roll('250–2.500', 10), gems: roll('1–5', 8), art: roll('1–2', 8), magicSet: roll('1–2 itens gerais', 9) } },
  H: { scope: 'lair', components: { copper: roll('750–4.500', 8), silver: roll('500–5.000', 9), gold: roll('500–5.000', 10), gems: roll('1–8', 10), art: roll('1–5', 10), magicSet: roll('1–3 itens gerais', 7) } },
  I: { scope: 'lair', components: { gold: roll('15–90', 8), gems: roll('1–3', 10), art: roll('1–2', 10), magicSet: roll('1 item geral', 7) } },
  J: { scope: 'individual', components: { copper: always('1–6') } },
  K: { scope: 'individual', components: { silver: always('1–5') } },
  L: { scope: 'individual', components: { silver: always('1–3') } },
  M: { scope: 'individual', components: { gold: always('1–2') } },
  N: { scope: 'individual', components: { gold: always('1–3') } },
  O: { scope: 'individual', components: { copper: always('3–10'), silver: always('3–8') } },
  P: { scope: 'individual', components: { silver: always('3–20') } },
  Q: { scope: 'individual', components: { gems: always('1–2') } },
  R: { scope: 'individual', components: { gold: always('1–5'), gems: always('1–2'), art: always('1') } },
  S: { scope: 'individual', components: { potions: always('1–2') } },
  T: { scope: 'individual', components: { scrolls: always('1–2') } },
  U: { scope: 'individual', components: { gems: roll('1–4', 14), art: roll('1–2', 13), otherMagic: roll('1 item geral', 12) } },
  V: { scope: 'individual', components: { otherMagic: always('1 item geral') } },
  W: { scope: 'individual', components: { gold: always('2–8'), gems: roll('1–4', 11), art: roll('1–2', 10), otherMagic: roll('1 item geral', 11) } },
  X: { scope: 'individual', components: { potions: always('1') } },
  Y: { scope: 'individual', components: { gold: always('50–275') } },
  Z: { scope: 'individual', components: { copper: always('25–75'), silver: always('100'), gold: always('25–150'), gems: roll('1–2', 10), art: roll('1–3', 10), otherMagic: roll('1 item geral', 10) } },
} satisfies Record<TreasureCode, Omit<TreasureEntry, 'code'>>;

export const shadowlordsTreasureCatalog: TreasureCatalog = {
  title: 'Tabela de Tesouros Shadowlords',
  scopeLabels: { lair: 'Tesouro de covil', individual: 'Tesouro individual ou reserva limitada' },
  columns: { lair: shadowlordsLairColumns, individual: shadowlordsIndividualColumns },
  entries: withCodes(shadowlordsEntries),
};

