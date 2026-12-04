export type PortableStatus = 'active' | 'archived';
export type PortablePackageKind = 'library' | 'monster';
export type PortableSystemCode = 'add2e' | 'shadowlords3e';
export type PortableSchemaKey = 'add2e.monster' | 'shadowlords3e.monster';
export type PortableMonsterFormat = 'biblioteca-de-monstros-digital.add2e.monster' | 'biblioteca-de-monstros-digital.shadowlords3e.monster';
export function portableIdentity(systemCode: string): { systemCode: PortableSystemCode; schemaKey: PortableSchemaKey } {
  if (systemCode === 'add2e') return { systemCode, schemaKey: 'add2e.monster' };
  if (systemCode === 'shadowlords3e') return { systemCode, schemaKey: 'shadowlords3e.monster' };
  throw new Error(`PORTABLE_SYSTEM_UNSUPPORTED: ${systemCode}`);
}
export type PortableImageRef = { path: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; width: number; height: number };
export type PortableSource = { title: string; entry: string | null; page: string | null; notes: string | null };
export type PortableLibrary = { format: 'biblioteca-de-monstros-digital.library'; formatVersion: 1; kind: 'library'; systemCode: PortableSystemCode; schemaKey: PortableSchemaKey; schemaVersion: number; library: { name: string; image: PortableImageRef | null } };
export type PortableMonster = Record<string, unknown> & { name: string; status: PortableStatus; image: PortableImageRef | null; profiles: PortableProfile[]; sources: PortableSource[] };
export type PortableProfile = Record<string, unknown> & { label: string; kind: string; isPrimary: boolean; climates: PortableCodeOther[]; terrains: PortableCodeOther[]; activityPeriods: PortableCodeOther[]; statistics: Record<string, unknown> };
export type PortableCodeOther = { code: string; other: string | null };
export type PortableMonsterEnvelope<T extends PortableMonster = PortableMonster> = { format: PortableMonsterFormat; formatVersion: 1; kind: 'monster'; systemCode: PortableSystemCode; schemaKey: PortableSchemaKey; schemaVersion: number; monster: T };
export type PortableManifest = { format: 'biblioteca-de-monstros-digital.package'; formatVersion: 1; kind: 'package-manifest'; packageKind: PortablePackageKind; systemCode: PortableSystemCode; schemaKey: PortableSchemaKey; schemaVersion: number; exportedAt: string; generator: { name: 'Biblioteca de Monstros Digital'; version: string }; counts: { libraries: number; monsters: number; activeMonsters: number; archivedMonsters: number; images: number; files: number }; totalUncompressedBytes: number; files: Array<{ path: string; role: 'library-data' | 'monster-data' | 'library-image' | 'monster-image'; mediaType: string; size: number; sha256: string }> };
