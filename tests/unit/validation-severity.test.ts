import { describe, expect, it } from 'vitest';
import { isValidationBlocking, validationIssueSeverity } from '../../src/core/systems/validation';
import type { ContractValidation, ValidationIssue } from '../../src/core/systems/system-module';

describe('severidade de validação do contrato de módulos', () => {
  it('preserva issues antigas sem severity como erros bloqueantes', () => {
    const legacyIssue: ValidationIssue = {
      code: 'LEGACY_INVALID',
      path: '/name',
      message: 'Nome inválido.',
    };
    const legacyResult: ContractValidation = { valid: true, issues: [legacyIssue] };

    expect(validationIssueSeverity(legacyIssue)).toBe('error');
    expect(isValidationBlocking(legacyResult)).toBe(true);
  });

  it.each(['warning', 'info'] as const)('não bloqueia resultado válido somente com severity %s', (severity) => {
    const result: ContractValidation = {
      valid: true,
      issues: [{ code: `NOTICE_${severity.toUpperCase()}`, path: '/level', message: 'Revisar valor.', severity }],
    };

    expect(isValidationBlocking(result)).toBe(false);
  });

  it('bloqueia um erro explícito mesmo que valid esteja incorretamente true', () => {
    const result: ContractValidation = {
      valid: true,
      issues: [{ code: 'INVALID', path: '/level', message: 'Nível inválido.', severity: 'error' }],
    };

    expect(isValidationBlocking(result)).toBe(true);
  });

  it('bloqueia uma mistura de aviso e erro sem perder nenhuma issue', () => {
    const result: ContractValidation = {
      valid: true,
      issues: [
        { code: 'UNUSUAL_VALUE', path: '/traits', message: 'Revisar traços.', severity: 'warning' },
        { code: 'INVALID_VALUE', path: '/level', message: 'Nível inválido.', severity: 'error' },
      ],
    };

    expect(isValidationBlocking(result)).toBe(true);
    expect(result.issues).toHaveLength(2);
  });

  it('mantém valid false bloqueante, mesmo que as issues sejam avisos', () => {
    const result: ContractValidation = {
      valid: false,
      issues: [{ code: 'NOTICE', path: '/level', message: 'Revisar valor.', severity: 'warning' }],
    };

    expect(isValidationBlocking(result)).toBe(true);
  });
});
