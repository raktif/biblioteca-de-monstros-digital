import { describe, expect, it } from 'vitest';
import original from '../fixtures/orc-hero-original.json';
import expected from '../fixtures/orc-hero-expected.json';
import ekdromoi from '../fixtures/fultimator_samples/ekdromoi-light-type.json';
import ragliacci from '../fixtures/fultimator_samples/ragliacci.json';
import scion from '../fixtures/fultimator_samples/scion-of-darkness.json';
import solarHawk from '../fixtures/fultimator_samples/solar-hawk.json';
import antCaptain from '../fixtures/fultimator_samples/soldier-ant-captain.json';
import stormTroll from '../fixtures/fultimator_samples/storm-troll.json';
import forgotten from '../fixtures/fultimator_samples/the-forgotten.json';
import { fultimatorJsonV1Importer, importFultimatorJsonV1 } from '../importers/fultimator-json-v1';
import { systemModule } from '../web';

const context = {
  monsterId: '33333333-3333-4333-8333-333333333333',
  libraryId: '44444444-4444-4444-8444-444444444444',
  now: '2026-12-09T12:00:00.000Z',
  nextId: () => '55555555-5555-4555-8555-555555555555',
};
const sourceFor = (value: unknown) => ({ fileName: 'orc-hero.json', mediaType: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(value)) });

describe('Fultimator JSON adapter v1', () => {
  it.each([
    ['Ekdromoi light type', ekdromoi, 30, 'construct', 'champion', 2],
    ['Ragliacci', ragliacci, 20, 'humanoid', 'champion', 1],
    ['Scion of Darkness', scion, 50, 'monster', 'champion', 3],
    ['Solar Hawk', solarHawk, 30, 'elemental', 'champion', 3],
    ['Soldier Ant Captain', antCaptain, 5, 'beast', 'elite', undefined],
    ['Storm Troll', stormTroll, 20, 'monster', 'elite', undefined],
    ['The Forgotten', forgotten, 60, 'monster', 'champion', 3],
  ] as const)('imports supplied representative sample %s with normalized rank and without external IDs', (_label, source, level, species, kind, soldiersEquivalent) => {
    const report = importFultimatorJsonV1(sourceFor(source), context);
    const [document] = report.monsters;
    expect(document).toMatchObject({ level, species, rank: { kind, ...(soldiersEquivalent ? { soldiersEquivalent } : {}) } });
    expect(systemModule.validateDocument(document).valid).toBe(true);
    expect(document.spells).toEqual([]);
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/spells', rawJson: JSON.stringify(source.spells) });
    for (const externalField of ['uid', 'createdBy', 'publishedAt', 'published', 'searchString', 'imgurl']) {
      expect(JSON.stringify(document)).not.toContain(externalField);
    }
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_SPELLS_UNRESOLVED', path: '/spells' }),
      expect.objectContaining({ code: 'FULTIMATOR_FIELD_UNMAPPED', path: '/spells' }),
    ]));
  });

  it('uses neutral affinities for an explicitly empty Fultimator affinity map and supports weaponless samples', () => {
    const report = importFultimatorJsonV1(sourceFor(forgotten), context);
    expect(report.monsters[0]?.affinities).toEqual({ physical: 'neutral', air: 'neutral', bolt: 'neutral', dark: 'neutral', earth: 'neutral', fire: 'neutral', ice: 'neutral', light: 'neutral', poison: 'neutral' });

    const weaponless = importFultimatorJsonV1(sourceFor(solarHawk), context).monsters[0];
    expect(weaponless?.equipment.some(({ kind }) => kind === 'weapon')).toBe(false);
  });

  it('registers a versioned JSON importer and maps the complete user-provided Orc Hero export', () => {
    expect(fultimatorJsonV1Importer.descriptor.id).toBe('fabula_ultima.fultimator-json.v1');
    const report = importFultimatorJsonV1(sourceFor(original), context);
    const [document] = report.monsters;
    expect(document).toMatchObject(expected);
    expect(systemModule.validateDocument(document).valid).toBe(true);
    expect(report.warnings.map(({ path }) => path)).toEqual(expect.arrayContaining([
      '/traits', '/weaponattacks/0/weapon/damage', '/extra/def', '/extra/mDef', '/actions/0/spCost', '/weaponattacks/0/targetDefense',
    ]));
    expect(report.infos.map(({ path }) => path)).toEqual(expect.arrayContaining(['/published', '/publishedAt', '/searchString']));
    expect(document.actions).toEqual([
      { name: 'Engage', text: 'Designates one person to be tangled with in a melee. If the target attacks anybody else, they receive a -2 penalty to their attacks.' },
      { name: 'Get up!', text: 'Temporarily revives an orc with 5 hp' },
    ]);
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/actions/0/spCost', rawJson: '"1"' });
    const serialized = JSON.stringify(document);
    for (const externalValue of ['8R9QeJwrGwVgJDRZeYw3', 'm75NPXeazlbcdTlGCPm4QwDBC0X2', 'KG', 'publishedAt', 'published', 'searchString', 'imgurl']) {
      expect(serialized).not.toContain(externalValue);
    }
  });

  it('preserves spCost as unresolved source data and never treats it as PM', () => {
    const sample = { ...original, actions: [{ name: 'Action', text: 'Source text', spCost: '1' }] };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    expect(report.monsters[0]?.actions).toEqual([{ name: 'Action', text: 'Source text' }]);
    expect(report.monsters[0]?.spells).toEqual([]);
    expect(report.monsters[0]?.sourceMetadata?.unmapped).toContainEqual({ path: '/actions/0/spCost', rawJson: '"1"' });
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_SP_COST_UNRESOLVED', path: '/actions/0/spCost' }));
  });

  it('preserves unknown top-level values and malformed extra values instead of dropping them', () => {
    const sample = { ...original, customRule: { text: 'Keep this wording' }, extra: ['unknown adjustment', 2] };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    expect(report.monsters[0]?.sourceMetadata?.unmapped.some(({ path }) => path === '/customRule' || path === '/extra')).toBe(false);
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_FIELD_UNKNOWN', path: '/customRule' }),
      expect.objectContaining({ code: 'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path: '/customRule' }),
      expect.objectContaining({ code: 'FULTIMATOR_EXTRA_UNRESOLVED', path: '/extra' }),
      expect.objectContaining({ code: 'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path: '/extra' }),
    ]));
  });

  it('removes sensitive key classes from preserved values and measures retention limits in UTF-8 bytes', () => {
    const sample = {
      ...original,
      extra: { customData: { ssn: '123-45-6789' }, unexpected: 'not retained' },
      weapon: { name: 'Waraxe', damage: String.fromCharCode(0x00e9).repeat(3000) },
      weaponattacks: [{ name: 'Unparsed', customData: {
        description: 'safe', apiKey: 'secret-a', accessToken: 'secret-b', phoneNumber: '+15555550100', owner: 'Private Person',
        passportNumber: 'P123456', taxId: 'TAX-123', birthPlace: 'Private City', contact: 'person@example.invalid',
        ssn: '123-45-6789', sin: 'SIN-123', nino: 'AB123456C', cpf: '123.456.789-00', cnpj: '12.345.678/0001-00', rg: '12.345.678-9',
      } }],
    };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    const retained = report.monsters[0]?.sourceMetadata?.unmapped ?? [];
    expect(retained.find(({ path }) => path === '/weaponattacks/0')?.rawJson).toBe('{"name":"Unparsed","customData":{"description":"safe"}}');
    expect(retained.some(({ path }) => path.startsWith('/extra/'))).toBe(false);
    expect(retained.some(({ path }) => path === '/weapon/damage')).toBe(false);
    expect(report.warnings.map(({ code, path }) => `${code}:${path}`)).toEqual(expect.arrayContaining([
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/apiKey',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/accessToken',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/phoneNumber',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/owner',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/passportNumber',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/taxId',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/birthPlace',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/contact',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/ssn',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/sin',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/nino',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/cpf',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/cnpj',
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/weaponattacks/0/customData/rg',
      'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED:/extra/customData',
      'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED:/extra/unexpected',
      'FULTIMATOR_UNMAPPED_TOO_LARGE:/weapon/damage',
    ]));
    const serialized = JSON.stringify(report.monsters[0]);
    for (const personalValue of ['secret-a', '+15555550100', 'P123456', 'TAX-123', 'Private City', 'person@example.invalid', '123-45-6789', 'SIN-123', 'AB123456C', '123.456.789-00', '12.345.678/0001-00', '12.345.678-9']) {
      expect(serialized).not.toContain(personalValue);
    }
  });

  it('does not report soldiersEquivalent as unknown when it is applicable to a champion', () => {
    const report = importFultimatorJsonV1(sourceFor({ ...original, rank: 'champion', soldiersEquivalent: 4 }), context);
    expect(report.monsters[0]?.rank).toEqual({ kind: 'champion', soldiersEquivalent: 4 });
    expect(report.warnings.some(({ code, path }) => code === 'FULTIMATOR_FIELD_UNKNOWN' && path === '/soldiersEquivalent')).toBe(false);
  });

  it.each([
    ['an invalid champion suffix', 'champion0', undefined, 'FULTIMATOR_ENUM_UNKNOWN: /rank'],
    ['a champion count above the supported range', 'champion10000', undefined, 'FULTIMATOR_FIELD_INVALID: /rank'],
    ['a conflicting champion suffix and count', 'champion2', 3, 'FULTIMATOR_FIELD_CONFLICT: /rank/soldiersEquivalent'],
  ])('rejects %s without silently changing the rank', (_label, rank, soldiersEquivalent, message) => {
    expect(() => importFultimatorJsonV1(sourceFor({ ...original, rank, soldiersEquivalent }), context)).toThrow(message);
  });

  it('associates a normalized weapon attack with its known weapon only when mechanics are explicit', () => {
    const sample = { ...original, weaponattacks: [{
      name: 'Waraxe', weapon: 'Waraxe', range: 'melee', targetDefense: 'defense', damageType: 'physical', text: 'Documented attack text',
    }] };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    expect(report.monsters[0]?.attacks).toEqual([{
      name: 'Waraxe', weaponItemCode: 'basic.waraxe', range: 'melee', targetDefense: 'defense', damageType: 'physical', condition: null, text: 'Documented attack text',
    }]);

    const incomplete = importFultimatorJsonV1(sourceFor({ ...original, weaponattacks: [{ name: 'Unknown shape', damage: 14, createdBy: 'private' }] }), context);
    expect(incomplete.monsters[0]?.attacks).toEqual([]);
    expect(incomplete.monsters[0]?.sourceMetadata?.unmapped).toContainEqual(expect.objectContaining({ path: '/weaponattacks/0' }));
    expect(JSON.stringify(incomplete.monsters[0])).not.toContain('private');
    expect(incomplete.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_ATTACK_UNMAPPED', path: '/weaponattacks/0' }));
  });

  it('does not replace an invalid explicit target defense with a derived value', () => {
    const sample = { ...original, weaponattacks: [{ ...original.weaponattacks[0], targetDefense: 'magic' }] };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    expect(report.monsters[0]?.attacks).toEqual([]);
    expect(report.monsters[0]?.sourceMetadata?.unmapped).toContainEqual(expect.objectContaining({ path: '/weaponattacks/0' }));
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_TARGET_DEFENSE_UNKNOWN', path: '/weaponattacks/0/targetDefense' }),
      expect.objectContaining({ code: 'FULTIMATOR_ATTACK_UNMAPPED', path: '/weaponattacks/0' }),
    ]));
  });

  it('ignores external identifiers, creator data, search indexes and remote image URLs', () => {
    const sample = { ...original, uid: 'remote-uid', id: 'remote-id', createdBy: 'user@example.invalid', searchString: ['private index'], imgurl: 'https://example.invalid/image.png' };
    const report = importFultimatorJsonV1(sourceFor(sample), context);
    expect(JSON.stringify(report.monsters[0])).not.toContain('remote-uid');
    expect(JSON.stringify(report.monsters[0])).not.toContain('remote-id');
    expect(JSON.stringify(report.monsters[0])).not.toContain('user@example.invalid');
    expect(JSON.stringify(report.monsters[0])).not.toContain('private index');
    expect(report.monsters[0]?.image).toBeNull();
    expect(report.infos.map(({ path }) => path)).toEqual(expect.arrayContaining(['/searchString', '/imgurl']));
    expect(report.warnings.map(({ code, path }) => `${code}:${path}`)).toEqual(expect.arrayContaining([
      'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/uid', 'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/id', 'FULTIMATOR_SENSITIVE_FIELD_REMOVED:/createdBy',
    ]));
  });

  it.each([
    ['wrong discriminant', { ...original, dataType: 'monster' }, 'FULTIMATOR_DATA_TYPE_UNSUPPORTED'],
    ['unknown species', { ...original, species: 'Unverified species' }, 'FULTIMATOR_ENUM_UNKNOWN: /species'],
    ['nonnumeric level', { ...original, lvl: 'twenty' }, 'FULTIMATOR_FIELD_INVALID: /lvl'],
    ['numeric description', { ...original, description: 42 }, 'FULTIMATOR_FIELD_INVALID: /description'],
    ['object image URL', { ...original, imgurl: { url: 'https://example.invalid' } }, 'FULTIMATOR_FIELD_INVALID: /imgurl'],
  ])('rejects %s without coercing values', (_label, value, error) => {
    expect(() => importFultimatorJsonV1(sourceFor(value), context)).toThrow(error as string);
  });

  it('rejects duplicate keys, excessive depth, invalid UTF-8 and oversized files', () => {
    const bytes = (text: string) => ({ fileName: 'source.json', mediaType: 'application/json', bytes: new TextEncoder().encode(text) });
    expect(() => importFultimatorJsonV1(bytes('{"dataType":"npc","dataType":"npc"}'), context)).toThrow('FULTIMATOR_JSON_DUPLICATE_KEY');
    const deep = `${'{"dataType":"npc","x":'.repeat(34)}null${'}'.repeat(34)}`;
    expect(() => importFultimatorJsonV1(bytes(deep), context)).toThrow('FULTIMATOR_JSON_TOO_DEEP');
    expect(() => importFultimatorJsonV1({ ...bytes('{}'), bytes: new Uint8Array([0xff, 0xfe]) }, context)).toThrow('FULTIMATOR_JSON_INVALID');
    expect(() => importFultimatorJsonV1({ ...bytes('{}'), bytes: new Uint8Array(5 * 1024 * 1024 + 1) }, context)).toThrow('FULTIMATOR_JSON_TOO_LARGE');
  });

  it('rejects non-finite JSON number lexemes instead of normalizing them to null', () => {
    const source = JSON.stringify(original).replace('"def":2', '"def":1e999');
    expect(() => importFultimatorJsonV1({ fileName: 'overflow.json', mediaType: 'application/json', bytes: new TextEncoder().encode(source) }, context))
      .toThrow('FULTIMATOR_JSON_INVALID');
    const unsafeInteger = JSON.stringify(original).replace('"def":2', '"def":9007199254740993');
    expect(() => importFultimatorJsonV1({ fileName: 'unsafe-integer.json', mediaType: 'application/json', bytes: new TextEncoder().encode(unsafeInteger) }, context))
      .toThrow('FULTIMATOR_JSON_INVALID');
  });

  it('retains all values within configured source limits without truncating arrays or nested objects', () => {
    const special = Array.from({ length: 129 }, (_, index) => `effect-${index}`);
    let nested: Record<string, unknown> = { leaf: 'kept' };
    for (let depth = 0; depth < 10; depth += 1) nested = { child: nested };
    const report = importFultimatorJsonV1(sourceFor({ ...original, weaponattacks: [{ name: 'Unparsed attack', special, nested }] }), context);
    const raw = report.monsters[0]?.sourceMetadata?.unmapped.find(({ path }) => path === '/weaponattacks/0')?.rawJson;
    expect(raw).toBe(JSON.stringify({ name: 'Unparsed attack', special, nested }));
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_FIELD_UNMAPPED', path: '/weaponattacks/0' }));
  });

  it('bounds retained unresolved source values and reports values that exceed the budget', () => {
    const weaponattacks = Array.from({ length: 40 }, (_, index) => ({ name: `Unknown shape ${index}`, damage: 12 }));
    const report = importFultimatorJsonV1(sourceFor({ ...original, weaponattacks }), context);
    expect(report.monsters[0]?.sourceMetadata?.unmapped.length).toBeLessThanOrEqual(32);
    expect(report.warnings.some(({ code }) => code === 'FULTIMATOR_UNMAPPED_LIMIT')).toBe(true);
    expect(systemModule.validateDocument(report.monsters[0]).valid).toBe(true);
  });
});
