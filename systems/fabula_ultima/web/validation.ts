import { validateMonsterV1 } from './generated/validators';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import type { ContractValidation } from '../../../src/core/systems/system-module';

export function validateFabulaUltima(value: unknown): ContractValidation {
  const valid = validateMonsterV1(value);
  return {
    valid: Boolean(valid),
    issues: (validateMonsterV1.errors ?? []).map((error) => ({
      code: 'FABULA_ULTIMA_SCHEMA_INVALID',
      path: error.instancePath,
      message: error.message ?? 'Documento inválido.',
    })),
  };
}

export function isFabulaUltimaMonster(value: unknown): value is FabulaUltimaMonsterDomainV1 {
  return validateFabulaUltima(value).valid;
}
