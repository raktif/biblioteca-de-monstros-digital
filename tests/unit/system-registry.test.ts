import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { registeredSystems, systemDescriptors } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';

describe('registro gerado de sistemas', () => {
  it('publica descritores síncronos em ordem determinística', () => {
    expect(systemDescriptors.map(({ code }) => code)).toEqual(['add2e', 'fabula_ultima', 'shadowlords3e']);
    expect(systemDescriptors.every(({ portable }) => portable.writeFormatVersion === 2 && portable.readFormatVersions.includes(portable.writeFormatVersion))).toBe(true);
  });

  it('resolve os componentes sob demanda e preserva o descritor do módulo', async () => {
    const registry = new SystemRegistry(registeredSystems);
    expect(registry.get('add2e')?.displayName).toBe('Advanced Dungeons & Dragons 2ª Edição');
    expect(registry.get('unknown')).toBeUndefined();
    expect(() => registry.require('unknown')).toThrow('SYSTEM_NOT_INSTALLED');
    const module = await registry.load('shadowlords3e');
    expect(module.descriptor.code).toBe('shadowlords3e');
    expect(module.descriptor.portable.writeFormatVersion).toBe(2);
    expect(module.descriptor).toBe(registeredSystems.find(({ descriptor }) => descriptor.code === 'shadowlords3e')?.descriptor);
    const isolatedRegistry = new SystemRegistry([{ descriptor: module.descriptor, load: async () => module }]);
    expect(await isolatedRegistry.load('shadowlords3e')).toBe(module);
    expect(isolatedRegistry.list()).toEqual([module.descriptor]);
    const fabulaUltima = await registry.load('fabula_ultima');
    expect(fabulaUltima.descriptor.code).toBe('fabula_ultima');
  });

  it('módulos concretos não consultam o registry global para obter o próprio descriptor', () => {
    for (const modulePath of ['systems/add2e/web/index.ts', 'systems/fabula_ultima/web/index.ts', 'systems/shadowlords3e/web/index.ts']) {
      const source = readFileSync(modulePath, 'utf8');
      expect(source).not.toContain('systemDescriptors');
      expect(source).not.toContain('src/generated/system-registry');
      expect(source).toContain('system-descriptor.generated');
    }
  });

  it('rejeita códigos duplicados', () => {
    const entry = registeredSystems[0];
    if (!entry) throw new Error('fixture do registry ausente');
    expect(() => new SystemRegistry([entry, entry])).toThrow('SYSTEM_CODE_DUPLICATE');
  });
});
