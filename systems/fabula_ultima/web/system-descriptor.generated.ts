import type { SystemDescriptor } from '../../../src/core/systems/system-module';

export const systemDescriptor: SystemDescriptor = {
  manifestVersion: 1,
  code: "fabula_ultima",
  displayName: "Fábula Última",
  moduleVersion: "0.1.0",
  monster: {
    schemaKey: "fabula_ultima.monster",
    currentSchemaVersion: 1,
    supportedSchemaVersions: [
      1
    ]
  },
  portable: {
    readFormatVersions: [
      2
    ],
    writeFormatVersion: 2,
    contracts: {
      "2": {
        "1": "contracts/portable/v2/monster-data-v1.schema.json"
      }
    }
  }
};
