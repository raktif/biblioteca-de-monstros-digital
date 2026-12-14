import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/valid-monster.json';
import type { FabulaUltimaMonsterDomainV1 } from '../web/generated/monster-v1';
import { buildFabulaUltimaViewModel } from '../web/view-model';

const monster = () => structuredClone(fixture) as FabulaUltimaMonsterDomainV1;

describe('Fábula Ultima viewer presentation model', () => {
  it('uses correctly accented Portuguese fallback labels', () => {
    const document = monster();
    document.species = 'unknown' as FabulaUltimaMonsterDomainV1['species'];
    document.villain = { kind: 'unknown' as FabulaUltimaMonsterDomainV1['villain']['kind'] };
    const model = buildFabulaUltimaViewModel(document);
    expect(model.identity.species).toBe('Outra espécie');
    expect(model.identity.villain).toBe('Outro tipo de vilão');
  });

  it('orders attributes and affinities and keeps crisis separate from maximum HP', () => {
    const model = buildFabulaUltimaViewModel(monster());
    expect(model.attributes.map(({ label }) => label)).toEqual(['DES', 'AST', 'VIG', 'VON']);
    expect(model.affinities.map(({ key }) => key)).toEqual(['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison']);
    expect(model.statistics.hp).toBe(50);
    expect(model.statistics.crisis).toBe(25);
    expect(model.affinities.find(({ key }) => key === 'fire')).toMatchObject({ stateLabel: 'Vulnerável', code: 'VU' });
  });

  it('omits empty phases and optional sections but preserves complete game text', () => {
    const document = monster();
    document.description = '  ';
    document.notes = '';
    document.actions = [];
    document.phases = [{ name: ' ', trigger: null, changes: null, text: null }];
    document.attacks[0]!.text = 'Efeito integral\nCom segunda linha.';
    const model = buildFabulaUltimaViewModel(document);
    expect(model.identity.description).toBeNull();
    expect(model.identity.traitSummary).toBeNull();
    expect(model.sections.notes).toBeNull();
    expect(model.sections.actions).toBeNull();
    expect(model.sections.phases).toBeNull();
    expect(model.sections.attacks[0]?.text).toBe('Efeito integral\nCom segunda linha.');
  });

  it('keeps equipment diagnostics technical and does not infer attack formulas', () => {
    const document = monster();
    document.equipment[0]!.category = 'sword';
    document.equipment[0]!.itemCode = 'armor.brigandine.v1';
    const model = buildFabulaUltimaViewModel(document);
    expect(model.sections.equipment?.[0]).not.toHaveProperty('itemCode');
    expect(model.sections.equipment?.[0]?.category).toBeNull();
    expect(model.technical.equipment[0]).toMatchObject({ itemCode: 'armor.brigandine.v1', catalogReference: 'known', categoryMismatch: true });
    expect(model.sections.attacks[0]).not.toHaveProperty('formula');
    expect(model.sections.attacks[0]?.text).toContain('Descreva aqui');
  });

  it('flags unresolved imported spells for review and never counts traits as used powers', () => {
    const document = monster();
    document.sourceMetadata = { sourceFormat: 'fultimator-json', adapterVersion: 1, unmapped: [
      { path: '/spells', rawJson: '[{"name":"Legado"}]' },
    ] };
    document.traits.push({ name: 'Outro traço', text: 'Não é uma contagem de poderes.' });
    const model = buildFabulaUltimaViewModel(document);
    expect(model.technical.spellsNeedReview).toBe(true);
    expect(model.technical.unresolvedSpells).toHaveLength(1);
    expect(model.technical.sourceMetadata).toEqual({ sourceFormat: 'fultimator-json', adapterVersion: 1 });
    expect(model.powerBudget.used).toBeNull();
    expect(model.powerBudget.remaining).toBeNull();
    expect(model.powerBudget.usedStatus).toBe('not-verified');
  });

  it('preserves condition immunities, localizes weapon categories and flags unknown catalog references', () => {
    const document = monster();
    document.conditionImmunities = ['slow'];
    document.equipment[0]!.kind = 'weapon';
    document.equipment[0]!.category = 'sword';
    document.equipment[0]!.itemCode = 'missing.item';
    const model = buildFabulaUltimaViewModel(document);
    expect(model.sections.conditionImmunities.recorded).toEqual([{ code: 'slow', label: 'Lento' }]);
    expect(model.sections.conditionImmunities.speciesDefaults).toContainEqual({ code: 'poisoned', label: 'Envenenado' });
    expect(model.sections.equipment?.[0]?.category).toBe('Espada');
    expect(model.technical.equipment[0]).toMatchObject({ itemCode: 'missing.item', catalogReference: 'unknown' });
  });

  it('returns null for all empty repeatable sections to support omission', () => {
    const document = monster();
    document.attacks = [];
    document.spells = [];
    document.traits = [];
    document.equipment = [];
    document.actions = [];
    const model = buildFabulaUltimaViewModel(document);
    expect(model.sections).toMatchObject({ attacks: null, spells: null, registeredTraits: null, equipment: null, actions: null });
  });

  it('does not mutate the input document while building the view model', () => {
    const document = monster();
    document.conditionImmunities = ['slow'];
    const before = structuredClone(document);
    buildFabulaUltimaViewModel(document);
    expect(document).toEqual(before);
  });
});
