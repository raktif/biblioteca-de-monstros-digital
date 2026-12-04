import { createElement, type ComponentType } from 'react';
import './styles.css';
import { systemDescriptors } from '../../../src/generated/system-registry';
import { ShadowlordsMonsterForm } from '../../../src/app/ShadowlordsMonsterForm';
import { ShadowlordsMonsterSheet } from '../../../src/app/ShadowlordsMonsterSheet';
import { validateShadowlordsMonster } from '../../../src/domain/validation';
import { activityOptions, terrainOptions } from '../../../src/domain/shadowlords-vocabularies';
import { createDraftFromLegacyFixture, toContractValidation } from '../../../src/core/systems/legacy-adapter';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule, SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import fixture from '../../../fixtures/shadowlords3e/valid-monster.json';
import { mapShadowlordsMonster } from '../../../src/portable/mappers';
import { mapPortableShadowlords } from '../../../src/portable/import-mappers';
import { validatePortableMonster } from '../../../src/portable/validation';
import type { ShadowlordsMonster } from '../../../src/generated/shadowlords3e-monster';
import type { MonsterRecord } from '../../../src/infrastructure/monsters';

const descriptor = systemDescriptors.find((entry) => entry.code === 'shadowlords3e');
if (!descriptor) throw new Error('SYSTEM_MANIFEST_INVALID: descritor shadowlords3e ausente do registry gerado.');

const Editor: ComponentType<SystemEditorProps<ShadowlordsMonster>> = (props) => {
  const initial = props.initial;
  if (!initial) throw new Error('SYSTEM_DRAFT_REQUIRED: o host deve fornecer o draft inicial.');
  return createElement(ShadowlordsMonsterForm, {
    libraryId: initial.libraryId,
    initial,
    initialImage: props.initialImage,
    saving: props.saving,
    serverError: props.serverError,
    onCancel: props.onCancel,
    onSave: async (document, imageDataUrl, removeImage) => props.onSave(document, imageDataUrl, removeImage),
  });
};

const Viewer: ComponentType<SystemViewerProps<ShadowlordsMonster>> = (props) => createElement(ShadowlordsMonsterSheet, {
  record: props.record as unknown as Omit<MonsterRecord, 'document'> & { document: ShadowlordsMonster },
  titleAccessory: props.titleAccessory,
  onClose: props.onClose,
  onEdit: props.onEdit,
  onArchive: props.onArchive,
  onTrash: props.onTrash,
  onExport: props.onExport,
});

const facets: readonly FacetDefinition[] = [
  { key: 'terrain', label: 'Terreno', selection: 'multi', options: terrainOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => Array.isArray((summary as { terrains?: unknown }).terrains) ? (summary as { terrains: string[] }).terrains : [] },
  { key: 'activity_period', label: 'Período de atividade', selection: 'multi', options: activityOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => Array.isArray((summary as { activityPeriods?: unknown }).activityPeriods) ? (summary as { activityPeriods: string[] }).activityPeriods : [] },
];

const portable: PortableCodec<ShadowlordsMonster> = {
  exportMonster: (document, imagePath) => mapShadowlordsMonster(document, imagePath),
  importMonster: (envelope, context) => {
    const imported = mapPortableShadowlords(envelope as Parameters<typeof mapPortableShadowlords>[0], {
      libraryId: context.libraryId,
      now: context.now,
      createId: context.nextId,
    });
    return { ...imported, id: context.monsterId };
  },
  validatePortable: (value, formatVersion) => formatVersion === 1
    ? toContractValidation(validatePortableMonster(value))
    : { valid: false, issues: [{ code: 'PORTABLE_FORMAT_UNSUPPORTED', path: '/formatVersion', message: 'Formato portátil não suportado.' }] },
};

function project(document: ShadowlordsMonster) {
  const descriptors = document.descriptors;
  return {
    secondaryLabel: descriptors.join(' · ') || null,
    searchText: [document.name, ...descriptors],
    facets: [...new Set(document.profiles.flatMap((profile) => profile.terrains.map((terrain) => terrain.code)))].map((value) => ({ key: 'terrain', value })),
  };
}

export const systemModule: RpgSystemModule<ShadowlordsMonster> = {
  descriptor,
  createDraft: (context: CreateDraftContext) => createDraftFromLegacyFixture(fixture as unknown as ShadowlordsMonster, context),
  validateDocument: (value) => toContractValidation(validateShadowlordsMonster(value)),
  migrateDocument: (value, fromVersion) => {
    if (fromVersion !== 1) throw new Error('SYSTEM_SCHEMA_UNSUPPORTED: shadowlords3e');
    const result = validateShadowlordsMonster(value);
    if (!result.valid) throw new Error(result.issues.join('\n'));
    return value as ShadowlordsMonster;
  },
  project,
  facets,
  portable,
  Editor,
  Viewer,
};
