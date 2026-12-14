import type { ErrorObject } from 'ajv';
import { validateMonsterV1, validateMonsterV2 } from './generated/validators';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import type { FabulaUltimaMonsterDomainV2 } from './generated/monster-v2';
import type { ContractValidation } from '../../../src/core/systems/system-module';

const labels: Record<string, string> = {
  name: 'nome', level: 'nível', species: 'espécie', rank: 'patente', villain: 'vilão',
  attributes: 'atributos', affinities: 'afinidades', equipment: 'equipamento', attacks: 'ataques',
  traits: 'poderes', legacyTraits: 'poderes legados', powers: 'poderes', spells: 'feitiços',
  phases: 'fases', notes: 'notas', sources: 'referências', text: 'descrição', description: 'descrição', traitSummary: 'traços',
  cost: 'custo', kind: 'tipo', value: 'valor', testAttribute: 'atributo do teste',
  testAttributes: 'par de atributos do teste', target: 'alvo', duration: 'duração',
  damageType: 'tipo de dano', effect: 'efeito', custom: 'personalizado', budgetCost: 'custo de orçamento',
  condition: 'condição', conditionImmunities: 'imunidades condicionais', targetDefense: 'defesa-alvo',
  range: 'alcance', weaponItemCode: 'arma vinculada', damageFormula: 'fórmula de dano', modifier: 'modificador',
  itemCode: 'referência de catálogo', category: 'categoria', hands: 'empunhadura', page: 'página',
  trigger: 'gatilho', changes: 'mudanças', schemaVersion: 'versão da ficha', schemaKey: 'formato da ficha',
};

function readablePath(path: string, extra?: string): string {
  const parts = path.split('/').filter(Boolean);
  if (extra) parts.push(extra);
  return parts.reduce((result, part) => {
    if (/^\d+$/.test(part)) return `${result} ${Number(part) + 1}`;
    const label = labels[part] ?? part.replace(/([a-z])([A-Z])/g, '$1 $2').toLocaleLowerCase();
    return `${result ? `${result} › ` : ''}${label}`;
  }, '') || 'Ficha';
}

function errorMessage(error: ErrorObject, value: unknown): { path: string; message: string } | null {
  if (error.keyword === 'if') return null;
  const params = error.params as Record<string, unknown>;
  const extra = error.keyword === 'required' ? String(params.missingProperty ?? '')
    : error.keyword === 'additionalProperties' ? String(params.additionalProperty ?? '') : undefined;
  let path = error.instancePath;
  if (error.keyword === 'additionalProperties' && /^\/\d+$/.test(path)) path = `/spells${path}`;
  if (!path && error.keyword === 'additionalProperties') {
    const root = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
    if (Array.isArray(root.spells)) {
      const index = root.spells.findIndex((item) => typeof item === 'object' && item !== null && Object.hasOwn(item, extra ?? ''));
      if (index >= 0) path = `/spells/${index}`;
    }
  }
  const fieldPath = extra ? `${path}/${extra}` : path;
  const label = readablePath(path, extra);
  let message: string;
  if (error.keyword === 'required') message = `${label}: este campo é obrigatório. Preencha-o para continuar.`;
  else if (error.keyword === 'additionalProperties') message = `${label}: este campo não é reconhecido neste formato. Remova-o ou confira o nome da propriedade.`;
  else if (error.keyword === 'enum' || error.keyword === 'const') message = `${label}: selecione uma opção válida para este campo.`;
  else if (error.keyword === 'type') message = `${label}: o valor está em um formato inválido. Confira este campo.`;
  else if (error.keyword === 'minLength') message = `${label}: informe um texto com pelo menos ${String(params.limit)} caractere(s).`;
  else if (error.keyword === 'maxLength') message = `${label}: o texto excede o limite de ${String(params.limit)} caracteres.`;
  else if (error.keyword === 'minimum' || error.keyword === 'exclusiveMinimum') message = `${label}: informe um valor maior${error.keyword === 'minimum' ? ' ou igual' : ''} a ${String(params.limit)}.`;
  else if (error.keyword === 'maximum' || error.keyword === 'exclusiveMaximum') message = `${label}: informe um valor menor${error.keyword === 'maximum' ? ' ou igual' : ''} a ${String(params.limit)}.`;
  else if (error.keyword === 'minItems') message = `${label}: adicione pelo menos ${String(params.limit)} item(ns).`;
  else if (error.keyword === 'maxItems') message = `${label}: a lista aceita no máximo ${String(params.limit)} item(ns).`;
  else if (error.keyword === 'oneOf' || error.keyword === 'anyOf') message = `${label}: o conteúdo não corresponde a um formato aceito. Confira os dados deste campo.`;
  else message = `${label}: não foi possível validar este valor. Confira o conteúdo e tente novamente.`;
  return { path: fieldPath, message };
}

export function validateFabulaUltima(value: unknown): ContractValidation {
  const version = typeof value === 'object' && value !== null ? (value as { schemaVersion?: unknown }).schemaVersion : undefined;
  const validate = Number(version) === 2 ? validateMonsterV2 : validateMonsterV1;
  if (validate(value)) return { valid: true, issues: [] };
  return {
    valid: false,
    issues: (validate.errors ?? []).map((error) => errorMessage(error, value))
      .filter((issue): issue is { path: string; message: string } => issue !== null)
      .map((issue) => ({ code: 'FABULA_ULTIMA_SCHEMA_INVALID', ...issue })),
  };
}

export function isFabulaUltimaMonster(value: unknown): value is FabulaUltimaMonsterDomainV1 | FabulaUltimaMonsterDomainV2 {
  return validateFabulaUltima(value).valid;
}
