import type { ComponentType, ReactNode } from 'react';

export type SystemCode = string;
export type MonsterStatus = 'active' | 'archived' | 'trashed';

export interface SystemDescriptor {
  manifestVersion: 1;
  code: SystemCode;
  displayName: string;
  moduleVersion: string;
  monster: {
    schemaKey: string;
    currentSchemaVersion: number;
    supportedSchemaVersions: readonly number[];
  };
  portable: {
    readFormatVersions: readonly number[];
    writeFormatVersion: number;
    contracts?: Readonly<Record<number, string | Readonly<Record<number, string>>>>;
  };
}

export interface CoreImageRef {
  path: string;
  mediaType: 'image/webp';
  width: number;
  height: number;
  sha256: string;
}

export interface CoreMonsterDocument {
  id: string;
  libraryId: string;
  systemCode: SystemCode;
  schemaKey: string;
  schemaVersion: number;
  name: string;
  status: MonsterStatus;
  image: CoreImageRef | null;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  rowVersion?: number;
}

export interface CreateDraftContext {
  monsterId: string;
  libraryId: string;
  now: string;
  nextId(): string;
}

export interface ImportContext {
  monsterId: string;
  libraryId: string;
  now: string;
  nextId(): string;
}

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
  /** Omitted severity is treated as `error` for compatibility with existing modules. */
  severity?: ValidationSeverity;
}

export interface ContractValidation {
  /** False blocks the operation. Warning- and info-only results must set this to true. */
  valid: boolean;
  issues: ValidationIssue[];
}

export interface MonsterFacet {
  key: string;
  value: string;
}

export interface MonsterIndexProjection {
  secondaryLabel: string | null;
  searchText: string[];
  facets: MonsterFacet[];
}

export interface FacetDefinition {
  key: string;
  label: string;
  selection: 'single' | 'multi';
  options: readonly { value: string; label: string }[];
  valuesFromSummary(summary: unknown): readonly string[];
}

export interface PortableCodec<TDocument extends CoreMonsterDocument> {
  exportMonster(document: TDocument, imagePath: string): unknown;
  importMonster(envelope: unknown, context: ImportContext): TDocument;
  validatePortable(value: unknown, formatVersion: number): ContractValidation;
}

export interface SystemViewerRecord<TDocument extends CoreMonsterDocument> {
  document: TDocument;
  imageDataUrl: string | null;
}

export interface SystemViewerProps<TDocument extends CoreMonsterDocument> {
  record: SystemViewerRecord<TDocument>;
  titleAccessory: ReactNode;
  onClose(): void;
  onEdit(): void;
  onArchive(archived: boolean): void;
  onTrash(): void;
  onExport(): void;
}

export interface SystemEditorProps<TDocument extends CoreMonsterDocument> {
  initial?: TDocument;
  initialImage?: string | null;
  saving: boolean;
  serverError: string;
  onCancel(): void;
  onSave(document: TDocument, imageDataUrl: string | null, removeImage: boolean): void | Promise<void>;
}

export interface RpgSystemModule<TDocument extends CoreMonsterDocument = CoreMonsterDocument> {
  descriptor: SystemDescriptor;
  createDraft(context: CreateDraftContext): TDocument;
  validateDocument(value: unknown): ContractValidation;
  migrateDocument(value: unknown, fromVersion: number): TDocument;
  project(document: TDocument): MonsterIndexProjection;
  facets: readonly FacetDefinition[];
  portable: PortableCodec<TDocument>;
  Editor: ComponentType<SystemEditorProps<TDocument>>;
  Viewer: ComponentType<SystemViewerProps<TDocument>>;
}
