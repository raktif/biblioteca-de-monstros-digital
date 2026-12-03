import type { RpgSystemModule, SystemCode, SystemDescriptor } from './system-module';

export interface RegisteredSystem {
  descriptor: SystemDescriptor;
  load(): Promise<RpgSystemModule>;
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
}
