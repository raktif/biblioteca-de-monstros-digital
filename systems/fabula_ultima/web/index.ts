import { createElement } from 'react';
import './styles/fabula-ultima.css';
import { systemDescriptor as descriptor } from './system-descriptor.generated';
import fixture from '../fixtures/valid-monster.json';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import { validatePortableFormat2DataV1 } from './generated/validators';
import { validateFabulaUltima } from './validation';
export { calculateFabulaUltima } from './calculations';
export type { CalculationInput, CalculationNotice, Contribution, Origin } from './calculations';
import { FabulaUltimaEditor, FabulaUltimaViewer } from './PortableNotice';
import { affinityStates, ranks, species } from './vocabularies';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule } from '../../../src/core/systems/system-module';
import { fultimatorJsonV1Importer } from '../importers/fultimator-json-v1';

const portable: PortableCodec<FabulaUltimaMonsterDomainV1> = {
  exportMonster: (document, imagePath) => {
    const { id: _id, libraryId: _libraryId, systemCode: _systemCode, schemaKey: _schemaKey, schemaVersion: _schemaVersion,
      contentHash: _contentHash, createdAt: _createdAt, updatedAt: _updatedAt, rowVersion: _rowVersion, ...portableMonster } = document;
    const { name, status, image, ...data } = portableMonster;
    return { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: descriptor.code,
      schemaKey: descriptor.monster.schemaKey, schemaVersion: descriptor.monster.currentSchemaVersion,
      monster: { name, status, image: image ? { path: imagePath, mediaType: image.mediaType, width: image.width, height: image.height } : null, data } };
  },
  importMonster: (value, context) => {
    const packageValue = value as { monster?: { name: string; status: 'active' | 'archived'; image: FabulaUltimaMonsterDomainV1['image']; data: Omit<FabulaUltimaMonsterDomainV1, 'name' | 'status' | 'image'> } };
    const monster = packageValue.monster!;
    return { ...monster.data, id: context.monsterId, libraryId: context.libraryId, systemCode: descriptor.code,
      schemaKey: descriptor.monster.schemaKey, schemaVersion: descriptor.monster.currentSchemaVersion,
      name: monster.name, status: monster.status, image: null,
      contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, rowVersion: 1 } as FabulaUltimaMonsterDomainV1;
  },
  validatePortable: (value, formatVersion) => {
    const packageValue = value as { format?: unknown; formatVersion?: unknown; kind?: unknown; systemCode?: unknown; schemaKey?: unknown; schemaVersion?: unknown; monster?: { name?: unknown; status?: unknown; image?: unknown; data?: unknown } };
    const envelopeValid = formatVersion === 2 && packageValue?.format === 'biblioteca-de-monstros-digital.monster'
      && packageValue.formatVersion === 2 && packageValue.kind === 'monster' && packageValue.systemCode === descriptor.code
      && packageValue.schemaKey === descriptor.monster.schemaKey && packageValue.schemaVersion === 1
      && typeof packageValue.monster?.name === 'string' && ['active', 'archived'].includes(String(packageValue.monster.status))
      && (packageValue.monster.image === null || typeof packageValue.monster.image === 'object');
    const dataValid = Boolean(validatePortableFormat2DataV1(packageValue?.monster?.data));
    const issues = [];
    if (!envelopeValid) issues.push({ code: 'FABULA_ULTIMA_PORTABLE_ENVELOPE_INVALID', path: '/monster', message: 'Envelope portátil v2 inválido.' });
    if (!dataValid) issues.push({ code: 'FABULA_ULTIMA_PORTABLE_DATA_INVALID', path: '/monster/data', message: 'Dados portáteis Fábula Última inválidos.' });
    return { valid: envelopeValid && dataValid, issues };
  },
};

export const systemModule: RpgSystemModule<FabulaUltimaMonsterDomainV1> = {
  descriptor,
  createDraft: (context: CreateDraftContext) => ({ ...fixture, id: context.monsterId, libraryId: context.libraryId, name: '', status: 'active', image: null,
    contentHash: '0'.repeat(64), createdAt: context.now, updatedAt: context.now, rowVersion: 1 } as FabulaUltimaMonsterDomainV1),
  validateDocument: validateFabulaUltima,
  migrateDocument: (value, fromVersion) => {
    if (fromVersion !== 1) throw new Error('SYSTEM_SCHEMA_UNSUPPORTED: fabula_ultima');
    const result = validateFabulaUltima(value);
    if (!result.valid) throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
    return value as FabulaUltimaMonsterDomainV1;
  },
  project: (document) => ({ secondaryLabel: `Nível ${document.level} · ${document.species} · ${document.rank.kind}`,
    searchText: [document.name, ...document.traits.flatMap((trait) => [trait.name, trait.text ?? ''])], facets: [
      { key: 'species', value: document.species }, { key: 'rank', value: document.rank.kind },
      ...[...new Set(Object.values(document.affinities).filter((value) => value !== 'neutral'))].map((value) => ({ key: 'affinity', value })),
    ] }),
  facets: [
    { key: 'species', label: 'Espécie', selection: 'multi', options: species.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.species ?? [] },
    { key: 'rank', label: 'Patente', selection: 'multi', options: ranks.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.rank ?? [] },
    { key: 'affinity', label: 'Afinidade', selection: 'multi', options: affinityStates.filter(([value]) => value !== 'neutral').map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.affinity ?? [] },
  ] satisfies readonly FacetDefinition[],
  portable,
  externalImporters: [fultimatorJsonV1Importer],
  Editor: (props) => createElement(FabulaUltimaEditor, props),
  Viewer: (props) => createElement(FabulaUltimaViewer, props),
};
