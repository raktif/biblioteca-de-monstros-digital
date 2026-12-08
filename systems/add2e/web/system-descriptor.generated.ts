import type { SystemDescriptor } from '../../../src/core/systems/system-module';

export const systemDescriptor: SystemDescriptor = {
  manifestVersion: 1,
  code: "add2e",
  displayName: "Advanced Dungeons & Dragons 2ª Edição",
  moduleVersion: "1.0.0",
  monster: {
    schemaKey: "add2e.monster",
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
      "1": "../../schemas/portable/v1/add2e-monster.schema.json",
      "2": {
        "1": "contracts/portable/v2/monster-data-v1.schema.json"
      }
    }
  }
};
