import type { CoreMonsterDocument, CreateDraftContext, ContractValidation } from './system-module';

export interface LegacyValidationResult {
  valid: boolean;
  issues: string[];
}

function replaceIds(value: unknown, nextId: () => string): unknown {
  if (Array.isArray(value)) return value.map((item) => replaceIds(item, nextId));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'id' ? nextId() : replaceIds(item, nextId)]));
}

export function createDraftFromLegacyFixture<T extends CoreMonsterDocument>(
  fixture: T,
  context: CreateDraftContext,
): T {
  const draft = replaceIds(fixture, context.nextId) as T;
  return {
    ...draft,
    id: context.monsterId,
    libraryId: context.libraryId,
    name: '',
    status: 'active',
    image: null,
    contentHash: '0'.repeat(64),
    createdAt: context.now,
    updatedAt: context.now,
    rowVersion: 1,
  };
}

export function toContractValidation(result: LegacyValidationResult): ContractValidation {
  return {
    valid: result.valid,
    issues: result.issues.map((message) => {
      const separator = message.indexOf(':');
      const path = separator < 0 ? '' : message.slice(0, separator).trim();
      return { code: 'SYSTEM_DOCUMENT_INVALID', path, message };
    }),
  };
}
