import type { RegisteredSystem } from '../core/systems/registry';
import type { SystemDescriptor } from '../core/systems/system-module';

const systemDescriptor0: SystemDescriptor = {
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
const system0: RegisteredSystem = { descriptor: systemDescriptor0, load: async () => (await import("../../systems/add2e/web/index")).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };

const systemDescriptor1: SystemDescriptor = {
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
const system1: RegisteredSystem = { descriptor: systemDescriptor1, load: async () => (await import("../../systems/shadowlords3e/web/index")).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };

export const systemDescriptors: readonly SystemDescriptor[] = [
  systemDescriptor0,
  systemDescriptor1,
];

export const registeredSystems: readonly RegisteredSystem[] = [
  system0,
  system1,
];

export { SystemRegistry } from '../core/systems/registry';

