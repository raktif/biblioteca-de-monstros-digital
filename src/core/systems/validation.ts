import type { ContractValidation, ValidationIssue, ValidationSeverity } from './system-module';

/**
 * Resolves older validation issues without severity as errors.
 * This keeps existing modules blocking until they explicitly classify an issue.
 */
export function validationIssueSeverity(issue: ValidationIssue): ValidationSeverity {
  return issue.severity ?? 'error';
}

/**
 * Returns whether the validation result must prevent the requested operation.
 * `valid: false` remains blocking for compatibility, and an explicit error always
 * blocks even if a module accidentally reports `valid: true`.
 */
export function isValidationBlocking(validation: ContractValidation): boolean {
  return !validation.valid || validation.issues.some((issue) => validationIssueSeverity(issue) === 'error');
}

/** Formats warning and information issues for operation notices and import previews. */
export function validationNotices(validation: ContractValidation): string[] {
  return validation.issues
    .filter((issue) => validationIssueSeverity(issue) !== 'error')
    .map((issue) => `${validationIssueSeverity(issue) === 'warning' ? 'Aviso' : 'Informação'}${issue.path ? ` ${issue.path}` : ''}: ${issue.message}`);
}

/** Formats only warnings for report counts that retain their legacy meaning. */
export function validationWarnings(validation: ContractValidation): string[] {
  return validationNotices(validation).filter((notice) => notice.startsWith('Aviso'));
}

/** Formats only informational issues. */
export function validationInfos(validation: ContractValidation): string[] {
  return validationNotices(validation).filter((notice) => notice.startsWith('Informação'));
}
