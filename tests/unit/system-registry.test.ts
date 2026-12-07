import { describe, expect, it } from 'vitest';
import { registeredSystems, systemDescriptors } from '../../src/generated/system-registry';
import { SystemRegistry } from '../../src/core/systems/registry';

describe('registro gerado de sistemas', () => {
  it('publica descritores síncronos em ordem determinística', () => {
    expect(systemDescriptors.map(({ code }) => code)).toEqual(['add2e', 'shadowlords3e']);
    expect(systemDescriptors.every(({ portable }) => portable.writeFormatVersion === 2 && portable.readFormatVersions.includes(1) && portable.readFormatVersions.includes(2))).toBe(true);
  });

  it('resolve os componentes sob demanda e preserva o descritor do módulo', async () => {
    const registry = new SystemRegistry(registeredSystems);
    expect(registry.get('add2e')?.displayName).toBe('Advanced Dungeons & Dragons 2ª Edição');
    expect(registry.get('unknown')).toBeUndefined();
    expect(() => registry.require('unknown')).toThrow('SYSTEM_NOT_INSTALLED');
    const module = await registry.load('shadowlords3e');
    expect(module.descriptor.code).toBe('shadowlords3e');
    expect(module.descriptor.portable.writeFormatVersion).toBe(2);
  });

  it('rejeita códigos duplicados', () => {
    const entry = registeredSystems[0];
    if (!entry) throw new Error('fixture do registry ausente');
    expect(() => new SystemRegistry([entry, entry])).toThrow('SYSTEM_CODE_DUPLICATE');
  });
});
