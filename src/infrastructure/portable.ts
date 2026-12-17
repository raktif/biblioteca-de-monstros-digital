import type { ImportInspection, ImportProgress, ImportReport } from '../portable/import-types';
import { cancelPortableImport, executePortableImportBatch, inspectPortableFile } from '../portable/package-import';

export type { ImportInspection, ImportProgress, ImportReport } from '../portable/import-types';

export async function inspectPackage(file: File, targetLibraryId?: string): Promise<{ planId: string; inspection: ImportInspection }> { return inspectPortableFile(file, targetLibraryId); }
export async function importPackageBatch(items: Array<{ planId: string; targetLibraryId?: string; createLibrary?: boolean }>, kind: 'library' | 'monster', onProgress?: (progress: ImportProgress) => void): Promise<ImportReport> { return executePortableImportBatch(items, kind, onProgress); }
export async function cancelImport(planId: string): Promise<void> { cancelPortableImport(planId); }
