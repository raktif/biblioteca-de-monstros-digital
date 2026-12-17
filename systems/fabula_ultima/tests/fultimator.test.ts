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
    expect(document.spells.length).toBe(Array.isArray(source.spells) ? source.spells.length : source.spells ? 1 : 0);
    expect(document.spells.every((spell) => typeof spell.name === 'string' && Boolean(spell.name))).toBe(true);
    for (const externalField of ['uid', 'createdBy', 'publishedAt', 'published', 'searchString', 'imgurl']) {
      expect(JSON.stringify(document)).not.toContain(externalField);
    }
  });

  it('uses neutral affinities for an explicitly empty Fultimator affinity map and supports weaponless samples', () => {
    const report = importFultimatorJsonV1(sourceFor(forgotten), context);
    expect(report.monsters[0]?.affinities).toEqual({ physical: 'neutral', air: 'neutral', bolt: 'neutral', dark: 'neutral', earth: 'neutral', fire: 'neutral', ice: 'neutral', light: 'neutral', poison: 'neutral' });

    const weaponless = importFultimatorJsonV1(sourceFor(solarHawk), context).monsters[0];
    expect(weaponless?.equipment.some(({ kind }) => kind === 'weapon')).toBe(false);
  });

  it('maps Fultimator affinity codes and preserves unsupported codes for review', () => {
    const source = {
      ...original,
      affinities: { physical: 'rs', wind: 'vu', bolt: 'im', dark: 'ab', fire: 'unknown' },
    };
    const report = importFultimatorJsonV1(sourceFor(source), context);
    expect(report.monsters[0]?.affinities).toMatchObject({
      physical: 'resistant', air: 'vulnerable', bolt: 'immune', dark: 'absorbed', fire: 'neutral',
    });
    expect(report.monsters[0]?.sourceMetadata?.unmapped).toContainEqual({ path: '/affinities/fire', rawJson: '"unknown"' });
  });

  it('maps distance and wind attack values and every recognized condition immunity', () => {
    const source = {
      ...original,
      attacks: [{ name: 'Wind strike', range: 'distance', type: 'wind', targetDefense: 'magicDefense' }],
      weaponattacks: [],
      immunities: { shaken: true, dazed: true, enraged: true, poisoned: true, weak: true, slow: true, custom: true },
    };
    const report = importFultimatorJsonV1(sourceFor(source), context);
    expect(report.monsters[0]?.attacks).toEqual([{
      name: 'Wind strike', range: 'ranged', targetDefense: 'magicDefense', damageType: 'air', condition: null, text: null,
    }]);
    expect(report.monsters[0]?.conditionImmunities).toEqual(['shaken', 'dazed', 'enraged', 'poisoned', 'weak', 'slow']);
    expect(report.monsters[0]?.sourceMetadata?.unmapped).toContainEqual({ path: '/immunities/custom', rawJson: 'true' });
  });

  it('validates embedded Fultimator images and returns accepted data URLs for local storage', () => {
    const image = 'data:image/jpeg;base64,/9j/2Q==';
    const accepted = importFultimatorJsonV1(sourceFor({ ...original, imgurl: image }), context);
    expect(accepted.imageDataUrls).toEqual([image]);
    expect(accepted.infos?.some(({ code }) => code === 'FULTIMATOR_REMOTE_IMAGE_IGNORED')).toBe(false);

    for (const imgurl of ['data:image/gif;base64,R0lGODlh', 'data:image/png;base64,/9j/2Q==', 'data:image/jpeg;base64,%%%']) {
      const rejected = importFultimatorJsonV1(sourceFor({ ...original, imgurl }), context);
      expect(rejected.imageDataUrls).toEqual([null]);
      expect(rejected.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_IMAGE_INVALID', path: '/imgurl' }));
      expect(systemModule.validateDocument(rejected.monsters[0]).valid).toBe(true);
    }
  });

  it('keeps Fultimator traits, special rules, notes, shields, attacks, and spells visible in matching fields', () => {
    const source = {
      ...original,
      traits: 'Persistente, Astuto',
      special: [{ name: 'Voo', effect: 'Pode voar sobre obstáculos.' }],
      notes: { name: 'Aliados', effect: 'Entra acompanhado por dois guardas.' },
      shield: { name: 'Escudo de Bronze', category: 'heavy', hands: 1 },
      attacks: [{ name: 'Golpe', range: 'melee', type: 'physical', targetDefense: 'defense', flatdmg: '5', special: ['Empurra o alvo.'] }],
      spells: [{ name: 'Rajada', mp: '10', type: 'offensive', target: 'Uma criatura', range: 'melee', duration: 'Instantânea', damagetype: 'fire', attr1: 'will', attr2: 'insight', effect: 'Causa dano de fogo.' }],
    };
    const [document] = importFultimatorJsonV1(sourceFor(source), context).monsters;
    expect(document.traitSummary).toBe('Persistente, Astuto');
    expect(document.traits).toEqual([]);
    expect(document.actions).toContainEqual({ name: 'Voo', text: 'Pode voar sobre obstáculos.' });
    expect(document.notes).toContain('Aliados: Entra acompanhado por dois guardas.');
    expect(document.equipment).toContainEqual(expect.objectContaining({ kind: 'shield', itemCode: 'shield.bronze.v1', name: 'Escudo de Bronze', hands: 1, notes: null }));
    expect(document.attacks[0]?.damageExtra).toBe(true);
    expect(document.attacks[0]?.text).not.toContain('Dano adicional: 5');
    expect(document.attacks[0]?.text).toContain('Empurra o alvo.');
    expect(document.spells).toEqual([expect.objectContaining({ name: 'Rajada', cost: { kind: 'fixed', value: 10 }, offensive: true })]);
    expect(document.spells[0]?.text).toContain('Causa dano de fogo.');
    expect(document.spells[0]?.text).toContain('Atributos: will + insight');
    expect(document.spells[0]?.text).toContain('Alcance: melee');
  });

  it('preserves unsafe spell cost strings without converting them to an imprecise number', () => {
    const rawMp = '9007199254740993';
    const [document] = importFultimatorJsonV1(sourceFor({ ...original, spells: [{ name: 'Unsafe cost', mp: rawMp, range: 'distance' }] }), context).monsters;
    expect(document.spells[0]?.cost.value).toBeNull();
    expect(document.spells[0]?.text).toContain(`Custo de origem (não convertido): ${rawMp}`);
    expect(document.spells[0]?.text).toContain('Alcance: distance');
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/spells/0/mp', rawJson: JSON.stringify(rawMp) });
  });

  it('preserves unknown spell fields while removing prototype keys from nested source data', () => {
    const customRule = JSON.parse('{"description":"Retain this rule","__proto__":{"polluted":true},"constructor":"unsafe"}');
    const report = importFultimatorJsonV1(sourceFor({
      dataType: 'npc', name: 'Spell Review', lvl: 5, species: 'Humanoid', rank: 'soldier', traits: '',
      attributes: { might: 8, dexterity: 8, insight: 8, will: 8 },
      spells: [{ name: 'Arcane Seal', mp: '5', customRule }],
    }), context);
    const [document] = report.monsters;

    expect(document.sourceMetadata?.unmapped).toContainEqual({
      path: '/spells/0/customRule', rawJson: '{"description":"Retain this rule"}',
    });
    expect(report.warnings).toContainEqual(expect.objectContaining({
      code: 'FULTIMATOR_FIELD_UNMAPPED', path: '/spells/0/customRule',
    }));
    expect(JSON.stringify(document.sourceMetadata?.unmapped)).not.toContain('polluted');
    expect(JSON.stringify(document.sourceMetadata?.unmapped)).not.toContain('unsafe');
  });

  it('reports and retains non-text special values in attacks and spells and reports malformed top-level special entries', () => {
    const source = {
      ...original,
      attacks: [{ name: 'Special attack', range: 'melee', type: 'physical', targetDefense: 'defense', special: ['visible text', { note: 'object' }, 9] }],
      spells: [{ name: 'Special spell', mp: '1', special: ['visible text', { note: 'object' }, 9] }],
      special: ['unstructured text', { text: 'object without name' }, 9],
    };
    const report = importFultimatorJsonV1(sourceFor(source), context);
    const document = report.monsters[0]!;
    expect(document.attacks[0]?.text).toContain('visible text');
    expect(document.spells[0]?.text).toContain('visible text');
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/attacks/0/special/1', rawJson: '{"note":"object"}' });
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/attacks/0/special/2', rawJson: '9' });
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/spells/0/special/1', rawJson: '{"note":"object"}' });
    expect(document.sourceMetadata?.unmapped).toContainEqual({ path: '/spells/0/special/2', rawJson: '9' });
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path: '/special/0' }),
      expect.objectContaining({ code: 'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path: '/special/1' }),
      expect.objectContaining({ code: 'FULTIMATOR_SOURCE_FIELD_NOT_RETAINED', path: '/special/2' }),
    ]));
  });

  it.each([
    ['missing values', undefined, 'soldier', 'none'],
    ['empty values', { rank: '', villain: '' }, 'soldier', 'none'],
    ['whitespace values', { rank: '  ', villain: '  ' }, 'soldier', 'none'],
  ])('defaults %s to soldier rank and no villain', (_label, overrides, rank, villain) => {
    const { rank: _rank, villain: _villain, ...withoutRankOrVillain } = original;
    const source = { ...withoutRankOrVillain, ...overrides };
    const [document] = importFultimatorJsonV1(sourceFor(source), context).monsters;
    expect(document).toMatchObject({ rank: { kind: rank }, villain: { kind: villain } });
    expect(systemModule.validateDocument(document).valid).toBe(true);
  });

  it.each([
    ['unknown rank', { rank: 'ordinary' }, 'FULTIMATOR_ENUM_UNKNOWN: /rank'],
    ['unknown villain', { villain: 'absolute' }, 'FULTIMATOR_ENUM_UNKNOWN: /villain'],
  ])('still rejects %s', (_label, overrides, error) => {
    expect(() => importFultimatorJsonV1(sourceFor({ ...original, ...overrides }), context)).toThrow(error);
  });

  it('registers a versioned JSON importer and maps the complete user-provided Orc Hero export', () => {
    expect(fultimatorJsonV1Importer.descriptor.id).toBe('fabula_ultima.fultimator-json.v1');
    const report = importFultimatorJsonV1(sourceFor(original), context);
    const [document] = report.monsters;
    expect(document).toMatchObject({
      ...expected,
      traits: [],
      traitSummary: 'Bold, Commanding, Ruthless',
      sourceMetadata: { ...expected.sourceMetadata, unmapped: expected.sourceMetadata.unmapped.filter(({ path }) => !['/weaponattacks/0/special', '/weaponattacks/0/weapon/damage', '/extra/hp'].includes(path)) },
    });
    expect(systemModule.validateDocument(document).valid).toBe(true);
    expect(report.warnings.map(({ path }) => path)).toEqual(expect.arrayContaining([
      '/extra/init', '/extra/precision', '/actions/0/spCost', '/weaponattacks/0/targetDefense',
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

  it('defaults basic attacks to Defense, recognizes an explicit Magic Defense target, and leaves conflicting text unmapped', () => {
    const defaultDefense = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Flame strike', range: 'melee', type: 'fire', itemType: 'basic', attr1: 'might', attr2: 'will' }],
      weaponattacks: [],
    }), context);
    expect(defaultDefense.monsters[0]?.attacks[0]?.targetDefense).toBe('defense');
    expect(defaultDefense.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_TARGET_DEFENSE_DERIVED', path: '/attacks/0/targetDefense' }));

    const englishMagicDefense = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Sigil Of Wrath', range: 'distance', type: 'dark', itemType: 'basic', special: ['This attack targets Magic Defense instead of Defense.'] }],
      weaponattacks: [],
    }), context);
    expect(englishMagicDefense.monsters[0]?.attacks[0]?.targetDefense).toBe('magicDefense');

    const portugueseMagicDefense = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Sopro Arcano', range: 'distance', type: 'wind', itemType: 'basic', special: ['Este ataque tem como alvo a Defesa Mágica.'] }],
      weaponattacks: [],
    }), context);
    expect(portugueseMagicDefense.monsters[0]?.attacks[0]?.targetDefense).toBe('magicDefense');

    const explicitValueWins = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Explicit Defense', range: 'melee', type: 'physical', itemType: 'basic', targetDefense: 'defense', special: ['This attack targets Magic Defense.'] }],
      weaponattacks: [],
    }), context);
    expect(explicitValueWins.monsters[0]?.attacks[0]?.targetDefense).toBe('defense');
    expect(explicitValueWins.warnings).toContainEqual(expect.objectContaining({ code: 'FULTIMATOR_TARGET_DEFENSE_CONFLICT', path: '/attacks/0/targetDefense' }));

    const conflict = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Conflicting attack', range: 'melee', type: 'physical', itemType: 'basic', special: ['This attack targets Magic Defense. This attack targets Defense.'] }],
      weaponattacks: [],
    }), context);
    expect(conflict.monsters[0]?.attacks).toEqual([]);
    expect(conflict.monsters[0]?.sourceMetadata?.unmapped).toContainEqual(expect.objectContaining({ path: '/attacks/0' }));
    expect(conflict.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_TARGET_DEFENSE_AMBIGUOUS', path: '/attacks/0/targetDefense' }),
      expect.objectContaining({ code: 'FULTIMATOR_ATTACK_UNMAPPED', path: '/attacks/0' }),
    ]));
  });

  it.each([
    ['English denial of Magic Defense', 'This attack does not target Magic Defense.'],
    ['English denial of Defense', 'This attack does not target Defense.'],
    ['Portuguese denial of Magic Defense', 'Este ataque n\u00e3o tem como alvo Defesa M\u00e1gica.'],
    ['Portuguese denial of Defense', 'Este ataque n\u00e3o tem como alvo Defesa.'],
  ])('does not infer a target from a negated target statement: %s', (_label, text) => {
    const report = importFultimatorJsonV1(sourceFor({
      ...original,
      attacks: [{ name: 'Negated target', range: 'melee', type: 'physical', itemType: 'basic', special: [text] }],
      weaponattacks: [],
    }), context);
    expect(report.monsters[0]?.attacks).toEqual([]);
    expect(report.monsters[0]?.sourceMetadata?.unmapped).toContainEqual(expect.objectContaining({ path: '/attacks/0' }));
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FULTIMATOR_TARGET_DEFENSE_AMBIGUOUS', path: '/attacks/0/targetDefense' }),
      expect.objectContaining({ code: 'FULTIMATOR_ATTACK_UNMAPPED', path: '/attacks/0' }),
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
