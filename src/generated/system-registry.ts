import type { RegisteredSystem } from '../core/systems/registry';
import type { SystemDescriptor } from '../core/systems/system-module';

import { systemDescriptor as systemDescriptor0 } from "../../systems/add2e/web/system-descriptor.generated";
import { systemDescriptor as systemDescriptor1 } from "../../systems/fabula_ultima/web/system-descriptor.generated";
import { systemDescriptor as systemDescriptor2 } from "../../systems/shadowlords3e/web/system-descriptor.generated";

const system0: RegisteredSystem = { descriptor: systemDescriptor0, load: async () => (await import("../../systems/add2e/web/index")).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };

const system1: RegisteredSystem = { descriptor: systemDescriptor1, load: async () => (await import("../../systems/fabula_ultima/web/index")).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };

const system2: RegisteredSystem = { descriptor: systemDescriptor2, load: async () => (await import("../../systems/shadowlords3e/web/index")).systemModule as unknown as import('../core/systems/system-module').RpgSystemModule };

export const systemDescriptors: readonly SystemDescriptor[] = [
  systemDescriptor0,
  systemDescriptor1,
  systemDescriptor2,
];

export const registeredSystems: readonly RegisteredSystem[] = [
  system0,
  system1,
  system2,
];

export { SystemRegistry } from '../core/systems/registry';

