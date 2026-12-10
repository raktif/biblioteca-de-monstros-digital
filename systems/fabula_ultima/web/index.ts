import { createElement, useState } from 'react';
import './styles/fabula-ultima.css';
import { systemDescriptor as descriptor } from './system-descriptor.generated';
import fixture from '../fixtures/valid-monster.json';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import type { FabulaUltimaMonsterDomainV2 } from './generated/monster-v2';
import { validatePortableFormat2DataV1, validatePortableFormat2DataV2 } from './generated/validators';
import { validateFabulaUltima } from './validation';
export { calculateFabulaUltima } from './calculations';
export type { CalculationInput, CalculationNotice, Contribution, Origin } from './calculations';
import { FabulaUltimaEditor, FabulaUltimaViewer } from './PortableNotice';
import { affinityStates, ranks, species } from './vocabularies';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule } from '../../../src/core/systems/system-module';
import { fultimatorJsonV1Importer } from '../importers/fultimator-json-v1';
import { migrateFabulaUltimaDocument } from './migration';
import { calculateFabulaUltima } from './calculations';
import type { SystemViewerProps } from '../../../src/core/systems/system-module';

type Monster = FabulaUltimaMonsterDomainV2;

function FabulaUltimaV2Viewer(props: SystemViewerProps<Monster>) {
  const document = Number((props.record.document as { schemaVersion: number }).schemaVersion) === 1 ? migrateFabulaUltimaDocument(props.record.document, 1) : props.record.document;
  const available = calculateFabulaUltima(document).powerBudget.total;
  const used = document.powers.reduce((sum, power) => sum + power.budgetCost, 0);
  const reviewItems = document.legacyTraits;
  const structuredAttacks = document.attacks.filter((attack) => attack.testAttributes || attack.modifier !== null || attack.target || attack.damageFormula || attack.effect);
  const structuredSpells = document.spells.filter((spell) => spell.testAttribute || spell.target || spell.duration || spell.damageType || spell.effect);
  return createElement('div', null,
    createElement(FabulaUltimaViewer as any, { ...props, structuredPowers: document.powers, record: { ...props.record, document: { ...document, traits: document.traits, schemaVersion: 1 } } }),
    reviewItems.length ? createElement('section', { className: 'fu-rule-section', 'aria-label': 'Registros legados a revisar' },
      createElement('h3', null, 'Registros legados a revisar'),
      createElement('ul', null, ...reviewItems.map((item, index) => createElement('li', { key: `${item.name}-${index}` }, createElement('strong', null, item.name), item.text ? ` — ${item.text}` : '')))) : null,
    document.powers.length ? createElement('section', { className: 'fu-rule-section', 'aria-label': 'Poderes adquiridos' },
      createElement('h3', null, 'Poderes adquiridos'),
      createElement('p', null, `Disponíveis: ${available ?? 'a revisar'} · usados: ${used} · restantes: ${available === null ? 'a revisar' : available - used}`),
      createElement('ul', null, ...document.powers.map((power, index) => createElement('li', { key: `${power.name}-${index}` }, createElement('strong', null, power.name), ` · ${power.budgetCost} ponto(s)`, power.text ? ` — ${power.text}` : '')))) : null,
    structuredAttacks.length || structuredSpells.length ? createElement('section', { className: 'fu-rule-section', 'aria-label': 'Detalhes mecânicos estruturados' },
      createElement('h3', null, 'Detalhes mecânicos estruturados'),
      ...structuredAttacks.map((attack, index) => createElement('p', { key: `attack-${index}` }, `${attack.name}: teste ${attack.testAttributes?.join(' + ') ?? 'a revisar'} ${attack.modifier === null ? '' : `(${attack.modifier >= 0 ? '+' : ''}${attack.modifier})`}; alvo ${attack.target ?? 'a revisar'}; dano ${attack.damageFormula ?? 'a revisar'}; efeito ${attack.effect ?? 'a revisar'}`)),
      ...structuredSpells.map((spell, index) => createElement('p', { key: `spell-${index}` }, `${spell.name}: teste ${spell.testAttribute ?? 'a revisar'}; alvo ${spell.target ?? 'a revisar'}; duração ${spell.duration ?? 'a revisar'}; dano ${spell.damageType ?? 'a revisar'}; efeito ${spell.effect ?? 'a revisar'}`))) : null);
}

function FabulaUltimaV2Editor(props: import('../../../src/core/systems/system-module').SystemEditorProps<Monster>) {
  const currentDocument = props.initial ? Number((props.initial as { schemaVersion: number }).schemaVersion) === 1 ? migrateFabulaUltimaDocument(props.initial, 1) : props.initial : undefined;
  const [powers, setPowers] = useState<any[]>(() => structuredClone(currentDocument?.powers ?? []));
  const [attacks, setAttacks] = useState<any[]>(() => structuredClone(currentDocument?.attacks ?? []));
  const [spells, setSpells] = useState<any[]>(() => structuredClone(currentDocument?.spells ?? []));
  const available = currentDocument ? calculateFabulaUltima(currentDocument).powerBudget.total : null;
  const costsAreStructured = powers.every((power) => Number.isInteger(Number(power.budgetCost)) && Number(power.budgetCost) >= 1);
  const used = costsAreStructured ? powers.reduce((sum, power) => sum + Number(power.budgetCost), 0) : undefined;
  const updateRow = (setter: (rows: any[]) => void, rows: any[], index: number, key: string, value: unknown) => setter(rows.map((row, current) => current === index ? { ...row, [key]: value } : row));
  const initial = currentDocument ? (() => {
    const { powers: _powers, legacyTraits: _legacyTraits, ...current } = currentDocument;
    return {
    ...current,
    traits: [...currentDocument.traits, ...currentDocument.legacyTraits], schemaVersion: 1,
    attacks: currentDocument.attacks.map(({ testAttributes: _test, modifier: _modifier, target: _target, damageFormula: _formula, effect: _effect, ...attack }) => attack),
    spells: currentDocument.spells.map(({ testAttribute: _test, target: _target, duration: _duration, damageType: _damage, effect: _effect, ...spell }) => spell),
  }; })() : undefined;
  return createElement('div', { className: 'fu-v2-editor' },
    createElement(FabulaUltimaEditor as any, { ...props, initial, structuredPowerUsed: used, structuredPowerAvailable: available, structuredPowers: costsAreStructured ? powers : undefined, onSave: (document: FabulaUltimaMonsterDomainV1, image: string | null, remove: boolean) => props.onSave({ ...document,
      schemaVersion: 2, traits: [], legacyTraits: document.traits, powers,
      attacks: document.attacks.map((attack, index) => ({ ...attack, testAttributes: attacks[index]?.testAttributes ?? null, modifier: attacks[index]?.modifier ?? null, target: attacks[index]?.target ?? null, damageFormula: attacks[index]?.damageFormula ?? null, effect: attacks[index]?.effect ?? null })),
      spells: document.spells.map((spell, index) => ({ ...spell, testAttribute: spells[index]?.testAttribute ?? null, target: spells[index]?.target ?? null, duration: spells[index]?.duration ?? null, damageType: spells[index]?.damageType ?? null, effect: spells[index]?.effect ?? null })),
    } as unknown as Monster, image, remove) }),
    createElement('section', { className: 'fu-editor-section fu-v2-structured', 'aria-label': 'Poderes adquiridos' },
      createElement('h3', null, 'Poderes adquiridos'),
      createElement('p', null, `Disponíveis: ${available ?? 'a revisar'} · usados: ${used} · restantes: ${available === null ? 'a revisar' : available - used}`),
      ...powers.map((power, index) => createElement('fieldset', { key: `power-${index}` }, createElement('legend', null, `Poder ${index + 1}`),
        createElement('label', null, 'Nome', createElement('input', { value: power.name, onChange: (event: any) => updateRow(setPowers, powers, index, 'name', event.target.value) })),
        createElement('label', null, 'Custo de orçamento', createElement('input', { type: 'number', min: 1, value: power.budgetCost, onChange: (event: any) => updateRow(setPowers, powers, index, 'budgetCost', Number(event.target.value)) })),
        createElement('label', null, 'Descrição', createElement('textarea', { value: power.text ?? '', onChange: (event: any) => updateRow(setPowers, powers, index, 'text', event.target.value || null) })),
        createElement('button', { type: 'button', onClick: () => setPowers(powers.filter((_, row) => row !== index)) }, 'Remover poder'))),
      createElement('button', { type: 'button', onClick: () => setPowers([...powers, { name: '', text: null, budgetCost: 1 }]) }, 'Adicionar poder')),
    createElement('details', { className: 'fu-v2-structured' }, createElement('summary', null, 'Campos estruturados de ataques e feitiços'),
      ...attacks.map((attack, index) => createElement('fieldset', { key: `attack-${index}` }, createElement('legend', null, `Ataque: ${attack.name || index + 1}`),
        createElement('label', null, 'Par de atributos do teste', createElement('input', { value: attack.testAttributes?.join(', ') ?? '', placeholder: 'might, will', onChange: (event: any) => { const values = event.target.value.split(',').map((value: string) => value.trim()); const pair = values.length === 2 && values.every((value: string) => ['might', 'dexterity', 'insight', 'will'].includes(value)) ? values : null; updateRow(setAttacks, attacks, index, 'testAttributes', pair); } })),
        createElement('label', null, 'Modificador', createElement('input', { type: 'number', value: attack.modifier ?? '', onChange: (event: any) => updateRow(setAttacks, attacks, index, 'modifier', event.target.value === '' ? null : Number(event.target.value)) })),
        ...(['target', 'damageFormula', 'effect'] as const).map((key) => createElement('label', { key }, key === 'target' ? 'Alvo ou alcance' : key === 'damageFormula' ? 'Fórmula de dano (texto)' : 'Efeito', createElement('textarea', { value: attack[key] ?? '', onChange: (event: any) => updateRow(setAttacks, attacks, index, key, event.target.value || null) }))))),
      ...spells.map((spell, index) => createElement('fieldset', { key: `spell-${index}` }, createElement('legend', null, `Feitiço: ${spell.name || index + 1}`),
        createElement('label', null, 'Atributo do teste', createElement('select', { value: spell.testAttribute ?? '', onChange: (event: any) => updateRow(setSpells, spells, index, 'testAttribute', event.target.value || null) }, createElement('option', { value: '' }, 'Não informado'), ...['might', 'dexterity', 'insight', 'will'].map((value) => createElement('option', { key: value, value }, value)))),
        ...(['target', 'duration'] as const).map((key) => createElement('label', { key }, key === 'target' ? 'Alvo' : 'Duração', createElement('input', { value: spell[key] ?? '', onChange: (event: any) => updateRow(setSpells, spells, index, key, event.target.value || null) }))),
        createElement('label', null, 'Tipo de dano', createElement('select', { value: spell.damageType ?? '', onChange: (event: any) => updateRow(setSpells, spells, index, 'damageType', event.target.value || null) }, createElement('option', { value: '' }, 'Não informado'), ...['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison'].map((value) => createElement('option', { key: value, value }, value)))),
        createElement('label', null, 'Efeito', createElement('textarea', { value: spell.effect ?? '', onChange: (event: any) => updateRow(setSpells, spells, index, 'effect', event.target.value || null) }))))));
}

const portable: PortableCodec<Monster> = {
  exportMonster: (document, imagePath) => {
    const { id: _id, libraryId: _libraryId, systemCode: _systemCode, schemaKey: _schemaKey, schemaVersion: _schemaVersion,
      contentHash: _contentHash, createdAt: _createdAt, updatedAt: _updatedAt, rowVersion: _rowVersion, ...portableMonster } = document;
    const { name, status, image, ...data } = portableMonster;
    return { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: descriptor.code,
      schemaKey: descriptor.monster.schemaKey, schemaVersion: 2,
      monster: { name, status, image: image ? { path: imagePath, mediaType: image.mediaType, width: image.width, height: image.height } : null, data } };
  },
  importMonster: (value, context) => {
    const packageValue = value as { schemaVersion?: number; monster?: { name: string; status: 'active' | 'archived'; image: Monster['image']; data: Record<string, unknown> } };
    const monster = packageValue.monster!;
    const version = Number(packageValue.schemaVersion ?? 1);
    const migrated = migrateFabulaUltimaDocument({ ...monster.data, id: '11111111-1111-4111-8111-111111111111', libraryId: '22222222-2222-4222-8222-222222222222', systemCode: 'fabula_ultima' as const,
      schemaKey: 'fabula_ultima.monster' as const, schemaVersion: packageValue.schemaVersion ?? 1,
      name: monster.name, status: monster.status, image: null, contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, rowVersion: 1 }, version);
    return { ...migrated, id: context.monsterId, libraryId: context.libraryId, systemCode: 'fabula_ultima',
      schemaKey: 'fabula_ultima.monster', schemaVersion: 2,
      name: monster.name, status: monster.status, image: null,
      contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, rowVersion: 1 };
  },
  validatePortable: (value, formatVersion) => {
    const packageValue = value as { format?: unknown; formatVersion?: unknown; kind?: unknown; systemCode?: unknown; schemaKey?: unknown; schemaVersion?: unknown; monster?: { name?: unknown; status?: unknown; image?: unknown; data?: unknown } };
    const envelopeValid = formatVersion === 2 && packageValue?.format === 'biblioteca-de-monstros-digital.monster'
      && packageValue.formatVersion === 2 && packageValue.kind === 'monster' && packageValue.systemCode === descriptor.code
      && packageValue.schemaKey === descriptor.monster.schemaKey && [1, 2].includes(Number(packageValue.schemaVersion))
      && typeof packageValue.monster?.name === 'string' && ['active', 'archived'].includes(String(packageValue.monster.status))
      && (packageValue.monster.image === null || typeof packageValue.monster.image === 'object');
    const dataValid = Boolean(packageValue?.schemaVersion === 1 ? validatePortableFormat2DataV1(packageValue?.monster?.data) : packageValue?.schemaVersion === 2 && validatePortableFormat2DataV2(packageValue?.monster?.data));
    const issues = [];
    if (!envelopeValid) issues.push({ code: 'FABULA_ULTIMA_PORTABLE_ENVELOPE_INVALID', path: '/monster', message: 'Envelope portátil v2 inválido.' });
    if (!dataValid) issues.push({ code: 'FABULA_ULTIMA_PORTABLE_DATA_INVALID', path: '/monster/data', message: 'Dados portáteis Fábula Última inválidos.' });
    return { valid: envelopeValid && dataValid, issues };
  },
};

export const systemModule: RpgSystemModule<Monster> = {
  descriptor,
  createDraft: (context: CreateDraftContext) => ({ ...migrateFabulaUltimaDocument(fixture, 1), id: context.monsterId, libraryId: context.libraryId, name: '', status: 'active', image: null,
    contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, rowVersion: 1 }),
  validateDocument: validateFabulaUltima,
  migrateDocument: (value, fromVersion) => {
    return migrateFabulaUltimaDocument(value, fromVersion);
  },
  project: (document) => ({ secondaryLabel: `Nível ${document.level} · ${document.species} · ${document.rank.kind}`,
    searchText: [document.name, ...document.traits.flatMap((trait) => [trait.name, trait.text ?? '']), ...(document.legacyTraits ?? []).flatMap((trait) => [trait.name, trait.text ?? '']), ...(document.powers ?? []).flatMap((power) => [power.name, power.text ?? ''])], facets: [
      { key: 'species', value: document.species }, { key: 'rank', value: document.rank.kind },
      ...[...new Set(Object.values(document.affinities).filter((value) => value !== 'neutral'))].map((value) => ({ key: 'affinity', value })),
    ] }),
  facets: [
    { key: 'species', label: 'Espécie', selection: 'multi', options: species.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.species ?? [] },
    { key: 'rank', label: 'Patente', selection: 'multi', options: ranks.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.rank ?? [] },
    { key: 'affinity', label: 'Afinidade', selection: 'multi', options: affinityStates.filter(([value]) => value !== 'neutral').map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.affinity ?? [] },
  ] satisfies readonly FacetDefinition[],
  portable,
  externalImporters: [fultimatorJsonV1Importer as unknown as NonNullable<RpgSystemModule<Monster>['externalImporters']>[number]],
  Editor: (props) => createElement(FabulaUltimaV2Editor, props),
  Viewer: (props) => createElement(FabulaUltimaV2Viewer, props),
};
