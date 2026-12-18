import type { ExternalImportResult, ExternalImporter, ExternalImportSource, ValidationIssue } from '../../../src/core/systems/system-module';
import { parseStrictJson } from '../../../src/core/systems/strict-json';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';
import type { FabulaUltimaMonsterDomainV2 } from '../web/generated/monster-v2';
import { migrateFabulaUltimaDocument } from '../web/migration';
import validMonster from '../fixtures/valid-monster.json';
import equipmentCatalog from '../catalogs/v1/equipment.json';

export const fultimatorAdapterVersion = 1 as const;
export const fultimatorImporterId = 'fabula_ultima.fultimator-json.v1' as const;
const maxSourceBytes = 5 * 1024 * 1024;
const maxDepth = 32;
const maxNodes = 20_000;
const maxUnmappedItems = 32;
const maxUnmappedBytes = 16 * 1024;
const maxUnmappedValueBytes = 4096;

type JsonRecord = Record<string, unknown>;
type Monster = FabulaUltimaMonsterDomainV1;
type MonsterV2 = FabulaUltimaMonsterDomainV2;
type UnmappedSourceValue = NonNullable<Monster['sourceMetadata']>['unmapped'][number];
type ImportReport = ExternalImportResult<Monster>;

const mappedTopLevel = new Set([
  'dataType', 'name', 'lvl', 'species', 'rank', 'villain', 'soldiersEquivalent', 'traits', 'attributes', 'affinities', 'immunities',
  'armor', 'shield', 'weapon', 'weaponattacks', 'attacks', 'actions', 'spells', 'phases', 'language', 'description', 'imgurl', 'notes', 'special',
  'published', 'publishedAt', 'uid', 'id', 'createdBy', 'searchString', 'extra',
]);
const privateKeyNames = new Set([
  'id', 'uid', 'userid', 'user', 'username', 'account', 'accountid', 'owner', 'ownerid', 'createdby', 'creator', 'modifiedby', 'author', 'authorid',
  'email', 'emailaddress', 'phone', 'phonenumber', 'mobile', 'mobilenumber', 'telephone', 'address', 'postaladdress',
  'password', 'passwd', 'passphrase', 'secret', 'clientsecret', 'credential', 'credentials', 'token', 'accesstoken',
  'refreshtoken', 'authtoken', 'apikey', 'authorization', 'cookie', 'session', 'sessionid', 'searchstring',
  'firstname', 'lastname', 'fullname', 'birthdate', 'birthplace', 'placeofbirth', 'dateofbirth', 'dob', 'ipaddress', 'socialsecuritynumber',
  'passport', 'passportnumber', 'taxid', 'taxnumber', 'taxpayerid', 'nationalid', 'governmentid', 'driverslicense', 'licenseid',
  'nationalinsurance', 'nationalinsurancenumber', 'nino', 'sin', 'ssn', 'cpf', 'cnpj', 'rg', 'residentpermit', 'voterid', 'creditcardnumber', 'paymentcardnumber',
  'contact', 'contactinfo', 'contactdetails', 'emergencycontact', 'nextofkin', 'profile', 'person', 'customer', 'identity', 'imgurl',
]);
const damageTypes = ['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison'] as const;
const conditions = ['shaken', 'dazed', 'enraged', 'poisoned', 'weak', 'slow'] as const;
const affinityKeys = [...damageTypes] as const;
const defaultAffinities = Object.fromEntries(affinityKeys.map((key) => [key, 'neutral'])) as Monster['affinities'];
const fultimatorAffinityStates: Record<string, NonNullable<Monster['affinities'][typeof affinityKeys[number]]>> = {
  rs: 'resistant',
  vu: 'vulnerable',
  im: 'immune',
  ab: 'absorbed',
};
const equipmentNames = [
  { aliases: ['brigandine', 'brigantine', 'brigantina'], code: 'armor.brigandine.v1', kind: 'armor' as const, name: 'Brigandine' },
  { aliases: ['waraxe', 'war axe'], code: 'basic.waraxe', kind: 'weapon' as const, name: 'Waraxe' },
];

function issue(code: string, path: string, message: string, severity: ValidationIssue['severity'] = 'warning'): ValidationIssue {
  return { code, path, message, severity };
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeKey(key: string): boolean {
  const normalized = key.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US').replace(/[^a-z0-9]/g, '');
  return !['proto', 'prototype', 'constructor'].includes(normalized)
    && !privateKeyNames.has(normalized)
    && !/(?:password|passwd|passphrase|secret|credential|token|apikey|authorization|cookie|session|email|phone|mobile|telephone|address|birth(?:date|place)|placeofbirth|dateofbirth|socialsecurity|passport|tax(?:id|number|payer)|nationalid|governmentid|driverslicense|licenseid|nationalinsurance|nino|sin|ssn|cpf|cnpj|residentpermit|voterid|creditcard|paymentcard)/.test(normalized)
    && !/(?:user|account|owner|author|creator|modifier|contact|emergencycontact|nextofkin|person|customer|profile|identity)(?:id|name|email|phone|phonenumber|address|profile|contact|info|details)?$/.test(normalized);
}

function shouldRetainUnmapped(path: string): boolean {
  return /^\/extra\/(?:init|precision|hp|def|mDef)$/i.test(path)
    || path === '/weapon/damage'
    || /^\/actions\/\d+\/spCost$/.test(path)
    || path === '/spells'
    || /^\/spells\/\d+(?:\/.*)?$/.test(path)
    || /^\/(?:attacks|weaponattacks)\/\d+(?:\/.*)?$/.test(path)
    || /^\/(?:armor|weapon)(?:\/.*)?$/.test(path)
    || /^\/phases(?:\/.*)?$/.test(path)
    || /^\/(?:affinities|immunities)\/[a-z]+$/i.test(path)
    || path === '/soldiersEquivalent'
    || path === '/published' || path === '/publishedAt';
}

function scrub(value: unknown, dropped: string[] = [], path = '', depth = 0): unknown {
  if (depth > maxDepth) {
    dropped.push(path);
    return '[omitted: maximum preserved depth]';
  }
  if (Array.isArray(value)) return value.map((item, index) => scrub(item, dropped, `${path}/${index}`, depth + 1));
  if (!isRecord(value)) return value;
  const clean: JsonRecord = {};
  for (const [key, item] of Object.entries(value)) {
    const itemPath = `${path}/${key}`;
    if (safeKey(key)) Object.defineProperty(clean, key, { value: scrub(item, dropped, itemPath, depth + 1), enumerable: true, configurable: true, writable: true });
    else dropped.push(itemPath);
  }
  return clean;
}

function inspectJsonLimits(value: unknown): void {
  let nodes = 0;
  const visit = (item: unknown, depth: number): void => {
    nodes += 1;
    if (nodes > maxNodes) throw new Error('FULTIMATOR_JSON_TOO_LARGE');
    if (depth > maxDepth) throw new Error('FULTIMATOR_JSON_TOO_DEEP');
    if (Array.isArray(item)) {
      if (item.length > 2000) throw new Error('FULTIMATOR_JSON_TOO_LARGE');
      for (const entry of item) visit(entry, depth + 1);
    } else if (isRecord(item)) {
      const entries = Object.entries(item);
      if (entries.length > 512) throw new Error('FULTIMATOR_JSON_TOO_LARGE');
      for (const [, entry] of entries) visit(entry, depth + 1);
    }
  };
  visit(value, 0);
}

function parseSource(source: ExternalImportSource): JsonRecord {
  if (!(source.bytes instanceof Uint8Array) || source.bytes.byteLength === 0 || source.bytes.byteLength > maxSourceBytes) {
    throw new Error(source.bytes?.byteLength > maxSourceBytes ? 'FULTIMATOR_JSON_TOO_LARGE' : 'FULTIMATOR_JSON_INVALID');
  }
  if (source.bytes.length >= 3 && source.bytes[0] === 0xef && source.bytes[1] === 0xbb && source.bytes[2] === 0xbf) {
    throw new Error('FULTIMATOR_JSON_INVALID');
  }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes); }
  catch { throw new Error('FULTIMATOR_JSON_INVALID'); }
  let value: unknown;
  try {
    value = parseStrictJson(text, {
      invalid: 'FULTIMATOR_JSON_INVALID', duplicateKey: 'FULTIMATOR_JSON_DUPLICATE_KEY', tooDeep: 'FULTIMATOR_JSON_TOO_DEEP',
    });
  } catch (error) { throw error instanceof Error ? error : new Error('FULTIMATOR_JSON_INVALID'); }
  if (!isRecord(value)) throw new Error('FULTIMATOR_JSON_INVALID');
  inspectJsonLimits(value);
  if (value.dataType !== 'npc') throw new Error('FULTIMATOR_DATA_TYPE_UNSUPPORTED');
  return value;
}

function parseEmbeddedImage(value: unknown): { dataUrl: string | null; issue: ValidationIssue | null } {
  if (value === undefined || value === null || value === '') return { dataUrl: null, issue: null };
  const warning = (code: string, message: string) => ({ dataUrl: null, issue: issue(code, '/imgurl', message) });
  if (typeof value !== 'string') return warning('FULTIMATOR_IMAGE_INVALID', 'Imagem embutida inválida; a ficha será importada sem imagem.');
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || value.length > maxSourceBytes) return warning('FULTIMATOR_IMAGE_INVALID', 'Imagem embutida inválida ou acima do limite; a ficha será importada sem imagem.');
  let bytes: Uint8Array;
  try {
    const binary = atob(match[2]!);
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return warning('FULTIMATOR_IMAGE_INVALID', 'Imagem embutida contém Base64 inválido; a ficha será importada sem imagem.');
  }
  if (bytes.length === 0 || bytes.length > 4 * 1024 * 1024) return warning('FULTIMATOR_IMAGE_INVALID', 'Imagem embutida excede o limite de 4 MiB; a ficha será importada sem imagem.');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!(match[1] === 'image/jpeg' && jpeg || match[1] === 'image/png' && png || match[1] === 'image/webp' && webp)) {
    return warning('FULTIMATOR_IMAGE_INVALID', 'O conteúdo da imagem embutida não corresponde ao formato declarado; a ficha será importada sem imagem.');
  }
  return { dataUrl: value, issue: null };
}

function parseInteger(value: unknown, path: string, min: number, max: number): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`FULTIMATOR_FIELD_INVALID: ${path}`);
  return number;
}

function nonNegativeInteger(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function powerIncrementCount(value: unknown): number | null {
  const amount = nonNegativeInteger(value);
  return amount !== null && amount % 10 === 0 && amount <= 1000 ? amount / 10 : null;
}

function extraPowerCounts(extra: unknown): { hp: number; mp: number } {
  if (!isRecord(extra)) return { hp: 0, mp: 0 };
  return { hp: powerIncrementCount(extra.hp) ?? 0, mp: powerIncrementCount(extra.mp) ?? 0 };
}

function parseDie(value: unknown, path: string): Monster['attributes']['might'] {
  const die = parseInteger(value, path, 6, 12);
  if (die !== 6 && die !== 8 && die !== 10 && die !== 12) throw new Error(`FULTIMATOR_FIELD_INVALID: ${path}`);
  return die;
}

function enumValue<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value !== 'string') throw new Error(`FULTIMATOR_FIELD_INVALID: ${path}`);
  const normalized = value.trim().toLocaleLowerCase('en-US');
  const match = values.find((item) => item === normalized);
  if (!match) throw new Error(`FULTIMATOR_ENUM_UNKNOWN: ${path}`);
  return match;
}

function normalizedName(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_-]+/g, '').toLocaleLowerCase('en-US');
}

function catalogReference(kind: 'armor' | 'weapon' | 'shield', name: string): string | null {
  const normalized = normalizedName(name);
  return equipmentCatalog.items.find((item) => item.kind === kind && normalizedName(item.name) === normalized)?.code
    ?? equipmentNames.find((item) => item.kind === kind && item.aliases.some((alias) => normalizedName(alias) === normalized))?.code
    ?? null;
}

function sourceName(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (!isRecord(value)) return null;
  for (const key of ['name', 'itemName', 'weaponName', 'armorName']) {
    if (typeof value[key] === 'string' && value[key].trim()) return (value[key] as string).trim();
  }
  return null;
}

function addUnmapped(path: string, value: unknown, unmapped: UnmappedSourceValue[], warnings: ValidationIssue[], budget: { bytes: number }): void {
  if (!shouldRetainUnmapped(path)) {
    warnings.push(issue('FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path, 'Campo fora dos caminhos externos aprovados para retenção; o valor não foi armazenado.'));
    return;
  }
  if (!safeKey(path.split('/').at(-1) ?? '')) {
    warnings.push(issue('FULTIMATOR_SENSITIVE_FIELD_REMOVED', path, 'Campo potencialmente pessoal ou credencial removido; não foi armazenado.'));
    return;
  }
  if (unmapped.length >= maxUnmappedItems) {
    warnings.push(issue('FULTIMATOR_UNMAPPED_LIMIT', path, 'O limite de campos externos preservados foi atingido; consulte o relatório de importação.'));
    return;
  }
  let rawJson: string;
  const dropped: string[] = [];
  try { rawJson = JSON.stringify(scrub(value, dropped, path)); }
  catch { rawJson = '"[omitted: invalid source value]"'; }
  for (const droppedPath of dropped) warnings.push(issue('FULTIMATOR_SENSITIVE_FIELD_REMOVED', droppedPath, 'Campo potencialmente pessoal ou credencial removido; não foi armazenado.'));
  const rawBytes = typeof rawJson === 'string' ? new TextEncoder().encode(rawJson).byteLength : 0;
  if (typeof rawJson !== 'string' || rawBytes > maxUnmappedValueBytes || budget.bytes + rawBytes > maxUnmappedBytes) {
    warnings.push(issue('FULTIMATOR_UNMAPPED_TOO_LARGE', path, 'O valor externo excede o limite de retenção segura e não foi armazenado.'));
    return;
  }
  unmapped.push({ path, rawJson });
  budget.bytes += rawBytes;
  warnings.push(issue('FULTIMATOR_FIELD_UNMAPPED', path, 'Campo externo preservado sem interpretação mecânica.'));
}

function parseTraits(value: unknown): Monster['traits'] {
  let entries: string[];
  if (typeof value === 'string') entries = value.split(',').map((entry) => entry.trim()).filter(Boolean);
  else if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) entries = value.map((entry) => entry.trim()).filter(Boolean);
  else throw new Error('FULTIMATOR_FIELD_INVALID: /traits');
  return entries.map((name) => ({ name, text: null }));
}

function mapAffinities(value: unknown, unmapped: UnmappedSourceValue[], warnings: ValidationIssue[], budget: { bytes: number }): Monster['affinities'] {
  const affinities = { ...defaultAffinities };
  if (value === undefined || value === null) return affinities;
  if (!isRecord(value)) throw new Error('FULTIMATOR_FIELD_INVALID: /affinities');
  const sourceKeys = Object.keys(value).sort((left, right) => Number(left.trim().toLocaleLowerCase('en-US') === 'wind') - Number(right.trim().toLocaleLowerCase('en-US') === 'wind'));
  const seen = new Map<string, string>();
  for (const key of sourceKeys) {
    const entry = value[key];
    const normalizedKey = key.trim().toLocaleLowerCase('en-US');
    const mappedKey = normalizedKey === 'wind' ? 'air' : normalizedKey;
    if (!affinityKeys.includes(mappedKey as typeof affinityKeys[number])) {
      addUnmapped(`/affinities/${key}`, entry, unmapped, warnings, budget);
      continue;
    }
    if (entry === null || entry === '' || entry === false) continue;
    const state = typeof entry === 'string' ? fultimatorAffinityStates[entry.trim().toLocaleLowerCase('en-US')] : undefined;
    if (state) {
      const previous = seen.get(mappedKey);
      if (previous && affinities[mappedKey as typeof affinityKeys[number]] !== state) {
        warnings.push(issue('FULTIMATOR_AFFINITY_CONFLICT', `/affinities/${key}`, `Afinidades externas conflitantes em ${previous} e ${key}; o valor de ${key} prevalece.`));
        addUnmapped(`/affinities/${previous}`, value[previous], unmapped, warnings, budget);
      }
      affinities[mappedKey as typeof affinityKeys[number]] = state;
      seen.set(mappedKey, key);
    }
    else addUnmapped(`/affinities/${key}`, entry, unmapped, warnings, budget);
  }
  return affinities;
}

function mapImmunities(value: unknown, unmapped: UnmappedSourceValue[], warnings: ValidationIssue[], budget: { bytes: number }): NonNullable<Monster['conditionImmunities']> {
  const conditionImmunities: NonNullable<Monster['conditionImmunities']> = [];
  if (value === undefined || value === null) return conditionImmunities;
  if (!isRecord(value)) throw new Error('FULTIMATOR_FIELD_INVALID: /immunities');
  for (const [key, enabled] of Object.entries(value)) {
    if (enabled === true && conditions.includes(key as typeof conditions[number])) conditionImmunities.push(key as typeof conditions[number]);
    else if (enabled === true || (enabled !== false && enabled !== null)) addUnmapped(`/immunities/${key}`, enabled, unmapped, warnings, budget);
  }
  return [...new Set(conditionImmunities)];
}

function mapEquipment(value: unknown, kind: 'armor' | 'weapon' | 'shield', path: string, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): Monster['equipment'][number] | null {
  if (value === undefined || value === null || value === '') return null;
  const name = sourceName(value);
  if (!name) {
    warnings.push(issue('FULTIMATOR_EQUIPMENT_UNMAPPED', path, 'O formato do equipamento não contém um nome reconhecível; foi preservado para revisão.'));
    addUnmapped(path, value, unmapped, warnings, budget);
    return null;
  }
  const itemCode = catalogReference(kind, name);
  const record = isRecord(value) ? value : null;
  if (record) {
    for (const key of Object.keys(record)) {
      const commonEquipmentKeys = ['name', 'itemName', 'weaponName', 'armorName'];
      const shieldEquipmentKeys = kind === 'shield' ? ['category', 'hands', 'cost'] : [];
      if (![...commonEquipmentKeys, ...shieldEquipmentKeys].includes(key)) {
        if (kind === 'shield' && ['def', 'defbonus', 'mdef', 'mdefbonus', 'init'].includes(key)) continue;
        if ((path === '/weapon' || path.endsWith('/weapon')) && key === 'damage') {
          const damage = record[key];
          const mappedDamage = typeof damage === 'number'
            ? Number.isSafeInteger(damage) && damage >= 0
            : typeof damage === 'string' && /^\d+$/.test(damage.trim()) && Number.isSafeInteger(Number(damage));
          if (mappedDamage) continue;
        }
        addUnmapped(`${path}/${key}`, record[key], unmapped, warnings, budget);
      }
    }
  }
  if (!itemCode) warnings.push(issue('FULTIMATOR_EQUIPMENT_CATALOG_UNKNOWN', path, 'Equipamento reconhecido pelo nome, sem correspondência comprovada no catálogo; foi importado como item sem vínculo.'));
  const categories: NonNullable<Monster['equipment'][number]['category']>[] = ['dagger', 'arcane', 'bow', 'firearm', 'throwing', 'sword', 'spear', 'brawling', 'flail', 'heavy'];
  const rawCategory = typeof record?.category === 'string' ? record.category.trim().toLocaleLowerCase('en-US') : '';
  const category = categories.find((candidate) => candidate === rawCategory) ?? null;
  const hands = record?.hands === 1 || record?.hands === 2 ? record.hands : null;
  const shieldStats = kind === 'shield' && !itemCode && record ? [
    ['defbonus', 'Bônus DEF'], ['mdefbonus', 'Bônus DEF.M'], ['def', 'DEF'], ['mdef', 'DEF.M'], ['init', 'Iniciativa'],
  ].flatMap(([key, label]) => record[key] === undefined ? [] : [`${label}: ${String(record[key])}`]).join('; ') : '';
  const cost = Number.isSafeInteger(record?.cost) && (record?.cost as number) >= 0 ? record?.cost as number : null;
  return { kind, itemCode, name, category, hands, notes: shieldStats || null, ...(cost !== null ? { price: cost } : {}) };
}

function deriveAttackTargetDefense(candidate: Record<string, unknown>, isBasicAttack: boolean): { targetDefense: 'defense' | 'magicDefense' | null; statedTarget: 'defense' | 'magicDefense' | null; ambiguous: boolean } {
  const text = [candidate.text, candidate.description, ...(Array.isArray(candidate.special) ? candidate.special : [])]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US');
  const negatedTarget = /\b(?:does not|doesn['’]t|do not|don['’]t|did not|didn['’]t|never)\s+(?:specifically\s+)?(?:target|targets|targeting)\s+(?:the\s+)?(?:magic\s+)?defense\b|\b(?:nao|nunca)\s+(?:tem como alvo|tem por alvo|atinge|atingir|mira|testa contra|teste contra)\s+(?:a\s+)?(?:defesa magica|defesa)\b/.test(text);
  const magicTarget = /\b(?:targets?|targeting)\s+(?:the\s+)?magic\s+defense\b|\b(?:tem como alvo|alvo|atinge|atingir|testa contra|teste contra)\s+(?:a\s+)?defesa magica\b/.test(text);
  const defenseTarget = /\b(?:targets?|targeting)\s+(?:the\s+)?defense\b|\b(?:tem como alvo|alvo|atinge|atingir|testa contra|teste contra)\s+(?:a\s+)?defesa\b(?!\s+magica)/.test(text);
  const mentionsMagicDefense = /\bmagic defense\b|\bdefesa magica\b/.test(text);
  if (negatedTarget) return { targetDefense: null, statedTarget: null, ambiguous: true };
  if ((magicTarget && defenseTarget) || (mentionsMagicDefense && !magicTarget && !defenseTarget)) return { targetDefense: null, statedTarget: null, ambiguous: true };
  if (magicTarget) return { targetDefense: 'magicDefense', statedTarget: 'magicDefense', ambiguous: false };
  if (defenseTarget) return { targetDefense: 'defense', statedTarget: 'defense', ambiguous: false };
  return { targetDefense: isBasicAttack ? 'defense' : null, statedTarget: null, ambiguous: false };
}

function mapAttackEntries(value: unknown, path: '/attacks' | '/weaponattacks', equipment: Monster['equipment'], warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): Monster['attacks'] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`FULTIMATOR_FIELD_INVALID: ${path}`);
  const result: Monster['attacks'] = [];
  for (const [index, candidate] of value.entries()) {
    const itemPath = `${path}/${index}`;
    if (!isRecord(candidate)) {
      addUnmapped(itemPath, candidate, unmapped, warnings, budget);
      continue;
    }
    const name = sourceName(candidate);
    const sourceWeapon = isRecord(candidate.weapon) ? candidate.weapon : null;
    const rawRange = candidate.range ?? sourceWeapon?.range;
    const normalizedRange = typeof rawRange === 'string' ? rawRange.trim().toLocaleLowerCase('en-US') : rawRange;
    const range = normalizedRange === 'distance' ? 'ranged' : normalizedRange === 'melee' || normalizedRange === 'ranged' ? normalizedRange : null;
    const rawDamageType = candidate.damageType ?? candidate.type ?? sourceWeapon?.type;
    const normalizedDamageType = typeof rawDamageType === 'string' ? rawDamageType.trim().toLocaleLowerCase('en-US') : rawDamageType;
    const mappedDamageType = normalizedDamageType === 'wind' ? 'air' : normalizedDamageType;
    const damageType = typeof mappedDamageType === 'string' && damageTypes.includes(mappedDamageType as typeof damageTypes[number]) ? mappedDamageType as typeof damageTypes[number] : null;
    const explicitTarget = candidate.targetDefense;
    const explicitTargetValid = explicitTarget === 'defense' || explicitTarget === 'magicDefense' || explicitTarget === 'none';
    const isBasicAttack = candidate.itemType === 'basic' || (candidate.itemType === undefined && (path === '/attacks' || path === '/weaponattacks'));
    const derivedTarget = deriveAttackTargetDefense(candidate, isBasicAttack);
    const targetDefense = explicitTargetValid ? explicitTarget : explicitTarget === undefined ? derivedTarget.targetDefense : null;
    if (explicitTarget !== undefined && !explicitTargetValid) {
      warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_UNKNOWN', `${itemPath}/targetDefense`, 'Defesa-alvo externa inválida; o valor foi preservado e o ataque não foi convertido.'));
    }
    if (derivedTarget.ambiguous) warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_AMBIGUOUS', `${itemPath}/targetDefense`, 'O texto não identifica de forma inequívoca a defesa-alvo; o ataque foi preservado para revisão.'));
    if (explicitTargetValid && derivedTarget.statedTarget && derivedTarget.statedTarget !== explicitTarget) warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_CONFLICT', `${itemPath}/targetDefense`, 'O campo estruturado prevaleceu, mas contradiz o texto explicativo.'));
    if (explicitTarget === undefined && targetDefense !== null) warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_DERIVED', `${itemPath}/targetDefense`, 'Defesa-alvo inferida pela regra de ataque básico ou por texto explícito.'));
    if (!name || !range || !targetDefense || !damageType) {
      warnings.push(issue('FULTIMATOR_ATTACK_UNMAPPED', itemPath, 'Ataque preservado sem conversão: alcance, alvo e dano precisam estar explícitos para evitar inferências.'));
      addUnmapped(itemPath, candidate, unmapped, warnings, budget);
      continue;
    }
    let condition: Monster['attacks'][number]['condition'] = null;
    if (candidate.condition !== undefined && candidate.condition !== null) {
      if (typeof candidate.condition === 'string' && conditions.includes(candidate.condition as typeof conditions[number])) condition = candidate.condition as typeof conditions[number];
      else addUnmapped(`${itemPath}/condition`, candidate.condition, unmapped, warnings, budget);
    }
    const textParts = [typeof candidate.text === 'string' ? candidate.text : typeof candidate.description === 'string' ? candidate.description : null];
    const rawExtraDamage = candidate.flatdmg;
    const extraDamage = typeof rawExtraDamage === 'number' ? rawExtraDamage : typeof rawExtraDamage === 'string' && /^\d+$/.test(rawExtraDamage.trim()) ? Number(rawExtraDamage) : null;
    if (rawExtraDamage !== undefined && (!Number.isSafeInteger(extraDamage) || extraDamage! < 0)) {
      addUnmapped(`${itemPath}/flatdmg`, rawExtraDamage, unmapped, warnings, budget);
    }
    if (Array.isArray(candidate.special)) candidate.special.forEach((item, specialIndex) => {
      if (typeof item === 'string') {
        if (item.trim()) textParts.push(item);
      } else addUnmapped(`${itemPath}/special/${specialIndex}`, item, unmapped, warnings, budget);
    });
    const text = textParts.filter((part): part is string => Boolean(part?.trim())).join('\n') || null;
    let weaponItemCode: string | null = null;
    if (path === '/weaponattacks') {
      const weaponName = sourceName(candidate.weapon);
      const linked = weaponName ? equipment.find((entry) => entry.kind === 'weapon' && normalizedName(entry.name) === normalizedName(weaponName)) : undefined;
      weaponItemCode = linked?.itemCode ?? null;
      if (candidate.weapon !== undefined && !linked) addUnmapped(`${itemPath}/weapon`, candidate.weapon, unmapped, warnings, budget);
    }
    const known = new Set(['name', 'itemName', 'weaponName', 'armorName', 'range', 'targetDefense', 'damageType', 'type', 'condition', 'text', 'description', 'weapon', 'flatdmg', 'flathit', 'extraDamage', 'special', 'itemType', 'attr1', 'attr2']);
    for (const key of Object.keys(candidate)) if (!known.has(key)) addUnmapped(`${itemPath}/${key}`, candidate[key], unmapped, warnings, budget);
    const rawWeaponDamage = sourceWeapon?.damage;
    const weaponDamage = typeof rawWeaponDamage === 'number' ? rawWeaponDamage : typeof rawWeaponDamage === 'string' && /^\d+$/.test(rawWeaponDamage.trim()) ? Number(rawWeaponDamage) : null;
    const damageFormula = sourceWeapon && Number.isSafeInteger(weaponDamage) && weaponDamage! >= 0
      ? `RA + ${weaponDamage! + (Number.isSafeInteger(extraDamage) && extraDamage! > 0 ? extraDamage! : 0)}` : undefined;
    result.push({ name, range, targetDefense, damageType, condition, text, ...(weaponItemCode ? { weaponItemCode } : {}), ...(Number.isSafeInteger(extraDamage) && extraDamage! > 0 ? { damageExtra: true } : {}), ...(damageFormula ? { damageFormula } : {}) });
  }
  return result;
}

function mapActions(value: unknown, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): NonNullable<Monster['actions']> {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('FULTIMATOR_FIELD_INVALID: /actions');
  const result: NonNullable<Monster['actions']> = [];
  for (const [index, candidate] of value.entries()) {
    const path = `/actions/${index}`;
    if (!isRecord(candidate) || typeof candidate.name !== 'string' || !candidate.name.trim()) {
      warnings.push(issue('FULTIMATOR_ACTION_UNMAPPED', path, 'Ação sem nome reconhecível foi preservada para revisão.'));
      addUnmapped(path, candidate, unmapped, warnings, budget);
      continue;
    }
    const text = typeof candidate.text === 'string' ? candidate.text : typeof candidate.description === 'string' ? candidate.description : typeof candidate.effect === 'string' ? candidate.effect : null;
    result.push({ name: candidate.name.trim(), text });
    for (const [key, item] of Object.entries(candidate)) {
      if (key === 'spCost') {
        warnings.push(issue('FULTIMATOR_SP_COST_UNRESOLVED', `${path}/${key}`, 'Custo de ação preservado; sua semântica não foi confirmada e não foi convertido em PM.'));
        addUnmapped(`${path}/${key}`, item, unmapped, warnings, budget);
      } else if (!['name', 'text', 'description', 'effect'].includes(key)) {
        addUnmapped(`${path}/${key}`, item, unmapped, warnings, budget);
      }
    }
  }
  return result;
}

function mapNamedEntries(value: unknown, path: string, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): NonNullable<Monster['actions']> {
  if (value === undefined || value === null) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.flatMap((candidate, index) => {
    const itemPath = `${path}/${index}`;
    if (!isRecord(candidate) || typeof candidate.name !== 'string' || !candidate.name.trim()) {
      addUnmapped(itemPath, candidate, unmapped, warnings, budget);
      return [];
    }
    const text = [candidate.effect, candidate.text, candidate.description]
      .filter((part): part is string => typeof part === 'string' && Boolean(part.trim())).join('\n') || null;
    for (const key of Object.keys(candidate)) if (!['name', 'effect', 'text', 'description'].includes(key)) addUnmapped(`${itemPath}/${key}`, candidate[key], unmapped, warnings, budget);
    return [{ name: candidate.name.trim(), text }];
  });
}

function mapSpells(value: unknown, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): NonNullable<Monster['spells']> {
  if (value === undefined || value === null) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.flatMap((candidate, index) => {
    const path = `/spells/${index}`;
    if (!isRecord(candidate) || typeof candidate.name !== 'string' || !candidate.name.trim()) {
      addUnmapped(path, candidate, unmapped, warnings, budget);
      return [];
    }
    const rawCost = candidate.mp;
    const parsedCost = typeof rawCost === 'string' && /^\d+$/.test(rawCost) ? Number(rawCost) : rawCost;
    const cost = typeof parsedCost === 'number' && Number.isSafeInteger(parsedCost) && parsedCost >= 0 ? parsedCost : null;
    const parts: string[] = [];
    if (typeof candidate.effect === 'string' && candidate.effect.trim()) parts.push(candidate.effect);
    if (Array.isArray(candidate.special)) candidate.special.forEach((part, specialIndex) => {
      if (typeof part === 'string') {
        if (part.trim()) parts.push(part);
      } else addUnmapped(`${path}/special/${specialIndex}`, part, unmapped, warnings, budget);
    });
    for (const [label, key] of [['Alvo', 'target'], ['Duração', 'duration'], ['Tipo', 'type'], ['Tipo de dano', 'damagetype'], ['Alcance', 'range'], ['Número máximo de alvos', 'maxTargets']] as const) {
      const field = candidate[key];
      if (typeof field === 'string' && field.trim()) parts.push(`${label}: ${field}`);
      else if (key === 'maxTargets' && typeof field === 'number') parts.push(`${label}: ${field}`);
    }
    if (typeof candidate.attr1 === 'string' || typeof candidate.attr2 === 'string') parts.push(`Atributos: ${String(candidate.attr1 ?? '?')} + ${String(candidate.attr2 ?? '?')}`);
    for (const key of Object.keys(candidate)) if (!['name', 'mp', 'effect', 'special', 'target', 'duration', 'type', 'damagetype', 'maxTargets', 'attr1', 'attr2', 'itemType', 'range'].includes(key)) addUnmapped(`${path}/${key}`, candidate[key], unmapped, warnings, budget);
    if (rawCost !== undefined && cost === null) {
      warnings.push(issue('FULTIMATOR_SPELL_COST_UNRESOLVED', `${path}/mp`, 'Custo externo fora do intervalo inteiro seguro; preservado para revisão.'));
      addUnmapped(`${path}/mp`, rawCost, unmapped, warnings, budget);
      if (typeof rawCost === 'string' && rawCost.trim()) parts.push(`Custo de origem (não convertido): ${rawCost}`);
    }
    return [{ name: candidate.name.trim(), cost: { kind: 'fixed' as const, value: cost }, text: parts.join('\n') || null, offensive: candidate.type === 'offensive' }];
  });
}

function mapPhases(value: unknown, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): Monster['phases'] {
  if (value === undefined || value === null || value === '' || value === '1' || value === 1) return [{ name: 'Fase única', trigger: null, changes: null, text: null }];
  if (Array.isArray(value)) {
    const phases: Monster['phases'] = [];
    for (const [index, phase] of value.entries()) {
      if (!isRecord(phase) || typeof phase.name !== 'string') {
        addUnmapped(`/phases/${index}`, phase, unmapped, warnings, budget);
        continue;
      }
      phases.push({ name: phase.name, trigger: typeof phase.trigger === 'string' ? phase.trigger : null, changes: typeof phase.changes === 'string' ? phase.changes : null, text: typeof phase.text === 'string' ? phase.text : null });
    }
    if (phases.length > 0) return phases;
  }
  warnings.push(issue('FULTIMATOR_PHASES_UNRESOLVED', '/phases', 'O formato de fases não foi reconhecido; foi mantida uma fase única sem inventar alterações.'));
  addUnmapped('/phases', value, unmapped, warnings, budget);
  return [{ name: 'Fase única', trigger: null, changes: null, text: null }];
}

function mappedDocument(source: JsonRecord, context: Parameters<ExternalImporter<Monster>['import']>[1]): ImportReport {
  const warnings: ValidationIssue[] = [];
  const infos: ValidationIssue[] = [];
  const unmapped: UnmappedSourceValue[] = [];
  const budget = { bytes: 0 };
  const name = typeof source.name === 'string' ? source.name.trim() : '';
  if (!name || name.length > 200) throw new Error('FULTIMATOR_FIELD_INVALID: /name');
  const level = parseInteger(source.lvl, '/lvl', 5, 60);
  let importedDefenseBonus: NonNullable<Monster['bonuses']>['defense'] | undefined;
  let importedExtraInitiative = 0;
  const speciesMap: Record<string, Monster['species']> = { construct: 'construct', demon: 'demon', elemental: 'elemental', beast: 'beast', humanoid: 'humanoid', monster: 'monster', undead: 'undead', plant: 'plant' };
  const speciesKey = typeof source.species === 'string' ? source.species.trim().toLocaleLowerCase('en-US') : '';
  const species = speciesMap[speciesKey];
  if (!species) throw new Error('FULTIMATOR_ENUM_UNKNOWN: /species');
  const rankText = typeof source.rank === 'string' ? source.rank.trim().toLocaleLowerCase('en-US') : source.rank;
  const championRank = typeof rankText === 'string' ? /^champion([1-9]\d*)$/.exec(rankText) : null;
  const rank = championRank ? 'champion' : rankText === undefined || rankText === '' ? 'soldier' : enumValue(rankText, ['soldier', 'elite', 'champion'] as const, '/rank');
  const villainText = typeof source.villain === 'string' ? source.villain.trim().toLocaleLowerCase('en-US') : source.villain;
  const villain = villainText === undefined || villainText === '' ? 'none' : enumValue(villainText, ['none', 'minor', 'major', 'supreme'] as const, '/villain');
  let soldiersEquivalent: number | undefined;
  if (rank === 'champion') {
    if (championRank) {
      soldiersEquivalent = parseInteger(Number(championRank[1]), '/rank', 1, 9999);
      if (source.soldiersEquivalent !== undefined
        && parseInteger(source.soldiersEquivalent, '/soldiersEquivalent', 1, 9999) !== soldiersEquivalent) {
        throw new Error('FULTIMATOR_FIELD_CONFLICT: /rank/soldiersEquivalent');
      }
    } else {
      const rawCount = source.soldiersEquivalent;
      if (rawCount === undefined) throw new Error('FULTIMATOR_FIELD_REQUIRED: /soldiersEquivalent');
      soldiersEquivalent = parseInteger(rawCount, '/soldiersEquivalent', 1, 9999);
    }
  } else if (source.soldiersEquivalent !== undefined) {
    warnings.push(issue('FULTIMATOR_FIELD_UNMAPPED', '/soldiersEquivalent', 'Campo externo não aplicável à patente reconhecida; preservado sem interpretação.'));
    addUnmapped('/soldiersEquivalent', source.soldiersEquivalent, unmapped, warnings, budget);
  }
  if (!isRecord(source.attributes)) throw new Error('FULTIMATOR_FIELD_INVALID: /attributes');
  const attributes = {
    might: parseDie(source.attributes.might, '/attributes/might'),
    dexterity: parseDie(source.attributes.dexterity, '/attributes/dexterity'),
    insight: parseDie(source.attributes.insight, '/attributes/insight'),
    will: parseDie(source.attributes.will, '/attributes/will'),
  };

  const traits = parseTraits(source.traits);
  const traitSummary = traits.map(({ name }) => name).join(', ');
  const affinities = mapAffinities(source.affinities, unmapped, warnings, budget);
  const conditionImmunities = mapImmunities(source.immunities, unmapped, warnings, budget);
  const equipment: Monster['equipment'] = [];
  const armor = mapEquipment(source.armor, 'armor', '/armor', warnings, unmapped, budget);
  const shield = mapEquipment(source.shield, 'shield', '/shield', warnings, unmapped, budget);
  const weapon = mapEquipment(source.weapon, 'weapon', '/weapon', warnings, unmapped, budget);
  if (armor) equipment.push(armor);
  if (shield) equipment.push(shield);
  if (weapon) equipment.push(weapon);
  if (Array.isArray(source.weaponattacks)) {
    for (const [index, attack] of source.weaponattacks.entries()) {
      if (!isRecord(attack) || !sourceName(attack.weapon)) continue;
      if (equipment.some((entry) => entry.kind === 'weapon' && normalizedName(entry.name) === normalizedName(sourceName(attack.weapon)!))) continue;
      const nestedWeapon = mapEquipment(attack.weapon, 'weapon', `/weaponattacks/${index}/weapon`, warnings, unmapped, budget);
      if (nestedWeapon) equipment.push(nestedWeapon);
    }
  }
  const attacks = [
    ...mapAttackEntries(source.attacks, '/attacks', equipment, warnings, unmapped, budget),
    ...mapAttackEntries(source.weaponattacks, '/weaponattacks', equipment, warnings, unmapped, budget),
  ];
  const actions = [
    ...mapActions(source.actions, warnings, unmapped, budget),
    ...mapNamedEntries(source.special, '/special', warnings, unmapped, budget),
  ];
  const phases = mapPhases(source.phases, warnings, unmapped, budget);
  const spells = mapSpells(source.spells, warnings, unmapped, budget);
  const sourceNotes = mapNamedEntries(source.notes, '/notes', warnings, unmapped, budget)
    .map(({ name, text }) => [name, text].filter(Boolean).join(': ')).filter(Boolean).join('\n');

  if (source.description !== undefined && typeof source.description !== 'string') throw new Error('FULTIMATOR_FIELD_INVALID: /description');
  if (source.imgurl !== undefined && typeof source.imgurl !== 'string') throw new Error('FULTIMATOR_FIELD_INVALID: /imgurl');
  const embeddedImage = parseEmbeddedImage(source.imgurl);
  if (embeddedImage.issue) warnings.push(embeddedImage.issue);
  const description = typeof source.description === 'string' ? source.description : undefined;
  const language = typeof source.language === 'string' && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(source.language) ? source.language : undefined;
  if (source.language !== undefined && !language) warnings.push(issue('FULTIMATOR_LANGUAGE_UNRESOLVED', '/language', 'Idioma externo inválido; valor não importado.'));
  for (const field of ['published', 'publishedAt'] as const) if (source[field] !== undefined) infos.push(issue('FULTIMATOR_PLATFORM_FIELD_IGNORED', `/${field}`, 'Metadado de publicação externa não importado para o documento ou pacote portátil.', 'info'));
  for (const field of ['uid', 'id', 'createdBy'] as const) if (source[field] !== undefined) warnings.push(issue('FULTIMATOR_SENSITIVE_FIELD_REMOVED', `/${field}`, 'Identificador externo ou dado pessoal removido; não foi armazenado.'));
  if (source.searchString !== undefined) infos.push(issue('FULTIMATOR_PLATFORM_FIELD_IGNORED', '/searchString', 'Índice externo não importado; será recalculado pela BMD.', 'info'));
  if (typeof source.imgurl === 'string' && source.imgurl.trim() && !source.imgurl.startsWith('data:')) infos.push(issue('FULTIMATOR_REMOTE_IMAGE_IGNORED', '/imgurl', 'A imagem remota não foi buscada; selecione uma imagem local após a prévia.', 'info'));
    if (source.extra !== undefined) {
    if (isRecord(source.extra)) {
      const handledKeys = new Set<string>();
      for (const key of ['hp', 'mp'] as const) {
        const value = source.extra[key];
        if (value === undefined) continue;
        if (powerIncrementCount(value) !== null) handledKeys.add(key);
        else {
          warnings.push(issue('FULTIMATOR_EXTRA_UNRESOLVED', `/extra/${key}`, 'O valor deve ser um múltiplo de 10 para corresponder aos incrementos de PV ou PM.'));
          addUnmapped(`/extra/${key}`, value, unmapped, warnings, budget);
          handledKeys.add(key);
        }
      }
      if (source.extra.extrainit !== undefined) {
        const value = nonNegativeInteger(source.extra.extrainit);
        if (value !== null) {
          importedExtraInitiative = value;
          handledKeys.add('extrainit');
        } else {
          warnings.push(issue('FULTIMATOR_EXTRA_UNRESOLVED', '/extra/extrainit', 'O incremento de iniciativa precisa ser um inteiro não negativo.'));
          addUnmapped('/extra/extrainit', source.extra.extrainit, unmapped, warnings, budget);
          handledKeys.add('extrainit');
        }
      }
      const rawDef = source.extra.def;
      const rawMagicDef = source.extra.mDef;
      const def = rawDef === undefined ? 0 : nonNegativeInteger(rawDef);
      const magicDef = rawMagicDef === undefined ? 0 : nonNegativeInteger(rawMagicDef);
      const defensePair = `${def}/${magicDef}`;
      if ((rawDef !== undefined || rawMagicDef !== undefined) && ['0/0', '1/2', '2/1', '3/3', '2/4', '4/2'].includes(defensePair)) {
        importedDefenseBonus = defensePair as NonNullable<Monster['bonuses']>['defense'];
      } else if (rawDef !== undefined || rawMagicDef !== undefined) {
        warnings.push(issue('FULTIMATOR_EXTRA_UNRESOLVED', '/extra', 'Incremento de DEF / DEF M não corresponde a uma opção disponível; valores preservados para revisão.'));
        if (rawDef !== undefined) addUnmapped('/extra/def', rawDef, unmapped, warnings, budget);
        if (rawMagicDef !== undefined) addUnmapped('/extra/mDef', rawMagicDef, unmapped, warnings, budget);
      }
      for (const key of Object.keys(source.extra)) {
        const path = `/extra/${key}`;
        if (handledKeys.has(key)) continue;
        if ((key === 'def' || key === 'mDef') && importedDefenseBonus) continue;
        if ((key === 'def' || key === 'mDef') && (rawDef !== undefined || rawMagicDef !== undefined)) continue;
        warnings.push(issue('FULTIMATOR_EXTRA_UNRESOLVED', path, 'Ajuste externo preservado sem aplicação aos cálculos.'));
        addUnmapped(path, source.extra[key], unmapped, warnings, budget);
      }
    } else {
      warnings.push(issue('FULTIMATOR_EXTRA_UNRESOLVED', '/extra', 'Formato de extra não reconhecido; conteúdo preservado sem aplicação aos cálculos.'));
      addUnmapped('/extra', source.extra, unmapped, warnings, budget);
    }
  }
  for (const key of Object.keys(source)) {
    if (!mappedTopLevel.has(key)) {
      const path = `/${key}`;
      if (safeKey(key)) {
        warnings.push(issue('FULTIMATOR_FIELD_UNKNOWN', path, 'Campo externo não reconhecido; requer revisão antes de qualquer retenção.'));
        addUnmapped(path, source[key], unmapped, warnings, budget);
      } else {
        warnings.push(issue('FULTIMATOR_SENSITIVE_FIELD_REMOVED', path, 'Campo potencialmente pessoal ou credencial removido; não foi armazenado.'));
      }
    }
  }

  const template = structuredClone(validMonster) as Monster;
  const document: Monster = {
    ...template,
    id: context.monsterId,
    libraryId: context.libraryId,
    systemCode: 'fabula_ultima',
    schemaKey: 'fabula_ultima.monster',
    schemaVersion: 1,
    name,
    status: 'active',
    image: null,
    contentHash: '0'.repeat(64),
    createdAt: context.now,
    updatedAt: context.now,
    species,
    level,
    rank: rank === 'champion' ? { kind: rank, soldiersEquivalent: soldiersEquivalent! } : { kind: rank },
    villain: { kind: villain },
    attributes,
    affinities,
    conditionImmunities,
    equipment,
    attacks,
    traits: [],
    actions,
    spells,
    phases,
    notes: sourceNotes,
    sources: [{ title: 'Fultimator (JSON externo)', page: null, notes: null }],
    ...(importedDefenseBonus || importedExtraInitiative > 0 ? { bonuses: { defense: importedDefenseBonus ?? template.bonuses?.defense ?? '0/0', initiative: template.bonuses?.initiative ?? false, precision: template.bonuses?.precision ?? false, magic: template.bonuses?.magic ?? false, extraInitiative: importedExtraInitiative } } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(traitSummary ? { traitSummary } : {}),
    ...(language !== undefined ? { sourceLocale: language } : {}),
    sourceMetadata: { sourceFormat: 'fultimator-json', adapterVersion: fultimatorAdapterVersion, unmapped },
  };
  return { monsters: [document], imageDataUrls: [embeddedImage.dataUrl], warnings, infos };
}

export function importFultimatorJsonV1(source: ExternalImportSource, context: Parameters<ExternalImporter<Monster>['import']>[1]): ImportReport {
  return mappedDocument(parseSource(source), context);
}

export const fultimatorJsonV1Importer: ExternalImporter<MonsterV2> = {
  descriptor: {
    id: fultimatorImporterId,
    displayName: 'Importar JSON do Fultimator',
    fileExtensions: ['.json'],
    mediaTypes: ['application/json'],
    maxFileBytes: maxSourceBytes,
  },
  import(source, context) {
    const report = importFultimatorJsonV1(source, context);
    const counts = extraPowerCounts(parseSource(source).extra);
    return {
      ...report,
      monsters: report.monsters.map((document) => {
        const migrated = migrateFabulaUltimaDocument(document, 1);
        const sourceAttacks = parseSource(source);
        const basicAttacks = Array.isArray(sourceAttacks.attacks) ? sourceAttacks.attacks : [];
        migrated.attacks = migrated.attacks.map((attack, index) => {
          const candidate = basicAttacks[index];
          if (!isRecord(candidate)) return attack;
          const pair = [candidate.attr1, candidate.attr2];
          const valid = pair.length === 2 && pair.every((attribute) => ['might', 'dexterity', 'insight', 'will'].includes(String(attribute)));
          return valid ? { ...attack, testAttributes: pair as ('might' | 'dexterity' | 'insight' | 'will')[] } : attack;
        });
        const baseDamage = migrated.level >= 40 ? 15 : migrated.level >= 20 ? 10 : 5;
        migrated.attacks = migrated.attacks.map((attack) => attack.weaponItemCode ? attack : { ...attack, damageFormula: `RA + ${baseDamage}` });
        migrated.powers = [
          ...Array.from({ length: counts.hp }, () => ({ name: 'Mais Pontos de Vida', text: '+10 PV máximos.', budgetCost: 1 })),
          ...Array.from({ length: counts.mp }, () => ({ name: 'Conjurador (+10 PM)', text: '+10 PM máximos e um feitiço aprendido.', budgetCost: 1 })),
        ];
        return migrated;
      }),
    };
  },
};
