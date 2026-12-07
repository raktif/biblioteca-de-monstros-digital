import { createElement, useState, type ChangeEvent, type ComponentType } from 'react';
import type {
  CoreMonsterDocument,
  RpgSystemModule,
  SystemDescriptor,
  SystemEditorProps,
  SystemViewerProps,
} from '../../../../../src/core/systems/system-module';

export interface FixtureMonster extends CoreMonsterDocument {
  rating: number;
  notes: string;
  tags: string[];
}

export const descriptor: SystemDescriptor = {
  manifestVersion: 1,
  code: 'fixture_system',
  displayName: 'Fixture System',
  moduleVersion: '1.0.0',
  monster: { schemaKey: 'fixture_system.monster', currentSchemaVersion: 1, supportedSchemaVersions: [1] },
  portable: { readFormatVersions: [2], writeFormatVersion: 2 },
};

const Editor: ComponentType<SystemEditorProps<FixtureMonster>> = (props) => {
  const initial = props.initial;
  const [name, setName] = useState(initial?.name ?? '');
  const [rating, setRating] = useState(initial?.rating ?? 0);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '');
  return createElement('form', {
    onSubmit: (event) => {
      event.preventDefault();
      if (!initial) return;
      void props.onSave({
        ...initial,
        name,
        rating,
        notes,
        tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      }, null, false);
    },
  },
  createElement('label', null, 'Nome', createElement('input', { 'aria-label': 'Nome', value: name, onChange: (event: ChangeEvent<HTMLInputElement>) => setName(event.currentTarget.value) })),
  createElement('label', null, 'Rating', createElement('input', { 'aria-label': 'Rating', type: 'number', value: rating, onChange: (event: ChangeEvent<HTMLInputElement>) => setRating(Number(event.currentTarget.value)) })),
  createElement('label', null, 'Notas', createElement('textarea', { 'aria-label': 'Notas', value: notes, onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setNotes(event.currentTarget.value) })),
  createElement('label', null, 'Tags', createElement('input', { 'aria-label': 'Tags', value: tags, onChange: (event: ChangeEvent<HTMLInputElement>) => setTags(event.currentTarget.value) })),
  createElement('button', { type: 'submit', disabled: props.saving }, 'Salvar'),
  createElement('button', { type: 'button', onClick: props.onCancel }, 'Cancelar'),
  props.serverError ? createElement('p', { role: 'alert' }, props.serverError) : null);
};

const Viewer: ComponentType<SystemViewerProps<FixtureMonster>> = (props) => {
  const document = props.record.document;
  return createElement('article', null,
    createElement('h2', null, document.name),
    createElement('p', null, 'Rating ' + document.rating),
    createElement('p', null, document.notes),
    createElement('ul', { 'aria-label': 'Tags' }, ...document.tags.map((tag) => createElement('li', { key: tag }, tag))),
    createElement('button', { type: 'button', onClick: props.onClose }, 'Fechar'),
  );
};

function validateData(value: unknown): value is Pick<FixtureMonster, 'rating' | 'notes' | 'tags'> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return Number.isInteger(data.rating)
    && Number(data.rating) >= 0
    && Number(data.rating) <= 100
    && typeof data.notes === 'string'
    && Array.isArray(data.tags)
    && data.tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0)
    && new Set(data.tags).size === data.tags.length
    && Object.keys(data).every((key) => ['rating', 'notes', 'tags'].includes(key));
}

function validateDocument(value: unknown): value is FixtureMonster {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const document = value as Partial<FixtureMonster>;
  const allowedKeys = ['id', 'libraryId', 'systemCode', 'schemaKey', 'schemaVersion', 'name', 'status', 'image', 'contentHash', 'createdAt', 'updatedAt', 'rowVersion', 'rating', 'notes', 'tags'];
  return Object.keys(value).every((key) => allowedKeys.includes(key))
    && document.systemCode === descriptor.code
    && document.schemaKey === descriptor.monster.schemaKey
    && document.schemaVersion === 1
    && typeof document.id === 'string'
    && typeof document.libraryId === 'string'
    && typeof document.name === 'string'
    && document.name.trim().length > 0
    && ['active', 'archived', 'trashed'].includes(String(document.status))
    && (document.image === null || typeof document.image === 'object')
    && typeof document.contentHash === 'string'
    && /^[a-f0-9]{64}$/.test(document.contentHash)
    && typeof document.createdAt === 'string'
    && typeof document.updatedAt === 'string'
    && Number.isInteger(document.rowVersion)
    && Number(document.rowVersion) >= 1
    && validateData({ rating: document.rating, notes: document.notes, tags: document.tags });
}

export const systemModule: RpgSystemModule<FixtureMonster> = {
  descriptor,
  createDraft: (context) => ({
    id: context.monsterId,
    libraryId: context.libraryId,
    systemCode: descriptor.code,
    schemaKey: descriptor.monster.schemaKey,
    schemaVersion: descriptor.monster.currentSchemaVersion,
    name: 'Nova Criatura',
    status: 'active',
    image: null,
    contentHash: '0'.repeat(64),
    createdAt: context.now,
    updatedAt: context.now,
    rowVersion: 1,
    rating: 0,
    notes: '',
    tags: [],
  }),
  validateDocument: (value) => {
    const valid = validateDocument(value);
    return { valid, issues: valid ? [] : [{ code: 'FIXTURE_SCHEMA_INVALID', path: '', message: 'Fixture document is invalid.' }] };
  },
  migrateDocument: (value, fromVersion) => {
    if (fromVersion !== 1 || !systemModule.validateDocument(value).valid) {
      throw new Error('SYSTEM_SCHEMA_UNSUPPORTED: fixture_system');
    }
    return value as FixtureMonster;
  },
  project: (document) => ({
    secondaryLabel: 'Rating ' + document.rating,
    searchText: [document.name, document.notes, ...document.tags],
    facets: document.tags.map((value) => ({ key: 'tag', value })),
  }),
  facets: [{
    key: 'tag',
    label: 'Tag',
    selection: 'multi',
    options: [],
    valuesFromSummary: (summary) => (summary as { facets?: Record<string, string[]> }).facets?.tag ?? [],
  }],
  portable: {
    exportMonster: (document) => ({
      format: 'biblioteca-de-monstros-digital.monster',
      formatVersion: 2,
      kind: 'monster',
      systemCode: descriptor.code,
      schemaKey: descriptor.monster.schemaKey,
      schemaVersion: descriptor.monster.currentSchemaVersion,
      monster: {
        name: document.name,
        status: document.status,
        image: null,
        data: { rating: document.rating, notes: document.notes, tags: [...document.tags] },
      },
    }),
    importMonster: (envelope, context) => {
      const value = envelope as {
        format?: unknown; formatVersion?: unknown; kind?: unknown; systemCode?: unknown;
        schemaKey?: unknown; schemaVersion?: unknown;
        monster?: { name?: unknown; status?: unknown; data?: unknown };
      };
      if (value.format !== 'biblioteca-de-monstros-digital.monster'
          || value.formatVersion !== 2
          || value.kind !== 'monster'
          || value.systemCode !== descriptor.code
          || value.schemaKey !== descriptor.monster.schemaKey
          || value.schemaVersion !== 1
          || typeof value.monster?.name !== 'string'
          || !['active', 'archived'].includes(String(value.monster.status))
          || !validateData(value.monster.data)) {
        throw new Error('PACKAGE_MONSTER_INVALID: fixture_system');
      }
      return {
        id: context.monsterId,
        libraryId: context.libraryId,
        systemCode: descriptor.code,
        schemaKey: descriptor.monster.schemaKey,
        schemaVersion: 1,
        name: value.monster.name,
        status: value.monster.status as 'active' | 'archived',
        image: null,
    contentHash: '0'.repeat(64),
        createdAt: context.now,
        updatedAt: context.now,
        rowVersion: 1,
        ...(value.monster.data as Pick<FixtureMonster, 'rating' | 'notes' | 'tags'>),
      };
    },
    validatePortable: (value, formatVersion) => {
      const envelope = value as {
        format?: unknown; formatVersion?: unknown; kind?: unknown; systemCode?: unknown;
        schemaKey?: unknown; schemaVersion?: unknown;
        monster?: { name?: unknown; status?: unknown; image?: unknown; data?: unknown };
      };
      const valid = formatVersion === 2
        && envelope?.format === 'biblioteca-de-monstros-digital.monster'
        && envelope.formatVersion === 2
        && envelope.kind === 'monster'
        && envelope.systemCode === descriptor.code
        && envelope.schemaKey === descriptor.monster.schemaKey
        && envelope.schemaVersion === 1
        && typeof envelope.monster?.name === 'string'
        && ['active', 'archived'].includes(String(envelope.monster.status))
        && (envelope.monster.image === null || typeof envelope.monster.image === 'object')
        && validateData(envelope.monster.data);
      return { valid, issues: valid ? [] : [{ code: 'PACKAGE_MONSTER_INVALID', path: '', message: 'Fixture portable data is invalid.' }] };
    },
  },
  Editor,
  Viewer,
};
