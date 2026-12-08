import { describe, expect, it } from 'vitest';
import type { ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import { systemModule } from '../../systems/shadowlords3e/web';
import fixture from '../../systems/shadowlords3e/fixtures/valid-monster.json';

describe('Shadowlords web projection parity fixture', () => {
  it('projects the same secondary label, searchable labels, and deduplicated facets as Rust', () => {
    const projection = systemModule.project(fixture as unknown as ShadowlordsMonster);

    expect(projection.secondaryLabel).toBe('Humanoide monstruoso · guerreiro tribal');
    expect(projection.searchText).toEqual([
      'Bugbear',
      'Humanoide monstruoso',
      'guerreiro tribal',
      'Vigia comum',
      'Bugbear chefe',
    ]);
    expect(projection.facets).toEqual([
      { key: 'activity_period', value: 'night' },
      { key: 'terrain', value: 'swamps' },
    ]);
  });

  it.each([
    { label: '\u0085', included: false, description: 'NEL is Rust whitespace' },
    { label: '\u2028', included: false, description: 'Unicode line separator is Rust whitespace' },
    { label: '\uFEFF', included: true, description: 'BOM is not Rust whitespace' },
    { label: '\u001C', included: true, description: 'information separator is not Rust whitespace' },
    { label: '\u0085\u001C', included: true, description: 'a label with one non-whitespace code point is retained' },
  ])('matches Rust whitespace semantics: $description', ({ label, included }) => {
    const document = structuredClone(fixture) as unknown as ShadowlordsMonster;
    document.profiles[0].label = label;

    const projection = systemModule.project(document);

    expect(projection.searchText.includes(label)).toBe(included);
  });
});
