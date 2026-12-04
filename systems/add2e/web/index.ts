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
import type { Add2EMonster } from './generated/monster-v1';
import type { MonsterRecord } from '../../../src/infrastructure/monsters';
import { validatePortableFormat2DataV1 } from './generated/validators';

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
  { key: 'terrain', label: 'Terreno', selection: 'multi', options: add2eTerrainOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.terrain ?? [] },
  { key: 'activity_period', label: 'Período de atividade', selection: 'multi', options: add2eActivityOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.activity_period ?? [] },
];

function exportV2(document: Add2EMonster, imagePath: string): unknown {
  const legacy = mapAdd2eMonster(document, imagePath);
  const { name, status, image, ...data } = legacy.monster;
  return { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: descriptor!.code, schemaKey: descriptor!.monster.schemaKey, schemaVersion: descriptor!.monster.currentSchemaVersion, monster: { name, status, image, data } };
}

function validateV2(value: any) {
  const envelope = value?.monster;
  const validEnvelope = value?.format === 'biblioteca-de-monstros-digital.monster' && value?.formatVersion === 2 && value?.kind === 'monster' && value?.systemCode === descriptor!.code && value?.schemaKey === descriptor!.monster.schemaKey && Number.isInteger(value?.schemaVersion) && descriptor!.monster.supportedSchemaVersions.includes(value.schemaVersion) && descriptor!.portable.readFormatVersions.includes(2) && typeof envelope?.name === 'string' && ['active', 'archived'].includes(envelope?.status) && (envelope?.image === null || typeof envelope?.image === 'object');
  const validData = validatePortableFormat2DataV1(envelope?.data);
  return { valid: validEnvelope && validData, issues: [...(validEnvelope ? [] : [{ code: 'PACKAGE_MONSTER_INVALID', path: '', message: 'Envelope de monstro v2 inv??lido.' }]), ...(!validData ? [{ code: 'PACKAGE_CODEC_VALIDATION_FAILED', path: '/monster/data', message: 'Dados AD&D v2 inv??lidos.' }] : [])] };
}

const portable: PortableCodec<Add2EMonster> = {
  exportMonster: (document, imagePath) => exportV2(document, imagePath),
  importMonster: (envelope, context) => {
    if ((envelope as { formatVersion?: number }).formatVersion === 2) {
      const v2 = envelope as any;
      const monster = v2.monster;
      const legacy = { format: 'biblioteca-de-monstros-digital.add2e.monster', formatVersion: 1, kind: 'monster', systemCode: v2.systemCode, schemaKey: v2.schemaKey, schemaVersion: v2.schemaVersion, monster: { ...monster.data, name: monster.name, status: monster.status, image: monster.image } };
      const imported = mapPortableAdd2e(legacy as Parameters<typeof mapPortableAdd2e>[0], { libraryId: context.libraryId, now: context.now, createId: context.nextId });
      return { ...imported, id: context.monsterId };
    }
    const imported = mapPortableAdd2e(envelope as Parameters<typeof mapPortableAdd2e>[0], { libraryId: context.libraryId, now: context.now, createId: context.nextId });
    return { ...imported, id: context.monsterId };
  },
  validatePortable: (value, formatVersion) => formatVersion === 1
    ? toContractValidation(validatePortableMonster(value))
    : formatVersion === 2 ? validateV2(value)
    : { valid: false, issues: [{ code: 'PORTABLE_FORMAT_UNSUPPORTED', path: '/formatVersion', message: 'Formato port??til n??o suportado.' }] },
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
