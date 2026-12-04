import { createElement, type ComponentType } from 'react';
import './styles.css';
import { systemDescriptors } from '../../../src/generated/system-registry';
import { MonsterForm } from '../../../src/app/MonsterForm';
import { MonsterSheet } from '../../../src/app/MonsterSheet';
import { validateAdd2eMonster } from '../../../src/domain/validation';
import { add2eActivityOptions, add2eTerrainOptions } from '../../../src/domain/add2e-vocabularies';
import { createDraftFromLegacyFixture, toContractValidation } from '../../../src/core/systems/legacy-adapter';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule, SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import fixture from '../../../fixtures/add2e/valid-monster.json';
import { mapAdd2eMonster } from '../../../src/portable/mappers';
import { mapPortableAdd2e } from '../../../src/portable/import-mappers';
import { validatePortableMonster } from '../../../src/portable/validation';
import type { Add2EMonster } from '../../../src/generated/add2e-monster';
import type { MonsterRecord } from '../../../src/infrastructure/monsters';

const descriptor = systemDescriptors.find((entry) => entry.code === 'add2e');
if (!descriptor) throw new Error('SYSTEM_MANIFEST_INVALID: descritor add2e ausente do registry gerado.');

const Editor: ComponentType<SystemEditorProps<Add2EMonster>> = (props) => {
  const initial = props.initial;
  if (!initial) throw new Error('SYSTEM_DRAFT_REQUIRED: o host deve fornecer o draft inicial.');
  return createElement(MonsterForm, {
    libraryId: initial.libraryId,
    initial,
    initialImage: props.initialImage,
    saving: props.saving,
    serverError: props.serverError,
    onCancel: props.onCancel,
    onSave: async (document, imageDataUrl, removeImage) => props.onSave(document, imageDataUrl, removeImage),
  });
};

const Viewer: ComponentType<SystemViewerProps<Add2EMonster>> = (props) => createElement(MonsterSheet, {
  record: props.record as unknown as Omit<MonsterRecord, 'document'> & { document: Add2EMonster },
  titleAccessory: props.titleAccessory,
  onClose: props.onClose,
  onEdit: props.onEdit,
  onArchive: props.onArchive,
  onTrash: props.onTrash,
  onExport: props.onExport,
});

const facets: readonly FacetDefinition[] = [
  { key: 'terrain', label: 'Terreno', selection: 'multi', options: add2eTerrainOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => Array.isArray((summary as { terrains?: unknown }).terrains) ? (summary as { terrains: string[] }).terrains : [] },
  { key: 'activity_period', label: 'Período de atividade', selection: 'multi', options: add2eActivityOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => Array.isArray((summary as { activityPeriods?: unknown }).activityPeriods) ? (summary as { activityPeriods: string[] }).activityPeriods : [] },
];

const portable: PortableCodec<Add2EMonster> = {
  exportMonster: (document, imagePath) => mapAdd2eMonster(document, imagePath),
  importMonster: (envelope, context) => {
    const imported = mapPortableAdd2e(envelope as Parameters<typeof mapPortableAdd2e>[0], {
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

function project(document: Add2EMonster) {
  const terrains = [...new Set(document.profiles.flatMap((profile) => profile.terrains.map((terrain) => terrain.code)))];
  const activityPeriods = [...new Set(document.profiles.flatMap((profile) => profile.activityPeriods.map((period) => period.code)))];
  return {
    secondaryLabel: document.editorialCategory,
    searchText: [document.name, document.editorialCategory ?? ''].filter(Boolean),
    facets: [
      ...terrains.map((value) => ({ key: 'terrain', value })),
      ...activityPeriods.map((value) => ({ key: 'activity_period', value })),
    ],
  };
}

export const systemModule: RpgSystemModule<Add2EMonster> = {
  descriptor,
  createDraft: (context: CreateDraftContext) => createDraftFromLegacyFixture(fixture as unknown as Add2EMonster, context),
  validateDocument: (value) => toContractValidation(validateAdd2eMonster(value)),
  migrateDocument: (value, fromVersion) => {
    if (fromVersion !== 1) throw new Error('SYSTEM_SCHEMA_UNSUPPORTED: add2e');
    const result = validateAdd2eMonster(value);
    if (!result.valid) throw new Error(result.issues.join('\n'));
    return value as Add2EMonster;
  },
  project,
  facets,
  portable,
  Editor,
  Viewer,
};
