import type { ExternalImportResult, ExternalImporter, ExternalImportSource, ValidationIssue } from '../../../src/core/systems/system-module';
import { parseStrictJson } from '../../../src/core/systems/strict-json';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';
import validMonster from '../fixtures/valid-monster.json';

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
type UnmappedSourceValue = NonNullable<Monster['sourceMetadata']>['unmapped'][number];
type ImportReport = ExternalImportResult<Monster>;

const mappedTopLevel = new Set([
  'dataType', 'name', 'lvl', 'species', 'rank', 'villain', 'soldiersEquivalent', 'traits', 'attributes', 'affinities', 'immunities',
  'armor', 'weapon', 'weaponattacks', 'attacks', 'actions', 'spells', 'phases', 'language', 'description', 'imgurl',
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
  return !privateKeyNames.has(normalized)
    && !/(?:password|passwd|passphrase|secret|credential|token|apikey|authorization|cookie|session|email|phone|mobile|telephone|address|birth(?:date|place)|placeofbirth|dateofbirth|socialsecurity|passport|tax(?:id|number|payer)|nationalid|governmentid|driverslicense|licenseid|nationalinsurance|nino|sin|ssn|cpf|cnpj|residentpermit|voterid|creditcard|paymentcard)/.test(normalized)
    && !/(?:user|account|owner|author|creator|modifier|contact|emergencycontact|nextofkin|person|customer|profile|identity)(?:id|name|email|phone|phonenumber|address|profile|contact|info|details)?$/.test(normalized);
}

function shouldRetainUnmapped(path: string): boolean {
  return /^\/extra\/(?:init|precision|hp|def|mDef)$/i.test(path)
    || path === '/weapon/damage'
    || /^\/actions\/\d+\/spCost$/.test(path)
    || path === '/spells'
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

function parseInteger(value: unknown, path: string, min: number, max: number): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`FULTIMATOR_FIELD_INVALID: ${path}`);
  return number;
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

function catalogReference(kind: 'armor' | 'weapon', name: string): string | null {
  const normalized = normalizedName(name);
  return equipmentNames.find((item) => item.kind === kind && item.aliases.some((alias) => normalizedName(alias) === normalized))?.code ?? null;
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

function parseTraits(value: unknown, warnings: ValidationIssue[]): Monster['traits'] {
  let entries: string[];
  if (typeof value === 'string') entries = value.split(',').map((entry) => entry.trim()).filter(Boolean);
  else if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) entries = value.map((entry) => entry.trim()).filter(Boolean);
  else throw new Error('FULTIMATOR_FIELD_INVALID: /traits');
  if (entries.length === 3) warnings.push(issue('FULTIMATOR_TRAIT_COUNT_REVIEW', '/traits', 'A amostra contém três Traços; confira a quantidade conforme as regras da mesa.', 'warning'));
  return entries.map((name) => ({ name, text: null }));
}

function mapAffinities(value: unknown, unmapped: UnmappedSourceValue[], warnings: ValidationIssue[], budget: { bytes: number }): Monster['affinities'] {
  const affinities = { ...defaultAffinities };
  if (value === undefined || value === null) return affinities;
  if (!isRecord(value)) throw new Error('FULTIMATOR_FIELD_INVALID: /affinities');
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (!affinityKeys.includes(key as typeof affinityKeys[number])) {
      addUnmapped(`/affinities/${key}`, entry, unmapped, warnings, budget);
      continue;
    }
    if (entry === null || entry === '' || entry === false) continue;
    if (entry === 'rs') affinities[key as typeof affinityKeys[number]] = 'resistant';
    else addUnmapped(`/affinities/${key}`, entry, unmapped, warnings, budget);
  }
  return affinities;
}

function mapImmunities(value: unknown, unmapped: UnmappedSourceValue[], warnings: ValidationIssue[], budget: { bytes: number }): NonNullable<Monster['conditionImmunities']> {
  const conditions: NonNullable<Monster['conditionImmunities']> = [];
  if (value === undefined || value === null) return conditions;
  if (!isRecord(value)) throw new Error('FULTIMATOR_FIELD_INVALID: /immunities');
  for (const [key, enabled] of Object.entries(value)) {
    if (enabled === true && key === 'shaken') conditions.push('shaken');
    else if (enabled === true || (enabled !== false && enabled !== null)) addUnmapped(`/immunities/${key}`, enabled, unmapped, warnings, budget);
  }
  return [...new Set(conditions)];
}

function mapEquipment(value: unknown, kind: 'armor' | 'weapon', path: string, warnings: ValidationIssue[], unmapped: UnmappedSourceValue[], budget: { bytes: number }): Monster['equipment'][number] | null {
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
      if (!['name', 'itemName', 'weaponName', 'armorName'].includes(key)) {
        if ((path === '/weapon' || path.endsWith('/weapon')) && key === 'damage') warnings.push(issue('FULTIMATOR_WEAPON_DAMAGE_UNRESOLVED', `${path}/${key}`, 'O valor de dano foi preservado sem somar bônus de nível.'));
        addUnmapped(`${path}/${key}`, record[key], unmapped, warnings, budget);
      }
    }
  }
  if (!itemCode) warnings.push(issue('FULTIMATOR_EQUIPMENT_CATALOG_UNKNOWN', path, 'Equipamento reconhecido pelo nome, sem correspondência comprovada no catálogo; foi importado como item sem vínculo.'));
  const categories: NonNullable<Monster['equipment'][number]['category']>[] = ['dagger', 'arcane', 'bow', 'firearm', 'throwing', 'sword', 'spear', 'brawling', 'flail', 'heavy'];
  const rawCategory = typeof record?.category === 'string' ? record.category.trim().toLocaleLowerCase('en-US') : '';
  const category = categories.find((candidate) => candidate === rawCategory) ?? null;
  const hands = record?.hands === 1 || record?.hands === 2 ? record.hands : null;
  return { kind, itemCode, name, category, hands, notes: null };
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
    const range = rawRange === 'melee' || rawRange === 'ranged' ? rawRange : null;
    const rawDamageType = candidate.damageType ?? candidate.type ?? sourceWeapon?.type;
    const damageType = typeof rawDamageType === 'string' && damageTypes.includes(rawDamageType as typeof damageTypes[number]) ? rawDamageType as typeof damageTypes[number] : null;
    const explicitTarget = candidate.targetDefense;
    const explicitTargetValid = explicitTarget === 'defense' || explicitTarget === 'magicDefense' || explicitTarget === 'none';
    const targetDefense = explicitTargetValid
      ? explicitTarget : explicitTarget === undefined && damageType === 'physical' ? 'defense' : null;
    if (explicitTarget !== undefined && !explicitTargetValid) {
      warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_UNKNOWN', `${itemPath}/targetDefense`, 'Defesa-alvo externa inválida; o valor foi preservado e o ataque não foi convertido.'));
    }
    if (explicitTarget === undefined && targetDefense !== null) warnings.push(issue('FULTIMATOR_TARGET_DEFENSE_DERIVED', `${itemPath}/targetDefense`, 'Defesa-alvo preenchida como Defesa a partir do tipo físico do ataque.'));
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
    const text = typeof candidate.text === 'string' ? candidate.text : typeof candidate.description === 'string' ? candidate.description : null;
    let weaponItemCode: string | null = null;
    if (path === '/weaponattacks') {
      const weaponName = sourceName(candidate.weapon);
      const linked = weaponName ? equipment.find((entry) => entry.kind === 'weapon' && normalizedName(entry.name) === normalizedName(weaponName)) : undefined;
      weaponItemCode = linked?.itemCode ?? null;
      if (candidate.weapon !== undefined && !linked) addUnmapped(`${itemPath}/weapon`, candidate.weapon, unmapped, warnings, budget);
    }
    const known = new Set(['name', 'itemName', 'weaponName', 'armorName', 'range', 'targetDefense', 'damageType', 'type', 'condition', 'text', 'description', 'weapon']);
    for (const key of Object.keys(candidate)) if (!known.has(key)) addUnmapped(`${itemPath}/${key}`, candidate[key], unmapped, warnings, budget);
    result.push({ name, range, targetDefense, damageType, condition, text, ...(weaponItemCode ? { weaponItemCode } : {}) });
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
  const speciesMap: Record<string, Monster['species']> = { construct: 'construct', demon: 'demon', elemental: 'elemental', beast: 'beast', humanoid: 'humanoid', monster: 'monster', undead: 'undead', plant: 'plant' };
  const speciesKey = typeof source.species === 'string' ? source.species.trim().toLocaleLowerCase('en-US') : '';
  const species = speciesMap[speciesKey];
  if (!species) throw new Error('FULTIMATOR_ENUM_UNKNOWN: /species');
  const rankText = typeof source.rank === 'string' ? source.rank.trim().toLocaleLowerCase('en-US') : source.rank;
  const championRank = typeof rankText === 'string' ? /^champion([1-9]\d*)$/.exec(rankText) : null;
  const rank = championRank ? 'champion' : enumValue(rankText, ['soldier', 'elite', 'champion'] as const, '/rank');
  const villain = source.villain === undefined ? 'none' : enumValue(source.villain, ['none', 'minor', 'major', 'supreme'] as const, '/villain');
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

  const traits = parseTraits(source.traits, warnings);
  const affinities = mapAffinities(source.affinities, unmapped, warnings, budget);
  const conditionImmunities = mapImmunities(source.immunities, unmapped, warnings, budget);
  const equipment: Monster['equipment'] = [];
  const armor = mapEquipment(source.armor, 'armor', '/armor', warnings, unmapped, budget);
  const weapon = mapEquipment(source.weapon, 'weapon', '/weapon', warnings, unmapped, budget);
  if (armor) equipment.push(armor);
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
  const actions = mapActions(source.actions, warnings, unmapped, budget);
  const phases = mapPhases(source.phases, warnings, unmapped, budget);
  if (source.spells !== undefined) {
    warnings.push(issue('FULTIMATOR_SPELLS_UNRESOLVED', '/spells', 'Feitiços externos preservados como dados de origem; sua estrutura e semântica não foram confirmadas e não alimentam mecânicas.'));
    addUnmapped('/spells', source.spells, unmapped, warnings, budget);
  }

  if (source.description !== undefined && typeof source.description !== 'string') throw new Error('FULTIMATOR_FIELD_INVALID: /description');
  if (source.imgurl !== undefined && typeof source.imgurl !== 'string') throw new Error('FULTIMATOR_FIELD_INVALID: /imgurl');
  const description = typeof source.description === 'string' ? source.description : undefined;
  const language = typeof source.language === 'string' && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(source.language) ? source.language : undefined;
  if (source.language !== undefined && !language) warnings.push(issue('FULTIMATOR_LANGUAGE_UNRESOLVED', '/language', 'Idioma externo inválido; valor não importado.'));
  for (const field of ['published', 'publishedAt'] as const) if (source[field] !== undefined) infos.push(issue('FULTIMATOR_PLATFORM_FIELD_IGNORED', `/${field}`, 'Metadado de publicação externa não importado para o documento ou pacote portátil.', 'info'));
  for (const field of ['uid', 'id', 'createdBy'] as const) if (source[field] !== undefined) warnings.push(issue('FULTIMATOR_SENSITIVE_FIELD_REMOVED', `/${field}`, 'Identificador externo ou dado pessoal removido; não foi armazenado.'));
  if (source.searchString !== undefined) infos.push(issue('FULTIMATOR_PLATFORM_FIELD_IGNORED', '/searchString', 'Índice externo não importado; será recalculado pela BMD.', 'info'));
  if (typeof source.imgurl === 'string' && source.imgurl.trim()) infos.push(issue('FULTIMATOR_REMOTE_IMAGE_IGNORED', '/imgurl', 'A imagem remota não foi buscada; selecione uma imagem local após a prévia.', 'info'));
  if (source.extra !== undefined) {
    if (isRecord(source.extra)) {
      for (const key of Object.keys(source.extra)) {
        const path = `/extra/${key}`;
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
    traits,
    actions,
    spells: [],
    phases,
    notes: '',
    sources: [{ title: 'Fultimator (JSON externo)', page: null, notes: null }],
    ...(description !== undefined ? { description } : {}),
    ...(language !== undefined ? { sourceLocale: language } : {}),
    sourceMetadata: { sourceFormat: 'fultimator-json', adapterVersion: fultimatorAdapterVersion, unmapped },
  };
  return { monsters: [document], warnings, infos };
}

export function importFultimatorJsonV1(source: ExternalImportSource, context: Parameters<ExternalImporter<Monster>['import']>[1]): ImportReport {
  return mappedDocument(parseSource(source), context);
}

export const fultimatorJsonV1Importer: ExternalImporter<Monster> = {
  descriptor: {
    id: fultimatorImporterId,
    displayName: 'Importar JSON do Fultimator',
    fileExtensions: ['.json'],
    mediaTypes: ['application/json'],
    maxFileBytes: maxSourceBytes,
  },
  import: importFultimatorJsonV1,
};
