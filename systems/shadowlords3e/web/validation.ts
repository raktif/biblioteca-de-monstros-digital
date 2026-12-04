import { validateMonsterV1 as validateSchema } from './generated/validators';
import { formatValidationErrors } from './validation-messages';

export interface SystemValidation { valid: boolean; issues: string[] }

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function profilesOf(value: unknown): Record<string, unknown>[] {
  const profiles = object(value)?.profiles;
  return Array.isArray(profiles) ? profiles.map(object).filter((profile): profile is Record<string, unknown> => profile !== null) : [];
}

export function validateShadowlordsMonster(value: unknown): SystemValidation {
  const schemaValid = validateSchema(value);
  const issues = formatValidationErrors(validateSchema.errors, value);
  const monster = object(value);
  const profiles = profilesOf(value);
  if (profiles.filter((profile) => profile.isPrimary === true).length !== 1) issues.push('/profiles: deve haver exatamente um perfil marcado como principal.');
  for (const [index, profile] of profiles.entries()) {
    const statistics = object(profile.statistics);
    if (!statistics) continue;
    const attacks = Array.isArray(statistics.attacks) ? statistics.attacks : [];
    if (profile.isPrimary === true && attacks.length === 0) issues.push(`/profiles/${index}/statistics/attacks: o perfil principal precisa ter ao menos um ataque.`);
    const defense = object(statistics.defense);
    if (defense) {
      const parts = ['natural', 'armorBonus', 'shieldBonus', 'magicBonus', 'otherBonus'];
      if (parts.every((key) => Number.isInteger(defense[key])) && Number.isInteger(defense.final)) {
        const expected = parts.reduce((sum, key) => sum + Number(defense[key]), 0);
        if (defense.final !== expected) issues.push(`/profiles/${index}/statistics/defense/final: deve corresponder à soma dos componentes (${expected}).`);
      }
    }
  }
  const ageProfiles = profiles.filter((profile) => profile.kind === 'age');
  const dragonProfiles = profiles.filter((profile) => object(profile.statistics)?.dragon != null);
  const categories = ['hatchling', 'young', 'adult', 'old', 'ancient'] as const;
  if (monster?.dragonModuleEnabled === true) {
    const ages = ageProfiles.map((profile) => object(object(profile.statistics)?.dragon)?.ageCategory);
    const complete = ages.length === categories.length && categories.every((category) => ages.filter((age) => age === category).length === 1)
      && ageProfiles.every((profile) => object(object(profile.statistics)?.dragon) !== null);
    if (!complete) issues.push('/profiles: o módulo dracônico exige exatamente um perfil com dados para cada idade: Filhote, Jovem, Adulto, Antigo e Ancião.');
    if (dragonProfiles.length !== ageProfiles.length) issues.push('/profiles: apenas perfis etários podem conter dados dracônicos.');
  } else if (ageProfiles.length > 0 || dragonProfiles.length > 0) {
    issues.push('/profiles: perfis etários e dados dracônicos exigem o módulo dracônico habilitado.');
  }
  return { valid: schemaValid && issues.length === 0, issues };
}
