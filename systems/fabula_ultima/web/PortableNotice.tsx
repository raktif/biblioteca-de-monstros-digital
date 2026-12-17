import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import { calculateFabulaUltima, type MonsterBonuses } from './calculations';
import { attributeDice, attributePairOptions, attackRanges, conditionLabel, conditions, damageTypes, equipmentKinds, handCounts, ranks, species, targetDefenses, weaponCategories, villains } from './vocabularies';
import { validateFabulaUltima } from './validation';
import equipmentCatalog from '../catalogs/v1/equipment.json';
import npcSpellsCatalog from '../catalogs/v1/npc-spells.json';
import { buildFabulaUltimaViewModel } from './view-model';

type Monster = FabulaUltimaMonsterDomainV1 & { bonuses?: MonsterBonuses };
type StructuredPower = { name: string; text: string | null; budgetCost: number };
type EditorProps = SystemEditorProps<Monster> & { structuredPowerUsed?: number; structuredPowers?: readonly StructuredPower[]; structuredAttacks?: readonly Record<string, any>[]; structuredSpells?: readonly Record<string, any>[]; onStructuredPowerChange?(index: number, key: string, value: unknown): void; onStructuredPowerListChange?(sourceIndices: number[]): void; onPowerIncrementChange?(kind: 'hp' | 'mp', count: number): void; onStructuredAttackChange?(index: number, key: string, value: unknown): void; onStructuredSpellChange?(index: number, key: string, value: unknown): void; onStructuredListChange?(list: 'attacks' | 'spells', sourceIndices: number[]): void };
type DisplayPower = { name: string; text: string | null; budgetCost: number };
const affinityIconGlyphs = { physical: 'p', air: 'a', bolt: 'b', dark: 'd', earth: 'e', fire: 'f', ice: 'i', light: 'l', poison: 't' } as const;
const defaultMonsterBonuses: MonsterBonuses = { defense: '0/0', initiative: false, precision: false, magic: false, extraInitiative: 0 };
const defenseBonusOptions = [
  ['0/0', '+0 DEF / +0 DEF M', 0], ['1/2', '+1 DEF / +2 DEF M', 0], ['2/1', '+2 DEF / +1 DEF M', 0],
  ['3/3', '+3 DEF / +3 DEF M', 1], ['2/4', '+2 DEF / +4 DEF M', 1], ['4/2', '+4 DEF / +2 DEF M', 1],
] as const;

type ViewerProps = SystemViewerProps<Monster> & { previewMode?: boolean; structuredPowers?: readonly { budgetCost: number }[]; displayPowers?: readonly DisplayPower[]; structuredAttacks?: readonly Record<string, any>[]; structuredSpells?: readonly Record<string, any>[] };
const labels = { might: 'Vigor', dexterity: 'Destreza', insight: 'Astúcia', will: 'Vontade', physical: 'Físico', air: 'Ar', bolt: 'Raio', dark: 'Trevas', earth: 'Terra', fire: 'Fogo', ice: 'Gelo', light: 'Luz', poison: 'Veneno' } as const;
const catalogEntry = (code: string | null | undefined) => equipmentCatalog.items.find((item) => item.code === code);
const spellDurations = [['', 'Selecione'], ['Instantânea', 'Instantânea'], ['Cena', 'Cena']] as const;
type CatalogStatRule = { kind: string; value?: number; attribute?: string; modifier?: number };
function equipmentStatLabel(rule: CatalogStatRule, fallback: 'dexterity' | 'insight') {
  if (rule.kind === 'fixed') return String(rule.value ?? 0);
  const attribute = rule.attribute ?? fallback;
  const label = attribute === 'dexterity' ? 'dado atual de DES' : 'dado atual de AST';
  const modifier = rule.modifier ?? 0;
  return `${label}${modifier === 0 ? '' : ` ${modifier > 0 ? '+' : ''}${modifier}`}`;
}
function adjustDamageFormula(formula: unknown, amount: number) {
  const match = /^RA \+ (\d+)$/.exec(String(formula ?? ''));
  return match ? `RA + ${Math.max(0, Number(match[1]) + amount)}` : formula;
}

function Field({ label, value, onChange, type = 'text', min, max, maxLength, readOnly = false, error }: { label: string; value: string | number; onChange(value: string): void; type?: string; min?: number; max?: number; maxLength?: number; readOnly?: boolean; error?: string }) {
  return <label className={error ? 'fu-invalid-field' : undefined}>{label}<input className={error ? 'invalid' : undefined} aria-invalid={Boolean(error)} type={type} value={value} min={min} max={max} maxLength={maxLength} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />{error && <small className="field-error">{error}</small>}</label>;
}
function Select({ label, value, options, onChange, disabled = false, error }: { label: string; value: string | number; options: readonly (readonly [string | number, string])[]; onChange(value: string): void; disabled?: boolean; error?: string }) {
  return <label className={error ? 'fu-invalid-field' : undefined}>{label}<select className={error ? 'invalid' : undefined} aria-invalid={Boolean(error)} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>{options.map(([code, title]) => <option key={code} value={code}>{title}</option>)}</select>{error && <small className="field-error">{error}</small>}</label>;
}
function AttributeDiceControl({ attribute, value, onChange }: { attribute: keyof Monster['attributes']; value: Monster['attributes'][keyof Monster['attributes']]; onChange(value: 6 | 8 | 10 | 12): void }) {
  return <fieldset className="fu-slider-control fu-attribute-slider"><legend>{labels[attribute]}</legend>{attributeDice.map((die) => <label key={die}><input type="radio" name={`attribute-${attribute}`} value={die} checked={value === die} onChange={() => onChange(die)} /><span>d{die}</span></label>)}</fieldset>;
}
const affinitySliderStates = ['vulnerable', 'neutral', 'resistant', 'immune', 'absorbed'] as const;
const affinityStateNames: Record<(typeof affinitySliderStates)[number], string> = { vulnerable: 'Vulnerabilidade', neutral: 'Neutro', resistant: 'Resistência', immune: 'Imunidade', absorbed: 'Absorção' };
const attributeSliderOrder = ['dexterity', 'insight', 'might', 'will'] as const;
function AffinitySlider({ affinity, value, onChange, error }: { affinity: (typeof damageTypes)[number][0]; value: Monster['affinities'][keyof Monster['affinities']]; onChange(value: Monster['affinities'][keyof Monster['affinities']]): void; error?: string }) {
  const name = damageTypes.find(([code]) => code === affinity)?.[1] ?? labels[affinity];
  return <div className={`fu-slider-control fu-affinity-slider fu-affinity-${affinity}${error ? ' fu-invalid-field' : ''}`}><label htmlFor={`affinity-${affinity}`}><span className="fu-affinity-name"><span className="fu-affinity-icon" aria-hidden="true">{affinityIconGlyphs[affinity]}</span>{name}</span></label><select id={`affinity-${affinity}`} aria-label={name} aria-invalid={Boolean(error)} value={value} onChange={(event) => onChange(event.target.value as Monster['affinities'][keyof Monster['affinities']])}>{affinitySliderStates.map((state) => <option key={state} value={state}>{affinityStateNames[state]}</option>)}</select>{error && <small className="field-error">{error}</small>}</div>;
}
function ListActions({ onUp, onDown, onDuplicate, onRemove, className = '' }: { onUp(): void; onDown(): void; onDuplicate(): void; onRemove(button: HTMLButtonElement): void; className?: string }) {
  return <div className={`form-actions ${className}`}><button type="button" className="secondary-button" onClick={onUp} aria-label="Mover para cima" title="Mover para cima">↑</button><button type="button" className="secondary-button" onClick={onDown} aria-label="Mover para baixo" title="Mover para baixo">↓</button><button type="button" className="secondary-button fu-list-icon-button" onClick={onDuplicate} aria-label="Duplicar" title="Duplicar"><svg aria-hidden="true" viewBox="0 0 20 20"><rect x="7" y="3" width="10" height="12" rx="1.5" /><path d="M5 6H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1" /></svg></button><button type="button" className="secondary-button fu-list-icon-button" onClick={(event) => onRemove(event.currentTarget)} aria-label="Remover" title="Remover"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3.5 5.5h13M8 5.5V3.8h4v1.7m-6.5 0 .8 11h7.4l.8-11M8 8.5v5.5m4-5.5v5.5" /></svg></button></div>;
}
function reorder<T>(items: T[], index: number, delta: number) { const target = index + delta; if (target < 0 || target >= items.length) return items; const next = [...items]; [next[index], next[target]] = [next[target]!, next[index]!]; return next; }
function duplicate<T>(items: T[], index: number) { const copy = structuredClone(items[index]!); return [...items.slice(0, index + 1), copy, ...items.slice(index + 1)]; }
function hasFilledContent(value: object) {
  return Object.entries(value).some(([key, item]) => {
    if (key === 'cost' && item && typeof item === 'object') {
      return Object.entries(item).some(([costKey, costValue]) => costKey !== 'kind' && costValue !== null && costValue !== undefined && costValue !== '');
    }
    return !['kind', 'range', 'targetDefense', 'damageType'].includes(key) && item !== null && item !== undefined && item !== '' && !(Array.isArray(item) && item.length === 0);
  });
}

function EditorSection({ title, className = '', onAdd, children }: { title: string; className?: string; onAdd?: () => void; children: React.ReactNode }) {
  const addLabel = ({ Equipamento: 'Adicionar equipamento', Ataques: 'Adicionar ataque', Feitiços: 'Adicionar feitiço', Poderes: 'Adicionar poder', 'Outras ações': 'Adicionar ação', Fases: 'Adicionar fase', Referências: 'Adicionar referência' } as Record<string, string>)[title] ?? `Adicionar ${title}`;
  return <details open className={`fu-editor-section ${className}`}><summary><span className="fu-section-heading-title"><span role="heading" aria-level={3}>{title}</span>{onAdd && <button type="button" className="fu-add-icon-button" aria-label={addLabel} title={addLabel} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onAdd(); }}><span>{addLabel}</span><span aria-hidden="true">+</span></button>}</span><span className="fu-section-chevron" aria-hidden="true">⌄</span></summary>{children}</details>;
}

export function FabulaUltimaEditor(props: EditorProps) {
  const initial = props.initial;
  const [draft, setDraft] = useState<Monster>(() => {
    const current = structuredClone(initial!);
    current.bonuses ??= { ...defaultMonsterBonuses };
    current.equipment = current.equipment.map((item) => ({ ...item, price: item.price ?? catalogEntry(item.itemCode)?.price ?? null }));
    current.spells = current.spells.map((spell) => ({ ...spell, offensive: spell.offensive ?? npcSpellsCatalog.spells.find((entry) => entry.name === spell.name)?.offensive ?? false }));
    const neutralAffinities = Object.fromEntries(damageTypes.map(([type]) => [type, 'neutral'])) as Monster['affinities'];
    const speciesRules = calculateFabulaUltima({ ...current, affinities: neutralAffinities }).species;
    current.affinities = Object.fromEntries(damageTypes.map(([type]) => [type,
      current.affinities[type] && current.affinities[type] !== 'neutral' ? current.affinities[type] : speciesRules.affinities[type] ?? 'neutral',
    ])) as Monster['affinities'];
    current.conditionImmunities = [...new Set([...(current.conditionImmunities ?? []), ...speciesRules.conditionImmunities])]
      .sort((a, b) => conditionLabel(a).localeCompare(conditionLabel(b), 'pt-BR'));
    return current;
  });
  const [progressionJustification, setProgressionJustification] = useState('');
  const [rememberedSoldiersEquivalent, setRememberedSoldiersEquivalent] = useState(initial?.rank.kind === 'champion' ? initial.rank.soldiersEquivalent ?? 1 : 1);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(props.initialImage ?? null);
  const [removeImage, setRemoveImage] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [pendingRemoval, setPendingRemoval] = useState<{ list: 'equipment' | 'attacks' | 'traits' | 'actions' | 'spells' | 'phases' | 'sources' | 'powers'; index: number; label: string; filled: boolean } | null>(null);
  const removalReturnFocus = useRef<HTMLElement | null>(null);
  const removalFallbackFocus = useRef<HTMLElement | null>(null);
  const loadImageFile = (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setRemoveImage(false);
      }
    };
    reader.readAsDataURL(file);
  };
  const [focusRestoreTick, setFocusRestoreTick] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const update = (changes: Partial<Monster>) => setDraft((current) => ({ ...current, ...changes }));
  const hpPowerIncrements = props.structuredPowers?.filter((power) => power.name === 'Mais Pontos de Vida').reduce((sum, power) => sum + power.budgetCost, 0) ?? 0;
  const mpPowerIncrements = props.structuredPowers?.filter((power) => power.name === 'Conjurador (+10 PM)').reduce((sum, power) => sum + power.budgetCost, 0) ?? 0;
  const specialAttackCost = draft.attacks.reduce((sum, _attack, index) => sum + Number(props.structuredAttacks?.[index]?.damageExtra === true), 0);
  const authoredPowerCount = props.structuredPowerUsed === undefined ? undefined : props.structuredPowerUsed + specialAttackCost;
  const calculation = useMemo(() => calculateFabulaUltima({ ...draft, progressionJustification, authoredPowerCount, hpPowerIncrements, mpPowerIncrements }), [draft, progressionJustification, authoredPowerCount, hpPowerIncrements, mpPowerIncrements]);
  const extraConditionImmunityCount = new Set(draft.conditionImmunities ?? []).size - (draft.conditionImmunities ?? []).filter((condition) => calculation.species.conditionImmunities.includes(condition)).length;
  const powerBudgetUsed = (props.structuredPowerUsed ?? 0) + specialAttackCost + calculation.powerBudget.bonusCost;
  const validation = validateFabulaUltima(draft);
  const errorFor = (path: string) => {
    if (!submitAttempted) return undefined;
    const formulaPath = /^\/attacks\/(\d+)\/damageFormula$/.exec(path);
    if (formulaPath) {
      const formula = String(props.structuredAttacks?.[Number(formulaPath[1])]?.damageFormula ?? '');
      if (!formula.trim()) return undefined;
      if (!/^RA \+ \d+$/.test(formula)) return 'Formato inválido. Use RA + valor numérico (ex.: RA + 5).';
    }
    const message = validation.issues.find((issue) => issue.path === path)?.message.replace(/^[^:]+:\s*/, '');
    return message ? `${message[0]!.toLocaleUpperCase('pt-BR')}${message.slice(1)}` : undefined;
  };
  if (!initial) return <section role="alert"><p>Não foi possível carregar o rascunho desta ficha.</p></section>;
  const formulasValid = !props.structuredAttacks || draft.attacks.every((_, index) => {
    const formula = String(props.structuredAttacks?.[index]?.damageFormula ?? '').trim();
    return !formula || /^RA \+ \d+$/.test(formula);
  });
  const onSave = async (event: React.FormEvent) => { event.preventDefault(); setSubmitAttempted(true); if (calculation.powerBudget.total !== null && powerBudgetUsed > calculation.powerBudget.total) { props.onNotice?.('A ficha não pode ser salva: os poderes usados excedem o limite. Reduza os poderes ou aumente os pontos disponíveis.', true); return; } if (!validation.valid || !formulasValid || props.saving) return; await props.onSave(draft, imageDataUrl, removeImage); };
  const choices = (pairs: readonly (readonly [string, string])[]) => [["", "Selecione"], ...pairs] as const;
  const equipmentOptions = (kind: Monster['equipment'][number]['kind'], itemCode: string | null | undefined): readonly (readonly [string | number, string])[] => [
    ['', 'Sem item do catálogo'] as const,
    ...equipmentCatalog.items.filter((item) => item.kind === kind).slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map((item) => [item.code, item.name] as const),
    ...(itemCode && !equipmentCatalog.items.some((item) => item.code === itemCode && item.kind === kind)
      ? [[itemCode, `${equipmentCatalog.items.find((item) => item.code === itemCode)?.name ?? `Código preservado: ${itemCode}`} — vínculo incompatível`] as const]
      : []),
  ];
  const categoryOptions = [['', 'Selecione'], ...weaponCategories] as const;
  const handOptions = [['', 'Selecione'], ...handCounts.map((value) => [value, value === 1 ? 'Uma mão' : 'Duas mãos'] as const)] as const;
  const setList = <K extends 'equipment' | 'attacks' | 'traits' | 'actions' | 'spells' | 'phases' | 'sources'>(key: K, values: Monster[K]) => {
    if (key === 'attacks' || key === 'spells') {
      const previous = draft[key] as typeof values extends (infer T)[] ? T[] : never[];
      const sourceIndices = (values as unknown[]).map((value, index) => {
        const referenceIndex = previous.indexOf(value as never);
        if (referenceIndex >= 0) return referenceIndex;
        const contentIndex = previous.findIndex((entry) => JSON.stringify(entry) === JSON.stringify(value));
        return contentIndex >= 0 ? contentIndex : index < previous.length ? index : -1;
      });
      props.onStructuredListChange?.(key, sourceIndices);
    }
    update({ [key]: values } as Pick<Monster, K>);
  };
  const requestRemove = (list: NonNullable<typeof pendingRemoval>['list'], index: number, label: string, item: object, trigger: HTMLElement) => {
    removalReturnFocus.current = trigger;
    removalFallbackFocus.current = trigger.closest('details')?.querySelector('summary') ?? null;
    const filled = hasFilledContent(item);
    if (!filled) {
      confirmRemoveItem(list, index);
      setFocusRestoreTick((tick) => tick + 1);
      return;
    }
    setPendingRemoval({ list, index, label, filled });
  };
  const confirmRemoveItem = (list: NonNullable<typeof pendingRemoval>['list'], index: number) => {
    if (list === 'equipment') setList('equipment', draft.equipment.filter((_, i) => i !== index));
    else if (list === 'attacks') setList('attacks', draft.attacks.filter((_, i) => i !== index));
    else if (list === 'traits') setList('traits', draft.traits.filter((_, i) => i !== index));
    else if (list === 'actions') setList('actions', (draft.actions ?? []).filter((_, i) => i !== index));
    else if (list === 'spells') setList('spells', draft.spells.filter((_, i) => i !== index));
    else if (list === 'phases') setList('phases', draft.phases.filter((_, i) => i !== index));
    else if (list === 'sources') setList('sources', draft.sources.filter((_, i) => i !== index));
    else props.onStructuredPowerListChange?.((props.structuredPowers ?? []).map((_, i) => i).filter((i) => i !== index));
  };
  const confirmRemove = () => {
    if (!pendingRemoval) return;
    const { list, index } = pendingRemoval;
    confirmRemoveItem(list, index);
    setPendingRemoval(null);
  };
  useEffect(() => {
    if (!pendingRemoval) {
      const destination = removalReturnFocus.current?.isConnected ? removalReturnFocus.current : removalFallbackFocus.current;
      destination?.focus();
      removalReturnFocus.current = null;
      removalFallbackFocus.current = null;
      return;
    }
    const dialog = document.querySelector<HTMLElement>('.fu-confirm-dialog');
    const buttons = dialog?.querySelectorAll<HTMLButtonElement>('button');
    buttons?.[0]?.focus();
    const onDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPendingRemoval(null);
      } else if (event.key === 'Tab' && buttons?.length) {
        if (event.shiftKey && document.activeElement === buttons[0]) {
          event.preventDefault();
          buttons[buttons.length - 1]?.focus();
        } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
          event.preventDefault();
          buttons[0]?.focus();
        }
      }
    };
    dialog?.addEventListener('keydown', onDialogKeyDown);
    return () => dialog?.removeEventListener('keydown', onDialogKeyDown);
  }, [pendingRemoval, focusRestoreTick]);
  const updateEquipment = (index: number, changes: Partial<Monster['equipment'][number]>) => setList('equipment', draft.equipment.map((entry, i) => i === index ? { ...entry, ...changes } : entry));
  const selectSpecies = (value: string) => {
    const nextSpecies = value as Monster['species'];
    const neutralAffinities = Object.fromEntries(damageTypes.map(([type]) => [type, 'neutral'])) as Monster['affinities'];
    const rules = calculateFabulaUltima({ ...draft, species: nextSpecies, affinities: neutralAffinities }).species;
    const previousDefaults = new Set(calculation.species.conditionImmunities);
    const manualImmunities = (draft.conditionImmunities ?? []).filter((condition) => !previousDefaults.has(condition));
    update({
      species: nextSpecies,
      affinities: Object.fromEntries(damageTypes.map(([type]) => [type, rules.affinities[type] ?? 'neutral'])) as Monster['affinities'],
      conditionImmunities: [...new Set([...manualImmunities, ...rules.conditionImmunities])]
        .sort((a, b) => conditionLabel(a).localeCompare(conditionLabel(b), 'pt-BR')),
    });
  };
  const requestEquipmentKindChange = (index: number, kind: Monster['equipment'][number]['kind']) => {
    const item = draft.equipment[index];
    if (!item || item.kind === kind) return;
    setList('equipment', draft.equipment.map((entry, i) => i === index
      ? { ...entry, kind, itemCode: null, name: '', category: null, hands: null, price: null, notes: null }
      : entry));
  };
  return <form className="monster-form fu-monster-form" noValidate onSubmit={onSave}>
    {submitAttempted && !validation.valid && !props.structuredSpells && validation.issues.some((issue) => issue.path.startsWith('/spells/') && /\/(custom|modifier|testAttribute|testAttributes|target|duration|damageType|effect)$/.test(issue.path)) && <p className="form-error" role="alert">Não foi possível salvar. Há dados incompatíveis com o formato da ficha; revise os campos e tente novamente.</p>}
    <header className="fu-editor-header"><div><p className="kicker">FÁBULA ÚLTIMA</p><h2>Editar monstro</h2></div><div className="fu-editor-header-actions"><button type="button" className="secondary-button" onClick={props.onCancel}>Cancelar</button><button type="submit" className="primary-button" disabled={props.saving}>{props.saving ? 'Salvando…' : 'Salvar ficha'}</button></div></header>

    <button type="button" className="fu-preview-toggle" aria-expanded={previewOpen} aria-controls="fu-editor-preview" onClick={() => setPreviewOpen((open) => !open)}>{previewOpen ? 'Ocultar prévia' : 'Mostrar prévia'}</button>
    <div className="fu-editor-layout">
    <div className="fu-editor-main">
    <EditorSection title="Informações básicas" className="fu-editor-basics"><fieldset><legend>Identidade</legend><Field label="Nome" value={draft.name} onChange={(name) => update({ name })} error={errorFor('/name')} /><Field label="Traços" value={draft.traitSummary ?? ""} maxLength={255} onChange={(traitSummary) => update({ traitSummary: traitSummary || undefined })} error={errorFor('/traitSummary')} /><label className={`fu-description-field${errorFor('/description') ? ' fu-invalid-field' : ""}`}>Descrição<textarea className={errorFor('/description') ? 'invalid' : undefined} aria-invalid={Boolean(errorFor('/description'))} value={draft.description ?? ""} onChange={(event) => update({ description: event.target.value || undefined })} />{errorFor('/description') && <small className="field-error">{errorFor('/description')}</small>}</label><div className="fu-image-upload-field"><input ref={imageInputRef} className="fu-image-input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Imagem da ficha" onChange={(event) => { const file = event.target.files?.[0]; if (file) loadImageFile(file); }} />{imageDataUrl && !removeImage ? <div className="fu-image-preview"><img src={imageDataUrl} alt="Imagem do monstro" /><button type="button" className="fu-image-remove" aria-label="Remover imagem" title="Remover imagem" onClick={() => { setImageDataUrl(null); setRemoveImage(true); if (imageInputRef.current) imageInputRef.current.value = ""; }}>&times;</button></div> : <button type="button" className="fu-image-dropzone" onClick={() => imageInputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) loadImageFile(file); }}><span>Clique aqui para selecionar uma imagem ou arraste uma imagem aqui.</span></button>}</div></fieldset>
    <fieldset className="fu-editor-level"><legend>Nível, espécie, patente e vilão</legend><Field label="Nível" type="number" min={5} max={60} value={draft.level || ''} onChange={(value) => update({ level: value === '' ? 0 : Number(value) })} error={errorFor('/level')} /><Select label="Espécie" value={draft.species} options={choices(species)} onChange={selectSpecies} error={errorFor('/species')} /><Select label="Patente" value={draft.rank.kind} error={errorFor('/rank/kind')} options={choices(ranks)} onChange={(kind) => { if (draft.rank.kind === 'champion') setRememberedSoldiersEquivalent(draft.rank.soldiersEquivalent ?? 1); if (kind === 'champion') update({ rank: { kind, soldiersEquivalent: draft.rank.kind === 'champion' ? draft.rank.soldiersEquivalent ?? 1 : rememberedSoldiersEquivalent } }); else update({ rank: { kind: kind as 'soldier' | 'elite' } }); }} />{draft.rank.kind === 'champion' ? <Field label="Equivalente em soldados (N)" type="number" min={1} value={draft.rank.soldiersEquivalent ?? 1} onChange={(value) => { const n = Number(value); setRememberedSoldiersEquivalent(n); update({ rank: { kind: 'champion', soldiersEquivalent: n } }); }} /> : rememberedSoldiersEquivalent > 1 && <p>O valor N ({rememberedSoldiersEquivalent}) fica preservado enquanto você edita e só será salvo se a patente for Campeão.</p>}<Select label="Vilão" value={draft.villain.kind} error={errorFor('/villain/kind')} options={choices(villains)} onChange={(kind) => update({ villain: { kind: kind as Monster['villain']['kind'] } })} /></fieldset></EditorSection>
    <EditorSection title="Atributos e progressão" className="fu-attribute-section"><fieldset><legend>Atributos básicos</legend><div className="fu-attribute-slider-list">{attributeSliderOrder.map((key) => <AttributeDiceControl key={key} attribute={key} value={draft.attributes[key]} onChange={(die) => update({ attributes: { ...draft.attributes, [key]: die } })} />)}<div className="fu-slider-ticks fu-attribute-ticks" aria-hidden="true">{attributeDice.map((die) => <span key={die}>d{die}</span>)}</div></div><Field label="Justificativa de progressão, se necessária" value={progressionJustification} onChange={setProgressionJustification} /><p>Distribuições fora dos modelos reconhecidos permanecem como registradas; informe a justificativa sem alterar os dados automaticamente.</p></fieldset></EditorSection>
    <EditorSection title="Defesas, afinidades e condições"><fieldset><legend>Afinidades e condições</legend><div className="fu-affinity-editor-grid">{damageTypes.map(([key]) => <AffinitySlider key={key} affinity={key} value={draft.affinities[key]} error={errorFor(`/affinities/${key}`)} onChange={(value) => update({ affinities: { ...draft.affinities, [key]: value } })} />)}<div className="fu-slider-ticks fu-affinity-scale" aria-hidden="true">{affinitySliderStates.map((state) => <span key={state}>{state === 'neutral' ? '' : affinityStateNames[state]}</span>)}</div></div><fieldset className="fu-condition-grid"><legend>Imunidades condicionais registradas</legend>{conditions.slice().sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).map(([code, label], index) => { const automatic = calculation.species.conditionImmunities.includes(code as NonNullable<Monster['conditionImmunities']>[number]); return <label key={code} className={index === 3 ? 'fu-condition-third-column' : undefined}><input type="checkbox" checked={automatic || (draft.conditionImmunities ?? []).includes(code as NonNullable<Monster['conditionImmunities']>[number])} disabled={automatic} onChange={(event) => { const current = draft.conditionImmunities ?? []; update({ conditionImmunities: (event.target.checked ? [...new Set([...current, code as NonNullable<Monster['conditionImmunities']>[number]])] : current.filter((item) => item !== code)).sort((a, b) => conditionLabel(a).localeCompare(b, 'pt-BR')) }); }} />{label}</label>; })}</fieldset></fieldset></EditorSection>
    <p className="fu-immunity-cost">Imunidades extras: {extraConditionImmunityCount} · cada par custa 1 PP · custo atual: {calculation.powerBudget.immunityCost} PP.</p>
    <EditorSection title="Bônus"><fieldset><legend>Defesas</legend><fieldset className="fu-bonus-defense-options"><legend>Incremento de DEF / DEF M</legend>{defenseBonusOptions.map(([value, label, cost]) => <label key={value}><input type="radio" name="fu-defense-bonus" value={value} checked={(draft.bonuses ?? defaultMonsterBonuses).defense === value} onChange={() => update({ bonuses: { ...(draft.bonuses ?? defaultMonsterBonuses), defense: value } })} /><span>{label} · {cost === 0 ? 'sem custo' : `${cost} PP`}</span></label>)}</fieldset></fieldset><fieldset><legend>PV e PM</legend><Field label="Incrementos de PV (cada um custa 1 poder e concede +10 PV)" type="number" min={0} value={hpPowerIncrements} onChange={(value) => props.onPowerIncrementChange?.('hp', Math.max(0, Math.floor(Number(value) || 0)))} /><Field label="Incrementos de PM por Conjurador (1 poder, +10 PM e 1 feiti&ccedil;o cada)" type="number" min={0} value={mpPowerIncrements} onChange={(value) => props.onPowerIncrementChange?.('mp', Math.max(0, Math.floor(Number(value) || 0)))} /><p>Cada incremento &eacute; registrado como um poder. Para cada incremento de PM, registre tamb&eacute;m o feiti&ccedil;o aprendido por Conjurador. Elites e Campe&otilde;es multiplicam os PV; apenas Campe&otilde;es dobram os PM.</p>{draft.spells.length < mpPowerIncrements && <p className="field-error" role="status">Faltam {mpPowerIncrements - draft.spells.length} feiti&ccedil;o(s) para corresponder aos incrementos de PM de Conjurador.</p>}</fieldset><fieldset><legend>Bônus</legend><label><input type="checkbox" checked={draft.bonuses?.initiative ?? false} onChange={(event) => update({ bonuses: { ...(draft.bonuses ?? defaultMonsterBonuses), initiative: event.target.checked } })} />+4 Iniciativa · 1 PP</label><label><input type="checkbox" checked={draft.bonuses?.precision ?? false} onChange={(event) => update({ bonuses: { ...(draft.bonuses ?? defaultMonsterBonuses), precision: event.target.checked } })} />+3 em todos os testes de Precisão · 1 PP</label><label><input type="checkbox" checked={draft.bonuses?.magic ?? false} onChange={(event) => update({ bonuses: { ...(draft.bonuses ?? defaultMonsterBonuses), magic: event.target.checked } })} />+3 em todos os testes de Feitiço · 1 PP</label><Field label="Iniciativa extra (sem custo de PP)" type="number" min={0} value={draft.bonuses?.extraInitiative ?? 0} onChange={(value) => update({ bonuses: { ...(draft.bonuses ?? defaultMonsterBonuses), extraInitiative: Math.max(0, Math.floor(Number(value) || 0)) } })} /></fieldset><p role="status">Orçamento: {calculation.powerBudget.total ?? 'A revisar'} PP · Vulnerabilidades: +{calculation.powerBudget.vulnerability} PP · Bônus selecionados: {calculation.powerBudget.bonusCost} PP (DEF {calculation.powerBudget.defenseCost}, imunidades {calculation.powerBudget.immunityCost}, caixas {calculation.powerBudget.checkboxCost}) · Gastos totais: {powerBudgetUsed} PP · Restantes: {calculation.powerBudget.total === null || props.structuredPowerUsed === undefined ? 'A revisar' : calculation.powerBudget.total - powerBudgetUsed}</p></EditorSection>
    <EditorSection title="Equipamento" onAdd={() => setList('equipment', [...draft.equipment, { kind: '' as Monster['equipment'][number]['kind'], itemCode: null, name: '', category: null, hands: null, price: null, notes: null }])}><fieldset><legend>Equipamento</legend>{draft.equipment.map((item, index) => {
      const linkedItem = catalogEntry(item.itemCode);
      const nameIsOverride = Boolean(linkedItem && item.name.trim() !== linkedItem.name);
      return <div key={index}>
        <Select label="Tipo de equipamento" value={item.kind} error={errorFor(`/equipment/${index}/kind`)} options={[["", "Selecione"], ...equipmentKinds]} onChange={(kind) => requestEquipmentKindChange(index, kind as typeof item.kind)} />
        <Select label="Item do catálogo de equipamento" value={item.itemCode ?? ''} error={errorFor(`/equipment/${index}/itemCode`)} options={equipmentOptions(item.kind, item.itemCode)} onChange={(itemCode) => { const selected = catalogEntry(itemCode); const category = selected && 'weaponCategory' in selected ? selected.weaponCategory : null; const hands = selected && 'hands' in selected ? selected.hands : null; updateEquipment(index, { itemCode: itemCode || null, ...(selected ? { name: selected.name, category: (category ?? null) as typeof item.category, hands: (hands ?? null) as typeof item.hands, price: selected.price ?? null } : {}) }); }} />{linkedItem && (linkedItem.defense || linkedItem.magicDefense || linkedItem.initiativeModifier !== undefined) && <p className="fu-catalog-effects" role="status">{linkedItem.defense && <>DEF {equipmentStatLabel(linkedItem.defense, 'dexterity')} </>}{linkedItem.magicDefense && <>DEF.M {equipmentStatLabel(linkedItem.magicDefense, 'insight')} </>}{linkedItem.initiativeModifier !== undefined && <>Iniciativa {linkedItem.initiativeModifier > 0 ? '+' : ''}{linkedItem.initiativeModifier}</>}</p>}
        <Field label="Nome do equipamento (personalizado)" value={item.name} onChange={(name) => updateEquipment(index, { name })} error={errorFor(`/equipment/${index}/name`)} />
        {linkedItem && nameIsOverride && <p role="status">Nome personalizado: “{item.name || 'sem nome'}”; item-base do catálogo: “{linkedItem.name}”. O nome foi preservado e não altera o catálogo.</p>}
        {item.kind === 'weapon' ? <>
          <Select label="Categoria da arma" value={item.category ?? ''} error={errorFor(`/equipment/${index}/category`)} options={categoryOptions} onChange={(category) => updateEquipment(index, { category: (category || null) as typeof item.category })} />
          <Select label="Empunhadura" value={item.hands ?? ''} error={errorFor(`/equipment/${index}/hands`)} options={handOptions} onChange={(hands) => updateEquipment(index, { hands: hands ? Number(hands) as 1 | 2 : null })} />
          <Field label={'Pre\u00e7o (zenit)'} type="number" min={0} value={item.price ?? ''} onChange={(value) => updateEquipment(index, { price: value === '' ? null : Math.max(0, Math.floor(Number(value) || 0)) })} error={errorFor(`/equipment/${index}/price`)} />
        </> : null}
        {item.kind !== 'weapon' && <Field label={'Pre\u00e7o (zenit)'} type="number" min={0} value={item.price ?? ''} onChange={(value) => updateEquipment(index, { price: value === '' ? null : Math.max(0, Math.floor(Number(value) || 0)) })} error={errorFor(`/equipment/${index}/price`)} />}
        <label>Observações<textarea value={item.notes ?? ''} onChange={(event) => updateEquipment(index, { notes: event.target.value || null })} /></label>
        <ListActions onUp={() => setList('equipment', reorder(draft.equipment, index, -1))} onDown={() => setList('equipment', reorder(draft.equipment, index, 1))} onDuplicate={() => setList('equipment', duplicate(draft.equipment, index))} onRemove={(button) => requestRemove('equipment', index, 'Equipamento', item, button)} />
      </div>;
    })}</fieldset></EditorSection>
    <EditorSection title="Ataques" className="fu-editor-attacks" onAdd={() => setList('attacks', [...draft.attacks, { name: '', range: '' as Monster['attacks'][number]['range'], targetDefense: '' as Monster['attacks'][number]['targetDefense'], damageType: '' as Monster['attacks'][number]['damageType'], condition: null, text: null }])}><fieldset><legend>Ataques</legend>{draft.attacks.map((item, index) => <div key={index}><Field label="Nome do ataque" value={item.name} onChange={(name) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, name } : entry))} error={errorFor(`/attacks/${index}/name`)} /><Select label="Arma vinculada" value={item.weaponItemCode ?? ''} error={errorFor(`/attacks/${index}/weaponItemCode`)} options={[[ '', 'Sem arma vinculada' ], ...draft.equipment.filter((entry) => entry.kind === 'weapon' && entry.itemCode).map((entry) => [entry.itemCode!, entry.name] as const), ...(item.weaponItemCode && !draft.equipment.some((entry) => entry.itemCode === item.weaponItemCode) ? [[item.weaponItemCode, 'Arma sem referencia reconhecida'] as const] : [])]} onChange={(weaponItemCode) => { const selected = catalogEntry(weaponItemCode); setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, weaponItemCode: weaponItemCode || null, ...(selected && 'range' in selected ? { range: selected.range as typeof entry.range } : {}) } : entry)); if (selected && 'attackAttributes' in selected) props.onStructuredAttackChange?.(index, 'testAttributes', selected.attackAttributes); if (selected && 'precisionModifier' in selected) props.onStructuredAttackChange?.(index, 'modifier', selected.precisionModifier); if (selected && 'damageFormula' in selected) props.onStructuredAttackChange?.(index, 'damageFormula', adjustDamageFormula(selected.damageFormula, props.structuredAttacks?.[index]?.damageExtra === true ? 5 : 0)); else { const level = Number(draft.level) || 0; props.onStructuredAttackChange?.(index, 'damageFormula', `RA + ${level >= 40 ? 15 : level >= 20 ? 10 : 5}`); } }} /><Select label="Alcance" value={item.range} error={errorFor(`/attacks/${index}/range`)} options={[["", "Selecione"], ...attackRanges]} onChange={(range) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, range: range as typeof entry.range } : entry))} /><Select label="Defesa-alvo" value={item.targetDefense} error={errorFor(`/attacks/${index}/targetDefense`)} options={[["", "Selecione"], ...targetDefenses]} onChange={(targetDefense) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, targetDefense: targetDefense as typeof entry.targetDefense } : entry))} /><Select label="Tipo de dano" value={item.damageType} error={errorFor(`/attacks/${index}/damageType`)} options={[["", "Selecione"], ...damageTypes]} onChange={(damageType) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, damageType: damageType as typeof entry.damageType } : entry))} /><Select label="Condição aplicada" value={item.condition ?? ''} error={errorFor(`/attacks/${index}/condition`)} options={[[ '', 'Nenhuma' ], ...conditions]} onChange={(condition) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, condition: (condition || null) as typeof entry.condition } : entry))} />{props.structuredAttacks?.[index] && <div className="fu-structured-fields"><div className="fu-attack-test-fields"><Select label="Par de atributos do teste" value={props.structuredAttacks[index]!.testAttributes?.join(',') ?? ''} options={[[ '', 'Selecione' ], ...attributePairOptions]} onChange={(value) => props.onStructuredAttackChange?.(index, 'testAttributes', value ? value.split(',') : null)} /><Field label="Modificador" type="number" value={props.structuredAttacks[index]!.modifier ?? ''} onChange={(value) => props.onStructuredAttackChange?.(index, 'modifier', value === '' ? null : Number(value))} /></div>{(['target', 'damageFormula'] as const).map((key) => { const fieldError = key === 'damageFormula' ? errorFor(`/attacks/${index}/damageFormula`) : undefined; const linkedWeapon = catalogEntry(item.weaponItemCode); const formulaReadOnly = key === 'damageFormula' && Boolean(linkedWeapon && 'damageFormula' in linkedWeapon); return <label key={key}>{key === 'target' ? 'Alvo ou alcance' : 'Fórmula de dano (texto)'}<textarea value={props.structuredAttacks![index]![key] ?? ''} readOnly={formulaReadOnly} className={fieldError ? 'invalid' : undefined} aria-invalid={Boolean(fieldError)} onChange={(event) => props.onStructuredAttackChange?.(index, key, event.target.value || null)} />{fieldError && <small className="field-error">{fieldError}</small>}</label>; })}</div>}<label className="fu-attack-special-field">Especial<textarea aria-label="Descrição" value={item.text ?? ''} onChange={(event) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><div className="fu-attack-side-actions">{props.structuredAttacks?.[index] && <label className="fu-damage-extra-field"><input type="checkbox" checked={props.structuredAttacks[index]!.damageExtra === true} onChange={(event) => { const enabled = event.target.checked; const currentFormula = props.structuredAttacks?.[index]?.damageFormula; props.onStructuredAttackChange?.(index, 'damageExtra', enabled); if (item.weaponItemCode && currentFormula) props.onStructuredAttackChange?.(index, 'damageFormula', adjustDamageFormula(currentFormula, enabled ? 5 : -5)); }} />Dano Extra</label>}<ListActions onUp={() => setList('attacks', reorder(draft.attacks, index, -1))} onDown={() => setList('attacks', reorder(draft.attacks, index, 1))} onDuplicate={() => setList('attacks', duplicate(draft.attacks, index))} onRemove={(button) => requestRemove('attacks', index, 'Ataque', item, button)} /></div></div>)}</fieldset></EditorSection>
    <EditorSection title="Feitiços" onAdd={() => setList('spells', [...draft.spells, { name: '', cost: { kind: 'fixed', value: null }, text: null, offensive: false }])}><fieldset><legend>Feitiços de NPC</legend>{draft.spells.map((item, index) => {
      const structured = props.structuredSpells?.[index] ?? {};
      const custom = structured.custom === true;
      const setStructured = (key: string, value: unknown) => props.onStructuredSpellChange?.(index, key, value);
      const updateSpell = (changes: Partial<Monster['spells'][number]>) => setList('spells', draft.spells.map((entry, i) => i === index ? { ...entry, ...changes } : entry));
      const catalogOptions = [['', 'Selecione um feitiço'], ...npcSpellsCatalog.spells.map((spell) => [spell.name, spell.name] as const), ...(item.name && !npcSpellsCatalog.spells.some((spell) => spell.name === item.name) ? [[item.name, `${item.name} (nome preservado)`] as const] : [])] as const;
      const selectCatalogSpell = (name: string) => {
        const source = npcSpellsCatalog.spells.find((spell) => spell.name === name);
        updateSpell({ name, cost: { kind: 'fixed', value: source?.cost ?? null }, text: null, offensive: source?.offensive ?? false });
        setStructured('custom', false);
        setStructured('target', source?.target ?? null);
        setStructured('duration', source?.duration ?? null);
        setStructured('effect', source?.effect ?? null);
        setStructured('testAttribute', null);
        setStructured('testAttributes', null);
        setStructured('modifier', null);
        setStructured('damageType', null);
      };
      return <div key={index} className="fu-spell-row">
        <label className="fu-offensive-toggle"><input type="checkbox" checked={item.offensive ?? false} onChange={(event) => updateSpell({ offensive: event.target.checked })} />Feiti&ccedil;o ofensivo</label>{custom ? <Field label="Nome do feitiço" value={item.name} onChange={(name) => updateSpell({ name })} error={errorFor(`/spells/${index}/name`)} /> : <Select label="Nome" value={item.name} error={errorFor(`/spells/${index}/name`)} options={catalogOptions} onChange={selectCatalogSpell} />}
        <label className={`fu-custom-spell-toggle${errorFor(`/spells/${index}/custom`) ? ' fu-invalid-field' : ''}`}><input className={errorFor(`/spells/${index}/custom`) ? 'invalid' : undefined} aria-invalid={Boolean(errorFor(`/spells/${index}/custom`))} type="checkbox" checked={custom} onChange={(event) => setStructured('custom', event.target.checked)} />Personalizado{errorFor(`/spells/${index}/custom`) && <small className="field-error">{errorFor(`/spells/${index}/custom`)}</small>}</label>
        <Field label="PM" value={item.cost.value ?? ''} error={errorFor(`/spells/${index}/cost/value`)} readOnly={!custom} onChange={(value) => updateSpell({ cost: { ...item.cost, value: value === '' ? null : /^\d+$/.test(value) ? Number(value) : value } })} />
        <Field label="Alvo" value={structured.target ?? ''} readOnly={!custom} onChange={(value) => setStructured('target', value || null)} />
        <Select label="Duração" value={structured.duration ?? ''} options={spellDurations} onChange={(value) => setStructured('duration', value || null)} />
        <Select label="Par de atributos do teste" value={structured.testAttributes?.join(',') ?? ''} options={[[ '', 'Selecione' ], ...attributePairOptions]} onChange={(value) => setStructured('testAttributes', value ? value.split(',') : null)} /><Field label="Modificador do teste" type="number" value={structured.modifier ?? ''} onChange={(value) => setStructured('modifier', value === '' ? null : Number(value))} />
        <Select label="Tipo de dano" value={structured.damageType ?? ''} options={[[ '', 'Selecione' ], ...damageTypes]} onChange={(value) => setStructured('damageType', value || null)} />
        <label>Descrição<textarea value={structured.effect ?? item.text ?? ''} readOnly={!custom} onChange={(event) => { updateSpell({ text: event.target.value || null }); setStructured('effect', event.target.value || null); }} /></label>
        <ListActions onUp={() => setList('spells', reorder(draft.spells, index, -1))} onDown={() => setList('spells', reorder(draft.spells, index, 1))} onDuplicate={() => setList('spells', duplicate(draft.spells, index))} onRemove={(button) => requestRemove('spells', index, 'Feitiço', item, button)} />
      </div>;
    })}</fieldset></EditorSection><EditorSection title="Poderes" className="fu-editor-action-list" onAdd={() => props.structuredPowers ? props.onStructuredPowerListChange?.([...(props.structuredPowers ?? []).map((_, i) => i), -1]) : setList('traits', [...draft.traits, { name: '', text: null }])}><fieldset><legend>Poderes</legend><p role="status">Disponíveis: {calculation.powerBudget.total ?? 'A revisar'} · utilizados: {props.structuredPowerUsed === undefined ? 'não verificado' : 'verificado'} · restantes: {props.structuredPowerUsed === undefined || calculation.powerBudget.total === null ? 'A revisar' : calculation.powerBudget.total - powerBudgetUsed}</p>{draft.traits.map((item, index) => <div key={index}><Field label="Nome do poder" value={item.name} onChange={(name) => setList('traits', draft.traits.map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('traits', draft.traits.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('traits', reorder(draft.traits, index, -1))} onDown={() => setList('traits', reorder(draft.traits, index, 1))} onDuplicate={() => setList('traits', duplicate(draft.traits, index))} onRemove={(button) => requestRemove('traits', index, 'Poder', item, button)} /></div>)}<>{(props.structuredPowers ?? []).map((power, index) => <div key={index}><Field label="Nome do poder" value={power.name} onChange={(value) => props.onStructuredPowerChange?.(index, 'name', value)} /><Field label="Custo de orçamento" type="number" min={1} value={power.budgetCost} onChange={(value) => props.onStructuredPowerChange?.(index, 'budgetCost', Number(value))} /><label className="fu-power-description">Descrição<textarea value={power.text ?? ''} onChange={(event) => props.onStructuredPowerChange?.(index, 'text', event.target.value || null)} /></label><ListActions onUp={() => props.onStructuredPowerListChange?.(props.structuredPowers!.map((_, i) => i === index ? index - 1 : i === index - 1 ? index : i))} onDown={() => props.onStructuredPowerListChange?.(props.structuredPowers!.map((_, i) => i === index ? index + 1 : i === index + 1 ? index : i))} onDuplicate={() => props.onStructuredPowerListChange?.([...props.structuredPowers!.slice(0,index).map((_,i)=>i),index,...props.structuredPowers!.slice(index).map((_,i)=>i+index)])} onRemove={(button) => requestRemove('powers', index, 'Poder', power, button)} /></div>)}</></fieldset></EditorSection>
    <EditorSection title="Outras ações" className="fu-editor-action-list fu-editor-other-actions" onAdd={() => setList('actions', [...(draft.actions ?? []), { name: '', text: null }])}><fieldset><legend>Ações importadas</legend>{(draft.actions ?? []).map((item, index) => <div key={index}><Field label="Nome da ação importada" value={item.name} onChange={(name) => setList('actions', (draft.actions ?? []).map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('actions', (draft.actions ?? []).map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions className="fu-other-actions-buttons" onUp={() => setList('actions', reorder(draft.actions ?? [], index, -1))} onDown={() => setList('actions', reorder(draft.actions ?? [], index, 1))} onDuplicate={() => setList('actions', duplicate((draft.actions ?? []), index))} onRemove={(button) => requestRemove('actions', index, 'Ação', item, button)} /></div>)}</fieldset></EditorSection>
    <EditorSection title="Fases" className="fu-editor-phases" onAdd={() => setList('phases', [...draft.phases, { name: '', trigger: null, changes: null, text: null }])}>{draft.phases.length > 0 && <fieldset><legend>Fases</legend>{draft.phases.map((phase, index) => <div key={index}><Field label="Nome da fase" value={phase.name} onChange={(name) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Gatilho<textarea value={phase.trigger ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, trigger: event.target.value || null } : entry))} /></label><label>Mudanças<textarea value={phase.changes ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, changes: event.target.value || null } : entry))} /></label><label>Regras<textarea value={phase.text ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('phases', reorder(draft.phases, index, -1))} onDown={() => setList('phases', reorder(draft.phases, index, 1))} onDuplicate={() => setList('phases', duplicate(draft.phases, index))} onRemove={(button) => requestRemove('phases', index, 'Fase', phase, button)} /></div>)}</fieldset>}</EditorSection><EditorSection title="Notas"><fieldset><legend>Notas</legend><label>Notas<textarea value={draft.notes} onChange={(event) => update({ notes: event.target.value })} /></label></fieldset></EditorSection>
    <EditorSection title="Referências" onAdd={() => setList('sources', [...draft.sources, { title: '', page: null, notes: null }])}><fieldset><legend>Referências</legend>{draft.sources.map((source, index) => <div key={index}><Field label="Fonte" value={source.title} onChange={(title) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, title } : entry))} /><Field label="Página" value={source.page ?? ''} onChange={(page) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, page: page || null } : entry))} /><label>Notas<textarea value={source.notes ?? ''} onChange={(event) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, notes: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('sources', reorder(draft.sources, index, -1))} onDown={() => setList('sources', reorder(draft.sources, index, 1))} onDuplicate={() => setList('sources', duplicate(draft.sources, index))} onRemove={(button) => requestRemove('sources', index, 'Referência', source, button)} /></div>)}</fieldset></EditorSection>
    </div>
    <aside id="fu-editor-preview" className={`fu-editor-preview${previewOpen ? ' is-open' : ''}`} aria-label="Prévia e orçamento da ficha">
      <section className="fu-editor-section fu-preview-sheet-section"><h3>Prévia da ficha</h3><FabulaUltimaViewer previewMode structuredPowers={props.structuredPowers} displayPowers={[...draft.traits.map((power) => ({ ...power, budgetCost: 1 })), ...(props.structuredPowers ?? [])]} record={{ document: draft, imageDataUrl }} titleAccessory={null} onClose={() => undefined} onEdit={() => undefined} onArchive={() => undefined} onTrash={() => undefined} onExport={() => undefined} /></section>
      <section className="fu-power-budget-panel" aria-label="Orçamento de pontos de poder">
        <h3><span>TOTAL DE PODERES DISPON&Iacute;VEIS</span><strong>{calculation.powerBudget.total ?? 'A revisar'}</strong></h3>
        <dl>
          <div><dt>Poderes dispon&iacute;veis das Esp&eacute;cies</dt><dd>{calculation.powerBudget.base}</dd></div>
          <div><dt>Poderes dispon&iacute;veis dos n&iacute;veis</dt><dd>{calculation.powerBudget.level}</dd></div>
          <div><dt>Poderes dispon&iacute;veis das Vulnerabilidades</dt><dd>{calculation.powerBudget.vulnerability}</dd></div>
          {Boolean(calculation.powerBudget.rank) && <div><dt>Poderes dispon&iacute;veis das Patentes</dt><dd>{calculation.powerBudget.rank}</dd></div>}
        </dl>
        <h3><span>TOTAL DE PODERES USADOS</span><strong>{props.structuredPowerUsed === undefined ? 'A revisar' : powerBudgetUsed}</strong></h3>
        <dl>
          <div><dt>Poderes usados de ataques especiais</dt><dd>{specialAttackCost}</dd></div>
          <div><dt>Poderes usados em afinidades</dt><dd>{calculation.powerBudget.affinityCost}</dd></div><div><dt>Poderes usados da defesa extra</dt><dd>{calculation.powerBudget.defenseCost}</dd></div>
          <div><dt>Poderes usados de outras a&ccedil;&otilde;es</dt><dd>{props.structuredPowerUsed === undefined ? 'A revisar' : props.structuredPowerUsed + calculation.powerBudget.checkboxCost}</dd></div>
          <div><dt>Poderes usados na Imunidade de Efeitos de Condi&ccedil;&atilde;o</dt><dd>{calculation.powerBudget.immunityCost}</dd></div>
        </dl>
      </section>
    </aside>
    </div>
    {pendingRemoval && <div className="fu-confirm-backdrop"><section role="alertdialog" aria-modal="true" aria-labelledby="fu-remove-title" aria-describedby="fu-remove-description" className="fu-confirm-dialog"><h2 id="fu-remove-title">Remover {pendingRemoval.label}?</h2><p id="fu-remove-description">Este item contém dados preenchidos. Confirme para removê-lo do rascunho.</p><div className="form-actions"><button type="button" className="secondary-button" onClick={() => setPendingRemoval(null)}>Cancelar remoção</button><button type="button" className="danger-button" onClick={confirmRemove}>Confirmar remoção</button></div></section></div>}
  </form>;
}

export function FabulaUltimaViewer(props: ViewerProps) {
  const { document } = props.record;
  const [imageOpen, setImageOpen] = useState(false);
  const viewModel = buildFabulaUltimaViewModel(document, props.displayPowers ?? props.structuredPowers);
  const portraitButton = useRef<HTMLButtonElement>(null);
  const imageViewerRef = useRef<HTMLElement>(null);
  const displayPowers = props.displayPowers ?? (viewModel.sections.registeredTraits ?? []).map((power) => ({ ...power, budgetCost: 1 }));
  useEffect(() => {
    if (!imageOpen) return;
    imageViewerRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImageOpen(false);
      if (event.key === 'Tab') {
        event.preventDefault();
        imageViewerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      portraitButton.current?.focus();
    };
  }, [imageOpen]);
  return <article className={`detail-content fu-monster-sheet${props.previewMode ? ' is-preview' : ''}`} role={props.previewMode ? undefined : 'dialog'} aria-modal={props.previewMode ? undefined : true} aria-label={`Ficha de ${document.name}`}>
    {!props.previewMode && <header className="monster-sheet-header"><button className="back-link" onClick={props.onClose}>← Voltar à biblioteca</button><div className="sheet-actions"><button className="secondary-button fu-print-action" type="button" onClick={() => window.print()}>Imprimir / Salvar PDF</button><button className="secondary-button" onClick={props.onEdit}>Editar</button><button className="secondary-button" onClick={() => props.onArchive(document.status !== 'archived')}>{document.status === 'archived' ? 'Desarquivar' : 'Arquivar'}</button><button className="danger-button" onClick={props.onTrash}>Remover</button><button className="secondary-button" onClick={props.onExport}>Exportar</button></div></header>}
    <div className={props.record.imageDataUrl ? 'fu-sheet-identity has-image' : 'fu-sheet-identity'}>
      {props.record.imageDataUrl && <button ref={portraitButton} type="button" className="monster-sheet-image fu-sheet-image" onClick={() => setImageOpen(true)} aria-label={`Ampliar imagem de ${document.name}`}><img src={props.record.imageDataUrl} alt={`Imagem de ${document.name}`} /><span>Ampliar imagem</span></button>}
      <div className="fu-sheet-introduction"><div className="fu-sheet-title-row"><h2 id="fu-monster-title" className="monster-title-with-favorite">{viewModel.identity.name}{props.titleAccessory}</h2><p>Nível {viewModel.identity.level} <span aria-hidden="true">◆</span> {viewModel.identity.species}</p></div><p className="fu-sheet-rank">{viewModel.identity.rank}{viewModel.identity.soldiersEquivalent ? ` (${viewModel.identity.soldiersEquivalent} em soldados)` : ''}{viewModel.identity.villain !== 'Nenhum' ? ` · Vilão ${viewModel.identity.villain}` : ''}</p>{viewModel.identity.traitSummary && <p className="fu-sheet-trait-summary"><strong>Traços:</strong> {viewModel.identity.traitSummary}</p>}{viewModel.identity.description && <p className="fu-sheet-description"><strong>Descrição:</strong> {viewModel.identity.description}</p>}{viewModel.sections.registeredTraits && <p className="fu-sheet-traits"><strong>Poderes registrados:</strong> {viewModel.sections.registeredTraits.map((trait) => trait.name).join(', ')}</p>}</div>
    </div>
    <dl className="fu-primary-stat-ribbon" aria-label={'Atributos e estat\u00edsticas de ' + viewModel.identity.name}>
      {viewModel.attributes.map((attribute) => <div className="fu-primary-stat" key={attribute.key}><dt>{attribute.label}</dt><dd>d{attribute.die}</dd></div>)}
      <div className="fu-vitals-stat" role="group" aria-label={'Pontos de Vida m\u00e1ximos e Crise'}><dt>PV</dt><dd>{viewModel.statistics.hp ?? 'A revisar'}</dd><dt>Crise</dt><dd>{viewModel.statistics.crisis ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat fu-mp-stat"><dt>{'PM m\u00e1ximo'}</dt><dd>{viewModel.statistics.mp ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat"><dt>Iniciativa</dt><dd>{viewModel.statistics.initiative ?? 'A revisar'}</dd></div>
    </dl>
    <div className="fu-secondary-stat-ribbon" aria-label={'Defesas, b\u00f4nus e afinidades'}>
      <dl className="fu-secondary-stats">
        <div className="fu-secondary-stat"><dt>DEF efetiva</dt><dd>{viewModel.statistics.defense ?? 'A revisar'}</dd></div>
        <div className="fu-secondary-stat"><dt>DEF.M efetiva</dt><dd>{viewModel.statistics.magicDefense ?? 'A revisar'}</dd></div>
        <div className="fu-secondary-stat"><dt>{'Precis\u00e3o'}</dt><dd>+{viewModel.statistics.precision}</dd></div>
        <div className="fu-secondary-stat"><dt>Magia</dt><dd>+{viewModel.statistics.magic}</dd></div>
        <div className="fu-secondary-stat"><dt>{'B\u00f4nus de dano'}</dt><dd>+{viewModel.statistics.damageBonus}</dd></div>
      </dl>
      <div className="fu-affinity-strip" role="group" aria-label="Afinidades de dano">
        {viewModel.affinities.map((affinity) => <div className={`fu-affinity-cell fu-affinity-${affinity.key} is-${affinity.state}`} key={affinity.key}>
          <button type="button" aria-label={affinity.label + ' \u2014 ' + affinity.stateLabel} title={affinity.label + ' \u2014 ' + affinity.stateLabel}>
            <span className="fu-affinity-icon" aria-hidden="true">{affinityIconGlyphs[affinity.key]}</span>
            <span className="fu-affinity-code" aria-hidden="true">{affinity.code ?? '\u00b7'}</span>
          </button>
        </div>)}
      </div>
    </div>
    {viewModel.sections.conditionImmunities.recorded.length > 0 && <p className="fu-condition-immunities"><strong>{'Imunidades a condi\u00e7\u00f5es registradas:'}</strong> {viewModel.sections.conditionImmunities.recorded.map((item) => item.label).join(', ')}</p>}
    {viewModel.sections.attacks && <section className="fu-rule-section fu-rule-attacks"><h3>Ataques</h3><ul>{viewModel.sections.attacks.map((item, index) => { const attack = props.structuredAttacks?.[index]; const weapon = document.equipment.find((entry) => entry.itemCode && entry.itemCode === document.attacks[index]?.weaponItemCode); const abbreviations: Record<string, string> = { dexterity: 'DES', insight: 'AST', might: 'VIG', will: 'VON' }; const weaponCatalog = catalogEntry(weapon?.itemCode); const attackAttributes = attack?.testAttributes ?? (weaponCatalog && 'attackAttributes' in weaponCatalog ? weaponCatalog.attackAttributes : null); const attackModifier = attack?.modifier ?? (weaponCatalog && 'precisionModifier' in weaponCatalog ? weaponCatalog.precisionModifier : null); const attributes = attackAttributes?.map((key: string) => abbreviations[key] ?? key).join(' + '); const roll = attributes ? '\u3010' + attributes + '\u3011' + (attackModifier == null ? '' : (attackModifier >= 0 ? '+' : '') + attackModifier) : null; const damage = attack?.damageFormula ?? (weaponCatalog && 'damageFormula' in weaponCatalog ? weaponCatalog.damageFormula : null); const hasStructured = Boolean(attack || weaponCatalog); return <li className="fu-rule-row" key={item.name + '-' + index}><p><span className="fu-rule-icon" aria-hidden="true">{document.attacks[index]?.range === 'ranged' ? 'R' : 'p'}</span><strong>{item.name || 'Ataque sem nome'}{weapon ? ' (' + weapon.name + ')' : ''}</strong><span className="fu-rule-meta">{item.range} · alvo: {item.target} · dano: {item.damageType}</span>{hasStructured && <span className="fu-rule-meta">{weapon?.hands ? <> &diams; {weapon.hands === 1 ? 'Uma M&atilde;o' : 'Duas M&atilde;os'}</> : null}{attack?.target && <> &diams; <strong>Alvo ou alcance:</strong> {attack.target}</>}{roll && <> &diams; <strong>Teste:</strong> <strong>{roll}</strong></>}{damage && <> &diams; <strong>Dano:</strong> <strong>{damage.replace(/[\[\]\u3010\u3011]/g, '').replace(/\bRA\b/g, '[RA]')}</strong> de dano <strong>{item.damageType.toLowerCase()}</strong></>}</span>}{(attack?.effect || attack?.text || item.text) && <span className="fu-rule-inline-description">&diams; <strong>Descrição:</strong> {attack?.text ?? item.text}{attack?.effect && <> &diams; <strong>Efeito:</strong> {attack.effect}</>}</span>}</p></li>; })}</ul></section>}
    {viewModel.sections.spells && <section className="fu-rule-section fu-rule-spells"><h3>Feiti&ccedil;os</h3><ul>{viewModel.sections.spells.map((item, index) => { const spell = props.structuredSpells?.[index]; const abbreviations: Record<string, string> = { dexterity: 'DES', insight: 'AST', might: 'VIG', will: 'VON' }; const attributes = spell?.testAttributes?.map((key: string) => abbreviations[key] ?? key).join(' + ') ?? (spell?.testAttribute ? abbreviations[spell.testAttribute] : null); const roll = attributes ? '\u3010' + attributes + '\u3011' + (spell?.modifier == null ? '' : (spell.modifier >= 0 ? '+' : '') + spell.modifier) : null; const cost = spell?.cost?.value == null ? null : String(spell.cost.value) + (spell.cost.kind === 'special' ? '' : ' MP'); return <li className="fu-rule-row" key={item.name + '-' + index}><p><span className="fu-rule-icon fu-spell-icon" aria-hidden="true">C</span><strong>{item.name || 'Feiti&ccedil;o sem nome'}</strong>{item.offensive && <span className="fu-offensive-icon" aria-label="Ofensivo">b</span>}<span className="fu-rule-meta">{roll && <> &diams; <strong>Par de atributos do teste:</strong> <strong>{roll}</strong></>}{(cost || (!spell ? item.cost : null)) && <> &diams; <strong>{cost ?? item.cost}</strong></>}{spell?.target && <> &diams; <strong>Alvo:</strong> {spell.target}</>}{spell?.duration && <> &diams; <strong>Duração:</strong> {spell.duration}</>}{spell?.damageType && <> &diams; <strong>Tipo de dano:</strong> {damageTypes.find(([code]) => code === spell.damageType)?.[1] ?? spell.damageType}</>}</span>{(spell?.text || spell?.effect || item.text) && <span className="fu-rule-inline-description"><strong>Descrição:</strong> {spell?.text ?? item.text}{spell?.effect && spell.effect !== spell.text && <> &diams; <strong>Efeito:</strong> {spell.effect}</>}</span>}</p></li>; })}</ul></section>}
    {viewModel.sections.actions && <section className="fu-rule-section fu-rule-actions"><h3>Outras ações</h3><ul>{viewModel.sections.actions.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><span className="fu-rule-icon" aria-hidden="true">S</span><strong>{item.name}</strong></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {displayPowers.length > 0 && <section className="fu-rule-section fu-rule-powers"><h3>Poderes ({displayPowers.length})</h3><ul>{displayPowers.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><span className="fu-rule-icon" aria-hidden="true">b</span><strong>{item.name} ({item.budgetCost})</strong></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {viewModel.sections.equipment && <section className="fu-rule-section"><h3>Equipamento</h3><ul>{viewModel.sections.equipment.map((item, index) => { const entry = document.equipment[index]; const catalog = catalogEntry(entry?.itemCode); const displayPrice = entry?.price ?? catalog?.price ?? null; const abbreviations: Record<string, string> = { dexterity: 'DES', insight: 'AST', might: 'VIG', will: 'VON' }; const attributes = catalog && 'attackAttributes' in catalog && catalog.attackAttributes ? catalog.attackAttributes.map((key) => abbreviations[key] ?? key).join(' + ') : null; const precision = catalog && 'precisionModifier' in catalog && catalog.precisionModifier ? (catalog.precisionModifier >= 0 ? '+' : '') + catalog.precisionModifier : ''; return <li className="fu-rule-row" key={item.name + '-' + index}><p><strong>{item.kind}:</strong> {item.name || 'Equipamento sem nome'}{item.kind === 'Arma' && item.category && <> ({item.category})</>}{item.kind === 'Arma' && <><span className="fu-rule-icon" aria-hidden="true">{catalog && 'range' in catalog && catalog.range === 'ranged' ? 'R' : 'p'}</span><span className="fu-rule-meta">{item.handLabel !== 'N&atilde;o se aplica' && <> &diams; {item.handLabel}</>}{attributes && <> &diams; <strong>{'\u3010' + attributes + '\u3011' + precision}</strong></>}{catalog && 'damageFormula' in catalog && <> &diams; <strong>{'\u3010' + catalog.damageFormula + '\u3011'}</strong> dano <strong>f&iacute;sico</strong></>}</span></>}<span className="fu-rule-meta"> &diams; <strong>{displayPrice ?? '—'}</strong> zenit</span></p>{item.notes && <p className="fu-rule-effect">{item.notes}</p>}</li>; })}</ul></section>}
    {viewModel.sections.notes && <section className="fu-rule-section"><h3>Notas</h3><p className="fu-preserved-text"><svg className="fu-note-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3.5h12a2 2 0 0 1 2 2v15H6a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3Z"/><path d="M7 7h9M7 11h9M7 15h9M7 19h13"/></svg>{viewModel.sections.notes}</p></section>}
    {viewModel.sections.references && <section className="fu-rule-section"><h3>Referências</h3><ul>{viewModel.sections.references.map((source, index) => <li className="fu-rule-row" key={`${source.title}-${index}`}><p><strong>{source.title}</strong>{source.page ? ` · p. ${source.page}` : ''}</p>{source.notes && <p className="fu-rule-effect">{source.notes}</p>}</li>)}</ul></section>}
    {viewModel.sections.phases && <section className="fu-rule-section"><h3>Fases</h3>{viewModel.sections.phases.map((phase, index) => <div className="fu-rule-row" key={`${phase.name}-${index}`}><p><strong>{phase.name}</strong></p>{phase.trigger && <p className="fu-rule-effect">Gatilho: {phase.trigger}</p>}{phase.changes && <p className="fu-rule-effect">Mudanças: {phase.changes}</p>}{phase.text && <p className="fu-rule-effect">{phase.text}</p>}</div>)}</section>}
    {viewModel.technical.spellsNeedReview && <p className="fu-review-notice" role="status">Há feitiços importados preservados sem interpretação mecânica. Revise os dados de origem antes de usá-los como regras.</p>}
    {imageOpen && props.record.imageDataUrl && createPortal(<div className="image-viewer-backdrop" role="presentation" onClick={() => setImageOpen(false)}><section ref={imageViewerRef} className="image-viewer" role="dialog" aria-modal="true" aria-label={`Imagem de ${document.name}`} tabIndex={-1}><img src={props.record.imageDataUrl} alt={`Imagem ampliada de ${document.name}`} onClick={() => setImageOpen(false)} /></section></div>, globalThis.document.body)}
  </article>;
}
