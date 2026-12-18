import { validateMonsterV1 as validateSchema } from './generated/validators';
export interface SystemValidation { valid: boolean; issues: string[] }

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function validateAdd2eMonster(value: unknown): SystemValidation {
  const valid = validateSchema(value);
  const issues = (validateSchema.errors ?? []).map((error) => error.keyword === 'additionalProperties'
    ? `${error.instancePath || '/'}: este campo não é reconhecido neste formato. Remova-o ou confira o nome da propriedade.`
    : `${error.instancePath || '/'}: ${error.message ?? 'valor inválido.'}`);
  const monster = object(value);
  const profiles = Array.isArray(monster?.profiles) ? monster.profiles.map(object).filter((item): item is Record<string, unknown> => item !== null) : [];
  if (profiles.filter((profile) => profile.isPrimary === true).length !== 1) issues.push('/profiles: deve haver exatamente um perfil marcado como principal.');
  for (const [tableIndex, tableValue] of (Array.isArray(monster?.auxiliaryTables) ? monster.auxiliaryTables : []).entries()) {
    const table = object(tableValue);
    if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) continue;
    for (const [rowIndex, row] of table.rows.entries()) {
      if (Array.isArray(row) && row.length !== table.columns.length) issues.push(`/auxiliaryTables/${tableIndex}/rows/${rowIndex}: a quantidade de células deve corresponder ao número de colunas.`);
    }
  }
  return { valid: valid && issues.length === 0, issues };
}
