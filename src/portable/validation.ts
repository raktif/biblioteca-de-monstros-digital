import { validateManifestPortable, validateLibraryPortable, validatePortableV2Manifest, validatePortableV2Library } from '../generated/ajv-portable-validators';
import type { PortableManifest, PortableLibrary } from './types';

export interface PortableValidation { valid: boolean; issues: string[] }

function issuesOf(errors: { instancePath: string; message?: string }[] | null | undefined): string[] {
  return (errors ?? []).map((error) => `${error.instancePath || '/'}: ${error.message ?? 'valor inválido.'}`);
}

export function validatePortableLibrary(value: unknown): PortableValidation {
  if ((value as { formatVersion?: number })?.formatVersion === 2) {
    const valid = validatePortableV2Library(value);
    return { valid, issues: issuesOf(validatePortableV2Library.errors) };
  }
  const valid = validateLibraryPortable(value);
  return { valid, issues: issuesOf(validateLibraryPortable.errors) };
}

export function validatePortableManifest(value: unknown): PortableValidation {
  if ((value as { formatVersion?: number })?.formatVersion === 2) {
    const valid = validatePortableV2Manifest(value);
    return { valid, issues: issuesOf(validatePortableV2Manifest.errors) };
  }
  const valid = validateManifestPortable(value);
  return { valid, issues: issuesOf(validateManifestPortable.errors) };
}

export function assertPortableLibrary(value: unknown): asserts value is PortableLibrary {
  const result = validatePortableLibrary(value);
  if (!result.valid) throw new Error(result.issues.join('\n'));
}

export function assertPortableManifest(value: unknown): asserts value is PortableManifest {
  const result = validatePortableManifest(value);
  if (!result.valid) throw new Error(result.issues.join('\n'));
}
