export interface DiscoveredSystem {
  code: string;
  systemRoot: string;
  manifestPath: string;
  manifest: {
    manifestVersion: 1;
    code: string;
    displayName: string;
    moduleVersion: string;
    monster: {
      schemaKey: string;
      currentSchemaVersion: number;
      supportedSchemaVersions: number[];
      contracts: Record<string, string>;
    };
    portable: { readFormatVersions: number[]; writeFormatVersion: number; contracts?: Record<number, Record<number, string>> };
    fixtures: { validMonster: string };
  };
  schemas: Array<{ version: number; path: string }>;
}

export function discoverSystems(systemsRoot?: string): Promise<DiscoveredSystem[]>;
export function renderRegistry(entries: DiscoveredSystem[], outputPath?: string): string;
export function generateRegistry(options?: { systemsRoot?: string; outputPath?: string; checkOnly?: boolean }): Promise<{ entries: DiscoveredSystem[]; changed: boolean }>;
