import type { Add2EMonster } from '../generated/monster-v1';
import type { PortableMonster, PortableMonsterEnvelope, PortableProfile, PortableSource } from '../../../../src/portable/types';

function codeOther(value: { code: string; other: string | null }) { return { code: value.code === 'deserts' ? 'desert' : value.code, other: value.other }; }
function source(value: PortableSource): PortableSource { return { title: value.title, entry: value.entry, page: value.page, notes: value.notes }; }
function profile(value: Add2EMonster['profiles'][number]): PortableProfile {
  const s = value.statistics;
  return {
    label: value.label, kind: value.kind, isPrimary: value.isPrimary,
    climates: value.climates.map(codeOther), terrains: value.terrains.map(codeOther), climateTerrainNotes: value.climateTerrainNotes,
    frequency: codeOther(value.frequency), organization: value.organization,
    activityPeriods: value.activityPeriods.map(codeOther), activityNotes: value.activityNotes,
    diet: value.diet, quantityEncounter: value.quantityEncounter, size: value.size, morale: value.morale,
    treasure: value.treasure, profileNotes: value.profileNotes,
    statistics: { type: 'add2e', intelligence: s.intelligence, alignment: s.alignment, armorClass: s.armorClass, movement: s.movement,
      hitDice: s.hitDice, thac0: s.thac0, attacksPerRound: s.attacksPerRound, damagePerAttack: s.damagePerAttack,
      specialAttacks: s.specialAttacks, specialDefenses: s.specialDefenses, magicResistance: s.magicResistance,
      experienceValue: s.experienceValue, psionics: s.psionics },
  } as PortableProfile;
}

export function mapAdd2eMonster(monster: Add2EMonster, imagePath = 'images/monster/main.webp'): PortableMonsterEnvelope {
  const portable: PortableMonster = {
    name: monster.name, editorialCategory: monster.editorialCategory, status: monster.status === 'archived' ? 'archived' : 'active',
    image: monster.image ? { path: imagePath, mediaType: monster.image.mediaType, width: monster.image.width, height: monster.image.height } : null,
    narratives: { ...monster.narratives }, profiles: monster.profiles.map(profile),
    auxiliaryTables: monster.auxiliaryTables.map(({ title, columns, rows, notes }) => ({ title, columns: columns.map(({ header, alignment }) => ({ header, alignment })), rows: rows.map((row) => [...row]), notes })),
    sources: monster.sources.map((item) => source(item)),
  };
  return { format: 'biblioteca-de-monstros-digital.add2e.monster', formatVersion: 1, kind: 'monster', systemCode: 'add2e', schemaKey: 'add2e.monster', schemaVersion: 1, monster: portable };
}
