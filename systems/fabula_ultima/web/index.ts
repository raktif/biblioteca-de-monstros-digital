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
import { affinityStates, ranks, species, attributeAbbreviations, attributePairLabel, damageTypes } from './vocabularies';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule } from '../../../src/core/systems/system-module';
import { fultimatorJsonV1Importer } from '../importers/fultimator-json-v1';
import { migrateFabulaUltimaDocument } from './migration';
import type { SystemViewerProps } from '../../../src/core/systems/system-module';
import equipmentCatalog from '../catalogs/v1/equipment.json';

type Monster = FabulaUltimaMonsterDomainV2;

function FabulaUltimaV2Viewer(props: SystemViewerProps<Monster>) {
  const storedDocument = Number((props.record.document as { schemaVersion: number }).schemaVersion) === 1 ? migrateFabulaUltimaDocument(props.record.document, 1) : props.record.document;
  const legacyTraitsSummary = !storedDocument.traitSummary && storedDocument.description && storedDocument.description.length <= 255;
  const document = legacyTraitsSummary ? { ...storedDocument, traitSummary: storedDocument.description, description: undefined } : storedDocument;
  const displayPowers = [
    ...document.traits.map((power) => ({ ...power, budgetCost: 1 })),
    ...document.legacyTraits.map((power) => ({ ...power, budgetCost: 1 })),
    ...document.powers,
  ];
  const allPowers = displayPowers.map(({ name, text }) => ({ name, text }));
  const displayDocument = {
    ...document,
    attacks: document.attacks.map((attack) => ({ ...attack, text: [attack.text ? `Especial: ${attack.text}` : null,
      attack.testAttributes ? `Teste: ${attributePairLabel(attack.testAttributes as string[]) ?? 'Par de atributos n\u00e3o informado'}${attack.modifier === null ? '' : ` ${attack.modifier >= 0 ? '+' : ''}${attack.modifier}`}` : null,
      attack.target ? `Alvo ou alcance: ${attack.target}` : null, attack.damageFormula ? `Dano: [${attack.damageFormula.replace(/[\[\]]/g, '')}]` : null,
      ].filter(Boolean).join('\n') || null })),
    spells: document.spells.map((spell) => ({ ...spell, text: [spell.text ? `Descrição: ${spell.text}` : null,
      spell.testAttributes?.length ? `Par de atributos do teste: ${attributePairLabel(spell.testAttributes as string[])}` : spell.testAttribute ? `Atributo do teste: ${attributeAbbreviations[spell.testAttribute as keyof typeof attributeAbbreviations] ?? 'Atributo n\u00e3o informado'}` : null, spell.target ? `Alvo: ${spell.target}` : null,
      spell.duration ? `Duração: ${spell.duration}` : null, spell.damageType ? `Tipo de dano: ${damageTypes.find(([code]) => code === spell.damageType)?.[1] ?? 'Tipo de dano n\u00e3o informado'}` : null,
      spell.effect && spell.effect !== spell.text ? `Efeito: ${spell.effect}` : null].filter(Boolean).join('\n').replace(/\bRA\b/g, '[RA]') || null })),
  };
  return createElement('div', null,
    createElement(FabulaUltimaViewer as any, { ...props, structuredPowers: document.powers, structuredAttacks: document.attacks, structuredSpells: document.spells, displayPowers, record: { ...props.record, document: { ...displayDocument, traits: allPowers, schemaVersion: 1 } } }));
}

function FabulaUltimaV2Editor(props: import('../../../src/core/systems/system-module').SystemEditorProps<Monster>) {
  const storedDocument = props.initial ? Number((props.initial as { schemaVersion: number }).schemaVersion) === 1 ? migrateFabulaUltimaDocument(props.initial, 1) : props.initial : undefined;
  const legacyTraitsSummary = Boolean(storedDocument && !storedDocument.traitSummary && storedDocument.description && storedDocument.description.length <= 255);
  const currentDocument = storedDocument && legacyTraitsSummary ? { ...storedDocument, traitSummary: storedDocument.description, description: undefined } : storedDocument;
  const [powers, setPowers] = useState<any[]>(() => structuredClone(currentDocument?.powers ?? []));
  const [attacks, setAttacks] = useState<any[]>(() => structuredClone(currentDocument?.attacks ?? []).map((attack) => {
    const weapon = currentDocument?.equipment.find((item) => item.itemCode && item.itemCode === attack.weaponItemCode);
    const catalogWeapon = weapon?.itemCode ? equipmentCatalog.items.find((item) => item.code === weapon.itemCode) : undefined;
    return catalogWeapon && 'damageFormula' in catalogWeapon ? { ...attack, damageFormula: `RA + ${Number(String(catalogWeapon.damageFormula).match(/\d+/)?.[0] ?? 0) + (attack.damageExtra === true ? 5 : 0)}` } : attack;
  }));
  const [spells, setSpells] = useState<any[]>(() => structuredClone(currentDocument?.spells ?? []));
  const costsAreStructured = powers.every((power) => Number.isInteger(Number(power.budgetCost)) && Number(power.budgetCost) >= 1);
  const used = costsAreStructured ? (currentDocument?.traits.length ?? 0) + (currentDocument?.legacyTraits.length ?? 0) + powers.reduce((sum, power) => sum + Number(power.budgetCost), 0) : undefined;
  const updateStructuredRow = (setter: typeof setAttacks, index: number, key: string, value: unknown, defaults: Record<string, unknown>) => setter((current) => {
    const rows = [...current];
    while (rows.length <= index) rows.push({ ...defaults });
    rows[index] = { ...rows[index], [key]: value };
    return rows;
  });
  const initial = currentDocument ? (() => {
    const { powers: _powers, legacyTraits: _legacyTraits, ...current } = currentDocument;
    return {
    ...current,
    traits: [...currentDocument.traits, ...currentDocument.legacyTraits], schemaVersion: 1,
    attacks: currentDocument.attacks.map(({ testAttributes: _test, modifier: _modifier, target: _target, damageFormula: _formula, effect: _effect, ...attack }) => attack),
    spells: currentDocument.spells.map(({ testAttribute: _test, testAttributes: _testAttributes, modifier: _modifier, target: _target, duration: _duration, damageType: _damage, effect: _effect, custom: _custom, ...spell }) => spell),
  }; })() : undefined;
  return createElement('div', { className: 'fu-v2-editor' },
    createElement(FabulaUltimaEditor as any, { ...props, initial, structuredPowerUsed: used, structuredPowers: costsAreStructured ? powers : undefined,
      structuredAttacks: attacks, structuredSpells: spells,
      onStructuredPowerChange: (index: number, key: string, value: unknown) => updateStructuredRow(setPowers, index, key, value, { name: '', text: null, budgetCost: 1 }),
      onPowerIncrementChange: (kind: 'hp' | 'mp', count: number) => setPowers((current) => {
        const powerName = kind === 'hp' ? 'Mais Pontos de Vida' : 'Conjurador (+10 PM)';
        const retained = current.filter((power) => power.name !== powerName);
        return [...retained, ...Array.from({ length: Math.max(0, Math.min(100, count)) }, () => ({ name: powerName, text: kind === 'hp' ? '+10 PV máximos.' : '+10 PM máximos e um feitiço aprendido.', budgetCost: 1 }))];
      }),
      onStructuredPowerListChange: (sourceIndices: number[]) => setPowers((current) => sourceIndices.map((sourceIndex) => sourceIndex < 0 ? { name: '', text: null, budgetCost: 1 } : structuredClone(current[sourceIndex] ?? { name: '', text: null, budgetCost: 1 }))),
      onStructuredAttackChange: (index: number, key: string, value: unknown) => {
        updateStructuredRow(setAttacks, index, key, value, { testAttributes: null, modifier: null, target: null, damageFormula: null, effect: null });
      },
      onStructuredSpellChange: (index: number, key: string, value: unknown) => {
        updateStructuredRow(setSpells, index, key, value, { testAttribute: null, testAttributes: null, modifier: null, target: null, duration: null, damageType: null, effect: null, custom: false });
      },
      onStructuredListChange: (list: 'attacks' | 'spells', sourceIndices: number[]) => {
        if (list === 'attacks') setAttacks((current) => sourceIndices.map((sourceIndex) => sourceIndex < 0 ? { testAttributes: null, modifier: null, target: null, damageFormula: null, effect: null, damageExtra: false } : structuredClone(current[sourceIndex] ?? { testAttributes: null, modifier: null, target: null, damageFormula: null, effect: null, damageExtra: false })));
        else setSpells((current) => sourceIndices.map((sourceIndex) => sourceIndex < 0 ? { testAttribute: null, testAttributes: null, target: null, duration: null, damageType: null, effect: null, custom: false } : structuredClone(current[sourceIndex] ?? { testAttribute: null, testAttributes: null, target: null, duration: null, damageType: null, effect: null, custom: false })));
      },
      onSave: (document: FabulaUltimaMonsterDomainV1, image: string | null, remove: boolean) => props.onSave({ ...document,
      schemaVersion: 2, traits: [], legacyTraits: document.traits, powers,
      attacks: document.attacks.map((attack, index) => ({ ...attack, testAttributes: attacks[index]?.testAttributes ?? null, modifier: attacks[index]?.modifier ?? null, target: attacks[index]?.target ?? null, damageFormula: attacks[index]?.damageFormula ?? null, effect: attacks[index]?.effect ?? null, damageExtra: attacks[index]?.damageExtra === true })),
      spells: document.spells.map((spell, index) => ({ ...spell, testAttribute: spells[index]?.testAttribute ?? null, testAttributes: spells[index]?.testAttributes ?? null, modifier: spells[index]?.modifier ?? null, target: spells[index]?.target ?? null, duration: spells[index]?.duration ?? null, damageType: spells[index]?.damageType ?? null, effect: spells[index]?.effect ?? null, custom: spells[index]?.custom === true })),
    } as unknown as Monster, image, remove) }),

);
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
    description: undefined, level: 0, species: '' as Monster['species'], rank: { kind: '' as Monster['rank']['kind'] }, villain: { kind: '' as Monster['villain']['kind'] },
    attributes: { might: 8, dexterity: 8, insight: 8, will: 8 },
    affinities: { physical: 'neutral', air: 'neutral', bolt: 'neutral', dark: 'neutral', earth: 'neutral', fire: 'neutral', ice: 'neutral', light: 'neutral', poison: 'neutral' },
    conditionImmunities: [], equipment: [], attacks: [], traits: [], actions: [], spells: [], phases: [], notes: '', sources: [],
    legacyTraits: [], powers: [],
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
