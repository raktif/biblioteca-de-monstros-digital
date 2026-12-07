import { validatePortableMonsterV1 } from '../generated/validators';

export function validatePortableAdd2e(value: unknown): { valid: boolean; issues: string[] } {
  const valid = validatePortableMonsterV1(value);
  const issues = (validatePortableMonsterV1.errors ?? []).map((error) => `${error.instancePath || '/'}: ${error.message ?? 'valor inválido.'}`);
  const profiles = (value as { monster?: { profiles?: Array<{ isPrimary?: boolean }> } } | null)?.monster?.profiles ?? [];
  if (profiles.filter((profile) => profile.isPrimary === true).length !== 1) issues.push('/monster/profiles: deve haver exatamente um perfil principal.');
  return { valid: valid && issues.length === 0, issues };
}
