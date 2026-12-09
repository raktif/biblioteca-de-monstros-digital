import { isValidationBlocking } from './validation';
import type {
  CoreMonsterDocument,
  ExternalImportContext,
  ExternalImportResult,
  ExternalImportSource,
  ExternalImporter,
  ExternalImporterDescriptor,
  RpgSystemModule,
  SystemCode,
  SystemDescriptor,
} from './system-module';

export interface RegisteredSystem {
  descriptor: SystemDescriptor;
  load(): Promise<RpgSystemModule>;
}

export interface RegisteredExternalImporter {
  systemCode: SystemCode;
  descriptor: ExternalImporterDescriptor;
  import(source: ExternalImportSource, context: Omit<ExternalImportContext, 'systemCode'>): Promise<ExternalImportResult>;
}

export interface ExternalImporterRegistrationFailure {
  systemCode: SystemCode;
  code: string;
  message: string;
}

export interface ExternalImporterDiscovery {
  importers: readonly RegisteredExternalImporter[];
  failures: readonly ExternalImporterRegistrationFailure[];
}

function validateExternalImporterDescriptor(descriptor: ExternalImporterDescriptor): void {
  if (!descriptor || typeof descriptor !== 'object') throw new Error('EXTERNAL_IMPORTER_DESCRIPTOR_INVALID');
  const validExtensions = Array.isArray(descriptor.fileExtensions)
    && descriptor.fileExtensions.every((extension) => typeof extension === 'string' && /^\.[a-z0-9][a-z0-9.+-]*$/i.test(extension));
  const validMediaTypes = Array.isArray(descriptor.mediaTypes)
    && descriptor.mediaTypes.every((mediaType) => typeof mediaType === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mediaType));
  if (typeof descriptor.id !== 'string' || !descriptor.id.trim()
      || typeof descriptor.displayName !== 'string' || !descriptor.displayName.trim()
      || !validExtensions || !validMediaTypes
      || (descriptor.maxFileBytes !== undefined && (!Number.isSafeInteger(descriptor.maxFileBytes) || descriptor.maxFileBytes <= 0))
      || (descriptor.fileExtensions.length === 0 && descriptor.mediaTypes.length === 0)) {
    throw new Error('EXTERNAL_IMPORTER_DESCRIPTOR_INVALID');
  }
}

function importerMatches(descriptor: ExternalImporterDescriptor, source: Pick<ExternalImportSource, 'fileName' | 'mediaType'>): boolean {
  const fileName = source.fileName.toLowerCase();
  const mediaType = source.mediaType.split(';', 1)[0].trim().toLowerCase();
  return descriptor.fileExtensions.some((extension) => fileName.endsWith(extension.toLowerCase()))
    || descriptor.mediaTypes.some((candidate) => candidate.toLowerCase() === mediaType);
}

export class SystemRegistry {
  private readonly systems: ReadonlyMap<SystemCode, RegisteredSystem>;
  private readonly descriptors: readonly SystemDescriptor[];

  constructor(entries: readonly RegisteredSystem[]) {
    const systems = new Map<SystemCode, RegisteredSystem>();
    for (const entry of entries) {
      if (systems.has(entry.descriptor.code)) {
        throw new Error(`SYSTEM_CODE_DUPLICATE: ${entry.descriptor.code}`);
      }
      systems.set(entry.descriptor.code, entry);
    }
    this.systems = systems;
    this.descriptors = [...systems.values()].map(({ descriptor }) => descriptor);
  }

  list(): readonly SystemDescriptor[] {
    return this.descriptors;
  }

  get(code: SystemCode): SystemDescriptor | undefined {
    return this.systems.get(code)?.descriptor;
  }

  require(code: SystemCode): SystemDescriptor {
    const descriptor = this.get(code);
    if (!descriptor) throw new Error(`SYSTEM_NOT_INSTALLED: ${code}`);
    return descriptor;
  }

  async load(code: SystemCode): Promise<RpgSystemModule> {
    const registered = this.systems.get(code);
    if (!registered) throw new Error(`SYSTEM_NOT_INSTALLED: ${code}`);
    const module = await registered.load();
    if (module.descriptor.code !== code) {
      throw new Error(`SYSTEM_MODULE_MISMATCH: ${code}`);
    }
    return module;
  }

  /** Loads system-owned importers without teaching the host about any source format. */
  async listExternalImporters(): Promise<ExternalImporterDiscovery> {
    const candidates: RegisteredExternalImporter[] = [];
    const failures: ExternalImporterRegistrationFailure[] = [];
    for (const { descriptor: systemDescriptor } of this.systems.values()) {
      let module: RpgSystemModule;
      try { module = await this.load(systemDescriptor.code); }
      catch (error) {
        failures.push({
          systemCode: systemDescriptor.code,
          code: 'EXTERNAL_IMPORTER_SYSTEM_LOAD_FAILED',
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const declaredImporters = module.externalImporters ?? [];
      if (!Array.isArray(declaredImporters)) {
        failures.push({ systemCode: systemDescriptor.code, code: 'EXTERNAL_IMPORTER_DESCRIPTOR_INVALID', message: 'A lista de importadores do sistema não é válida.' });
        continue;
      }
      for (const importer of declaredImporters) {
        try {
          if (!importer || typeof importer !== 'object' || typeof importer.import !== 'function') throw new Error('EXTERNAL_IMPORTER_DESCRIPTOR_INVALID');
          validateExternalImporterDescriptor(importer.descriptor);
        } catch (error) {
          failures.push({
            systemCode: systemDescriptor.code,
            code: 'EXTERNAL_IMPORTER_DESCRIPTOR_INVALID',
            message: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        candidates.push({
          systemCode: systemDescriptor.code,
          descriptor: importer.descriptor,
          import: (source, context) => this.runExternalImporter(module, importer, source, { ...context, systemCode: systemDescriptor.code }),
        });
      }
    }
    const idCounts = new Map<string, number>();
    for (const importer of candidates) idCounts.set(importer.descriptor.id, (idCounts.get(importer.descriptor.id) ?? 0) + 1);
    const importers = candidates.filter((importer) => {
      if ((idCounts.get(importer.descriptor.id) ?? 0) === 1) return true;
      failures.push({
        systemCode: importer.systemCode,
        code: 'EXTERNAL_IMPORTER_ID_DUPLICATE',
        message: `O identificador de importador ${importer.descriptor.id} está registrado em mais de um módulo.`,
      });
      return false;
    });
    return { importers, failures };
  }

  async findExternalImporters(source: Pick<ExternalImportSource, 'fileName' | 'mediaType'>): Promise<ExternalImporterDiscovery> {
    if (!source || typeof source.fileName !== 'string' || !source.fileName.trim()
        || typeof source.mediaType !== 'string' || !source.mediaType.trim()) throw new Error('EXTERNAL_IMPORT_SOURCE_INVALID');
    const discovery = await this.listExternalImporters();
    return { ...discovery, importers: discovery.importers.filter((importer) => importerMatches(importer.descriptor, source)) };
  }

  private async runExternalImporter(
    module: RpgSystemModule,
    importer: ExternalImporter,
    source: ExternalImportSource,
    context: ExternalImportContext,
  ): Promise<ExternalImportResult> {
    if (!source || typeof source.fileName !== 'string' || !source.fileName.trim()
        || typeof source.mediaType !== 'string' || !source.mediaType.trim()
        || !(source.bytes instanceof Uint8Array)) {
      throw new Error('EXTERNAL_IMPORT_SOURCE_INVALID');
    }
    const result = await importer.import(source, context);
    if (!result || !Array.isArray(result.monsters)
        || (result.warnings !== undefined && !Array.isArray(result.warnings))
        || (result.infos !== undefined && !Array.isArray(result.infos))) throw new Error('EXTERNAL_IMPORT_RESULT_INVALID');
    for (const document of result.monsters as readonly CoreMonsterDocument[]) {
      if (!document || document.systemCode !== module.descriptor.code) throw new Error('EXTERNAL_IMPORT_SYSTEM_MISMATCH');
      if (isValidationBlocking(module.validateDocument(document))) throw new Error('EXTERNAL_IMPORT_DOCUMENT_INVALID');
    }
    return result as ExternalImportResult;
  }
}
