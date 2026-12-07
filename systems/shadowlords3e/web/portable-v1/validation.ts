import { validatePortableMonsterV1 } from '../generated/validators';

export function validatePortableShadowlords(value: unknown): { valid: boolean; issues: string[] } {
  const valid = validatePortableMonsterV1(value);
  const issues = (validatePortableMonsterV1.errors ?? []).map((error) => `${error.instancePath || '/'}: ${error.message ?? 'valor inválido.'}`);
  const profiles = (value as { monster?: { profiles?: Array<{ isPrimary?: boolean; statistics?: { defense?: Record<string, unknown> } }> } } | null)?.monster?.profiles ?? [];
  if (profiles.filter((profile) => profile.isPrimary === true).length !== 1) issues.push('/monster/profiles: deve haver exatamente um perfil principal.');
  for (const [index, profile] of profiles.entries()) {
    const defense = profile.statistics?.defense;
    if (!defense) continue;
    const parts = ['natural', 'armorBonus', 'shieldBonus', 'magicBonus', 'otherBonus'];
    const values = parts.map((key) => defense[key]);
    if (values.every((part) => Number.isInteger(part)) && defense.final !== values.reduce<number>((sum, part) => sum + Number(part), 0)) {
      issues.push(`/monster/profiles/${index}/statistics/defense/final: deve corresponder à soma dos componentes.`);
    }
  }
  return { valid: valid && issues.length === 0, issues };
}
