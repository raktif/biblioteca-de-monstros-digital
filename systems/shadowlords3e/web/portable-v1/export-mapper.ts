import type { ShadowlordsMonster } from '../generated/monster-v1';
import type { PortableMonster, PortableMonsterEnvelope, PortableProfile } from '../../../../src/portable/types';

function codeOther(value: { code: string; other: string | null }) { return { code: value.code === 'deserts' ? 'desert' : value.code, other: value.other }; }
export function mapShadowlordsMonster(monster: ShadowlordsMonster, imagePath = 'images/monster/main.webp'): PortableMonsterEnvelope {
  const profiles = monster.profiles.map((profile) => {
    const s = profile.statistics;
    return {
      label: profile.label, kind: profile.kind, isPrimary: profile.isPrimary,
      climates: profile.climates.map(codeOther), terrains: profile.terrains.map(codeOther), climateTerrainNotes: profile.climateTerrainNotes,
      frequency: codeOther(profile.frequency), organization: profile.organization,
      activityPeriods: profile.activityPeriods.map(codeOther), activityNotes: profile.activityNotes,
      diet: profile.diet, quantityEncounter: profile.quantityEncounter, size: profile.size, morale: profile.morale,
      treasure: profile.treasure, profileNotes: profile.profileNotes, specialDefensesSummary: profile.specialDefensesSummary,
      magicProtectionSummary: profile.magicProtectionSummary,
      statistics: { type: 'shadowlords3e', attributes: { ...s.attributes }, hitPoints: s.hitPoints, defense: { ...s.defense },
        damageReductions: s.damageReductions.map(({ source, value, damageTypes, usesMode, uses, notes }) => ({ source, value, damageTypes: [...damageTypes], usesMode, uses, notes })),
        attacks: s.attacks.map(({ name, attackFormula, attackNotes, damageFormula, damageType, range, usageInterval, notes }) => ({ name, attackFormula, attackNotes, damageFormula, damageType, range, usageInterval, notes })),
        activeDefense: { ...s.activeDefense }, skills: s.skills.map(({ name, modifier, notes }) => ({ name, modifier, notes })), movement: s.movement,
        traits: s.traits.map(({ name, category, summary, details, uses, recharge }) => ({ name, category, summary, details, uses, recharge })),
        spells: s.spells.map(({ name, mode, castingSkill, pvCost, uses, recharge, notes }) => ({ name, mode, castingSkill, pvCost, uses, recharge, notes })),
        specialsSummary: s.specialsSummary, dragon: s.dragon ? structuredClone(s.dragon) : null },
    } as PortableProfile;
  });
  const portable: PortableMonster = { name: monster.name, descriptors: [...monster.descriptors], dragonModuleEnabled: monster.dragonModuleEnabled,
    status: monster.status === 'archived' ? 'archived' : 'active',
    image: monster.image ? { path: imagePath, mediaType: monster.image.mediaType, width: monster.image.width, height: monster.image.height } : null,
    narratives: { ...monster.narratives }, profiles, sources: monster.sources.map(({ title, entry, page, notes }) => ({ title, entry, page, notes })) };
  return { format: 'biblioteca-de-monstros-digital.shadowlords3e.monster', formatVersion: 1, kind: 'monster', systemCode: 'shadowlords3e', schemaKey: 'shadowlords3e.monster', schemaVersion: 1, monster: portable };
}
