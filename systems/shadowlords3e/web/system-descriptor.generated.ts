import type { SystemDescriptor } from '../../../src/core/systems/system-module';

export const systemDescriptor: SystemDescriptor = {
  manifestVersion: 1,
  code: "shadowlords3e",
  displayName: "Shadowlords Mini System 3E",
  moduleVersion: "1.0.0",
  monster: {
    schemaKey: "shadowlords3e.monster",
    currentSchemaVersion: 1,
    supportedSchemaVersions: [
      1
    ]
  },
  portable: {
    readFormatVersions: [
      1,
      2
    ],
    writeFormatVersion: 2,
    contracts: {
      "1": "../../schemas/portable/v1/shadowlords3e-monster.schema.json",
      "2": {
        "1": "contracts/portable/v2/monster-data-v1.schema.json"
      }
    }
  }
};
