import { always, percent, withCodes, type TreasureCatalog, type TreasureCode, type TreasureEntry } from '../../../../src/shared/treasure/types';

const add2eColumns = [
  { key: 'copper', label: 'Cobre' }, { key: 'silver', label: 'Prata' }, { key: 'gold', label: 'Ouro' },
  { key: 'platinumElectrum', label: 'Platina ou Electrum' }, { key: 'gems', label: 'Gemas' },
  { key: 'art', label: 'Objetos de arte' }, { key: 'magic', label: 'Item mágico' },
] as const;

const add2eEntries = {
  A: { scope: 'lair', components: { copper: percent('1.000–3.000', 25), silver: percent('200–2.000', 30), gold: percent('1.000–6.000', 40), platinumElectrum: percent('300–1.800', 35), gems: percent('10–40', 60), art: percent('2–12', 50), magic: percent('Quaisquer 3', 30) } },
  B: { scope: 'lair', components: { copper: percent('1.000–6.000', 50), silver: percent('1.000–3.000', 25), gold: percent('200–2.000', 25), platinumElectrum: percent('100–1.000', 25), gems: percent('1–8', 30), art: percent('1–4', 20), magic: percent('Arma ou Armadura', 10) } },
  C: { scope: 'lair', components: { copper: percent('1.000–10.000', 20), silver: percent('1.000–6.000', 30), platinumElectrum: percent('100–600', 10), gems: percent('1–6', 25), art: percent('1–3', 20), magic: percent('Quaisquer 2', 10) } },
  D: { scope: 'lair', components: { copper: percent('1.000–6.000', 10), silver: percent('1.000–10.000', 15), gold: percent('1.000–3.000', 50), platinumElectrum: percent('100–600', 15), gems: percent('1–10', 30), art: percent('1–6', 25), magic: percent('Quaisquer 2 + 1 poção', 15) } },
  E: { scope: 'lair', components: { copper: percent('1.000–6.000', 5), silver: percent('1.000–10.000', 25), gold: percent('1.000–4.000', 25), platinumElectrum: percent('300–1.800', 25), gems: percent('1–12', 15), art: percent('1–6', 10), magic: percent('Quaisquer 3 + 1 pergaminho', 25) } },
  F: { scope: 'lair', components: { silver: percent('3.000–18.000', 10), gold: percent('1.000–6.000', 40), platinumElectrum: percent('1.000–4.000', 15), gems: percent('2–20', 20), art: percent('1–8', 10), magic: percent('Quaisquer 5 exceto armas', 30) } },
  G: { scope: 'lair', components: { gold: percent('2.000–20.000', 50), platinumElectrum: percent('1.000–10.000', 50), gems: percent('3–18', 30), art: percent('1–6', 25), magic: percent('Quaisquer 5', 35) } },
  H: { scope: 'lair', components: { copper: percent('3.000–18.000', 25), silver: percent('2.000–20.000', 40), gold: percent('2.000–20.000', 55), platinumElectrum: percent('1.000–8.000', 40), gems: percent('3–30', 50), art: percent('2–20', 50), magic: percent('Quaisquer 6', 15) } },
  I: { scope: 'lair', components: { platinumElectrum: percent('100–600', 30), gems: percent('2–12', 55), art: percent('2–8', 50), magic: percent('Qualquer 1', 15) } },
  J: { scope: 'individual', components: { copper: always('3–24') } },
  K: { scope: 'individual', components: { silver: always('3–18') } },
  L: { scope: 'individual', components: { platinumElectrum: always('2–12') } },
  M: { scope: 'individual', components: { gold: always('2–8') } },
  N: { scope: 'individual', components: { platinumElectrum: always('1–6') } },
  O: { scope: 'individual', components: { copper: always('10–40'), silver: always('10–30') } },
  P: { scope: 'individual', components: { silver: always('10–60'), platinumElectrum: always('1–20') } },
  Q: { scope: 'individual', components: { gems: always('1–4') } },
  R: { scope: 'individual', components: { gold: always('2–20'), platinumElectrum: always('10–60'), gems: always('2–8'), art: always('1–3') } },
  S: { scope: 'individual', components: { magic: always('1–8 poções') } },
  T: { scope: 'individual', components: { magic: always('1–4 pergaminhos') } },
  U: { scope: 'individual', components: { gems: percent('2–16', 90), art: percent('1–6', 80), magic: percent('Qualquer 1', 70) } },
  V: { scope: 'individual', components: { magic: always('Quaisquer 2') } },
  W: { scope: 'individual', components: { gold: always('5–30'), platinumElectrum: always('1–8'), gems: percent('2–16', 60), art: percent('1–8', 50), magic: percent('Quaisquer 2', 60) } },
  X: { scope: 'individual', components: { magic: always('Quaisquer 2 poções') } },
  Y: { scope: 'individual', components: { gold: always('200–1.100') } },
  Z: { scope: 'individual', components: { copper: always('100–300'), silver: always('100'), gold: always('100–600'), platinumElectrum: always('100–400'), gems: percent('1–6', 55), art: percent('2–12', 50), magic: percent('Quaisquer 3', 50) } },
} satisfies Record<TreasureCode, Omit<TreasureEntry, 'code'>>;

export const add2eTreasureCatalog: TreasureCatalog = {
  title: 'Tabela 84 — Tipos de Tesouros',
  scopeLabels: { lair: 'Tesouro de covil', individual: 'Tesouro individual ou de pequeno covil' },
  columns: { lair: add2eColumns, individual: add2eColumns },
  entries: withCodes(add2eEntries),
};

