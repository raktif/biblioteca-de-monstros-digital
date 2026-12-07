import { createElement, type ComponentType } from 'react';
import './styles.css';
import { systemDescriptors } from '../../../src/generated/system-registry';
import { ShadowlordsMonsterForm } from './ui/MonsterForm';
import { ShadowlordsMonsterSheet } from './ui/MonsterSheet';
import { validateShadowlordsMonster } from './validation';
import { activityOptions, terrainOptions } from './vocabularies';
import { createDraftFromLegacyFixture, toContractValidation } from '../../../src/core/systems/legacy-adapter';
import type { CreateDraftContext, FacetDefinition, PortableCodec, RpgSystemModule, SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import fixture from '../fixtures/valid-monster.json';
import { mapShadowlordsMonster } from './portable-v1/export-mapper';
import { mapPortableShadowlords } from './portable-v1/import-mapper';
import { validatePortableShadowlords } from './portable-v1/validation';
import type { ShadowlordsMonster } from './generated/monster-v1';
import { validatePortableFormat2DataV1 } from './generated/validators';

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
  record: props.record,
  titleAccessory: props.titleAccessory,
  onClose: props.onClose,
  onEdit: props.onEdit,
  onArchive: props.onArchive,
  onTrash: props.onTrash,
  onExport: props.onExport,
});

const facets: readonly FacetDefinition[] = [
  { key: 'terrain', label: 'Terreno', selection: 'multi', options: terrainOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.terrain ?? [] },
  { key: 'activity_period', label: 'Período de atividade', selection: 'multi', options: activityOptions.map(([value, label]) => ({ value, label })), valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.activity_period ?? [] },
];

function exportV2(document: ShadowlordsMonster, imagePath: string): unknown {
  const legacy = mapShadowlordsMonster(document, imagePath);
  const { name, status, image, ...data } = legacy.monster;
  return { format: 'biblioteca-de-monstros-digital.monster', formatVersion: 2, kind: 'monster', systemCode: descriptor!.code, schemaKey: descriptor!.monster.schemaKey, schemaVersion: descriptor!.monster.currentSchemaVersion, monster: { name, status, image, data } };
}

function validateV2(value: any) {
  const envelope = value?.monster;
  const validEnvelope = value?.format === 'biblioteca-de-monstros-digital.monster' && value?.formatVersion === 2 && value?.kind === 'monster' && value?.systemCode === descriptor!.code && value?.schemaKey === descriptor!.monster.schemaKey && Number.isInteger(value?.schemaVersion) && descriptor!.monster.supportedSchemaVersions.includes(value.schemaVersion) && descriptor!.portable.readFormatVersions.includes(2) && typeof envelope?.name === 'string' && ['active', 'archived'].includes(envelope?.status) && (envelope?.image === null || typeof envelope?.image === 'object');
  const validData = validatePortableFormat2DataV1(envelope?.data);
  return { valid: validEnvelope && validData, issues: [...(validEnvelope ? [] : [{ code: 'PACKAGE_MONSTER_INVALID', path: '', message: 'Envelope de monstro v2 inválido.' }]), ...(!validData ? [{ code: 'PACKAGE_CODEC_VALIDATION_FAILED', path: '/monster/data', message: 'Dados Shadowlords v2 inválidos.' }] : [])] };
}

function normalizeImported(value: ShadowlordsMonster): ShadowlordsMonster {
  for (const profile of value.profiles) {
    profile.specialDefensesSummary ||= 'NÃ£o informado';
    profile.magicProtectionSummary ||= 'NÃ£o informado';
    if (profile.statistics.activeDefense.enabled && !profile.statistics.activeDefense.restrictions) profile.statistics.activeDefense.restrictions = 'NÃ£o especificado';
  }
  return value;
}

const portable: PortableCodec<ShadowlordsMonster> = {
  exportMonster: (document, imagePath) => exportV2(document, imagePath),
  importMonster: (envelope, context) => {
    if ((envelope as { formatVersion?: number }).formatVersion === 2) {
      const v2 = envelope as any;
      const monster = v2.monster;
      const legacy = { format: 'biblioteca-de-monstros-digital.shadowlords3e.monster', formatVersion: 1, kind: 'monster', systemCode: v2.systemCode, schemaKey: v2.schemaKey, schemaVersion: v2.schemaVersion, monster: { ...monster.data, name: monster.name, status: monster.status, image: monster.image } };
      const imported = mapPortableShadowlords(legacy as Parameters<typeof mapPortableShadowlords>[0], { monsterId: context.monsterId, libraryId: context.libraryId, now: context.now, nextId: context.nextId });
      return { ...normalizeImported(imported), id: context.monsterId };
    }
    const imported = mapPortableShadowlords(envelope as Parameters<typeof mapPortableShadowlords>[0], { monsterId: context.monsterId, libraryId: context.libraryId, now: context.now, nextId: context.nextId });
    return { ...normalizeImported(imported), id: context.monsterId };
  },
  validatePortable: (value, formatVersion) => formatVersion === 1
    ? toContractValidation(validatePortableShadowlords(value))
    : formatVersion === 2 ? validateV2(value)
    : { valid: false, issues: [{ code: 'PORTABLE_FORMAT_UNSUPPORTED', path: '/formatVersion', message: 'Formato portátil não suportado.' }] },
};

function project(document: ShadowlordsMonster) {
  const descriptors = document.descriptors;
  const profiles = document.profiles;
  const terrainCodes = profiles.flatMap((profile) => profile.terrains.map((terrain) => terrain.code));
  const activityPeriodCodes = profiles.flatMap((profile) => profile.activityPeriods.map((period) => period.code));
  const hasNonRustWhitespace = (value: string) => /\P{White_Space}/u.test(value);
  return {
    secondaryLabel: descriptors.join(' · ') || null,
    searchText: [document.name, ...descriptors, ...profiles.map((profile) => profile.label).filter(hasNonRustWhitespace)],
    facets: [
      ...[...new Set(terrainCodes)].map((value) => ({ key: 'terrain', value })),
      ...[...new Set(activityPeriodCodes)].map((value) => ({ key: 'activity_period', value })),
    ].sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0)
      || (left.value < right.value ? -1 : left.value > right.value ? 1 : 0)),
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
