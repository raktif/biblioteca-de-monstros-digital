import { useEffect, useMemo, useRef, useState } from 'react';
import type { SystemEditorProps, SystemViewerProps } from '../../../src/core/systems/system-module';
import type { FabulaUltimaMonsterDomainV1 } from './generated/monster-v1';
import { calculateFabulaUltima } from './calculations';
import { affinityStates, attributeDice, attackRanges, conditions, damageTypes, equipmentKindLabel, equipmentKinds, handCountLabel, handCounts, ranks, species, spellCostKinds, targetDefenses, weaponCategories, weaponCategoryLabel, villains } from './vocabularies';
import { validateFabulaUltima } from './validation';
import equipmentCatalog from '../catalogs/v1/equipment.json';
import { buildFabulaUltimaViewModel } from './view-model';

type Monster = FabulaUltimaMonsterDomainV1;
type EditorProps = SystemEditorProps<Monster> & { structuredPowerUsed?: number; structuredPowerAvailable?: number | null; structuredPowers?: readonly { budgetCost: number }[] };
type ViewerProps = SystemViewerProps<Monster> & { previewMode?: boolean; structuredPowers?: readonly { budgetCost: number }[] };
const labels = { might: 'Vigor', dexterity: 'Destreza', insight: 'Astúcia', will: 'Vontade', physical: 'Físico', air: 'Ar', bolt: 'Raio', dark: 'Trevas', earth: 'Terra', fire: 'Fogo', ice: 'Gelo', light: 'Luz', poison: 'Veneno' } as const;
const statLabels: Record<string, string> = { hp: 'Pontos de Vida máximos', crisis: 'Ponto de Crise', mp: 'Pontos de Mana máximos', initiative: 'Iniciativa', defense: 'Defesa', magicDefense: 'Defesa Mágica', precision: 'Precisão', magic: 'Magia', damageBonus: 'Bônus de dano', turnsPerRound: 'Turnos por rodada' };
const catalogEntry = (code: string | null | undefined) => equipmentCatalog.items.find((item) => item.code === code);
const catalogItemLabel = (code: string | null | undefined) => catalogEntry(code)?.name ?? (code ? `Referência de catálogo ${code}` : null);

function Field({ label, value, onChange, type = 'text', min, max }: { label: string; value: string | number; onChange(value: string): void; type?: string; min?: number; max?: number }) {
  return <label>{label}<input type={type} value={value} min={min} max={max} onChange={(event) => onChange(event.target.value)} /></label>;
}
function Select({ label, value, options, onChange }: { label: string; value: string | number; options: readonly (readonly [string | number, string])[]; onChange(value: string): void }) {
  return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([code, title]) => <option key={code} value={code}>{title}</option>)}</select></label>;
}
function AttributeDiceControl({ attribute, value, onChange }: { attribute: keyof Monster['attributes']; value: Monster['attributes'][keyof Monster['attributes']]; onChange(value: 6 | 8 | 10 | 12): void }) {
  return <fieldset className="fu-die-control"><legend>{labels[attribute]}</legend>{attributeDice.map((die) => <label key={die}><input type="radio" name={`attribute-${attribute}`} value={die} checked={value === die} onChange={() => onChange(die)} /><span>d{die}</span></label>)}</fieldset>;
}
function ListActions({ onUp, onDown, onDuplicate, onRemove }: { onUp(): void; onDown(): void; onDuplicate(): void; onRemove(button: HTMLButtonElement): void }) {
  return <div className="form-actions"><button type="button" className="secondary-button" onClick={onUp} aria-label="Mover para cima">↑</button><button type="button" className="secondary-button" onClick={onDown} aria-label="Mover para baixo">↓</button><button type="button" className="secondary-button" onClick={onDuplicate}>Duplicar</button><button type="button" className="secondary-button" onClick={(event) => onRemove(event.currentTarget)}>Remover</button></div>;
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

function EditorSection({ title, className = '', children }: { title: string; className?: string; children: React.ReactNode }) {
  return <details open className={`fu-editor-section ${className}`}><summary><span role="heading" aria-level={3}>{title}</span><span aria-hidden="true">⌄</span></summary>{children}</details>;
}

export function FabulaUltimaEditor(props: EditorProps) {
  const initial = props.initial;
  const [draft, setDraft] = useState<Monster>(() => structuredClone(initial!));
  const [progressionJustification, setProgressionJustification] = useState('');
  const [rememberedSoldiersEquivalent, setRememberedSoldiersEquivalent] = useState(initial?.rank.kind === 'champion' ? initial.rank.soldiersEquivalent ?? 1 : 1);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(props.initialImage ?? null);
  const [removeImage, setRemoveImage] = useState(false);
  const [pendingEquipmentKindChange, setPendingEquipmentKindChange] = useState<{ index: number; kind: Monster['equipment'][number]['kind'] } | null>(null);
  const [catalogSearch, setCatalogSearch] = useState<Record<number, string>>({});
  const [pendingRemoval, setPendingRemoval] = useState<{ list: 'equipment' | 'attacks' | 'traits' | 'actions' | 'spells' | 'phases' | 'sources'; index: number; label: string; filled: boolean } | null>(null);
  const removalReturnFocus = useRef<HTMLElement | null>(null);
  const removalFallbackFocus = useRef<HTMLElement | null>(null);
  const [focusRestoreTick, setFocusRestoreTick] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const update = (changes: Partial<Monster>) => setDraft((current) => ({ ...current, ...changes }));
  const calculation = useMemo(() => calculateFabulaUltima({ ...draft, progressionJustification }), [draft, progressionJustification]);
  const validation = validateFabulaUltima(draft);
  if (!initial) return <section role="alert"><p>Não foi possível carregar o rascunho desta ficha.</p></section>;
  const onSave = async (event: React.FormEvent) => { event.preventDefault(); if (!validation.valid || props.saving) return; await props.onSave(draft, imageDataUrl, removeImage); };
  const choices = (pairs: readonly (readonly [string, string])[]) => pairs;
  const equipmentOptions = (kind: Monster['equipment'][number]['kind'], itemCode: string | null | undefined, query = ''): readonly (readonly [string | number, string])[] => [
    ['', 'Sem item do catálogo'] as const,
    ...equipmentCatalog.items.filter((item) => item.kind === kind && (!query.trim() || `${item.name} ${item.code}`.toLocaleLowerCase('pt-BR').includes(query.trim().toLocaleLowerCase('pt-BR')) || item.code === itemCode)).map((item) => [item.code, item.name] as const),
    ...(itemCode && !equipmentCatalog.items.some((item) => item.code === itemCode && item.kind === kind)
      ? [[itemCode, `${equipmentCatalog.items.find((item) => item.code === itemCode)?.name ?? `Código preservado: ${itemCode}`} — vínculo incompatível`] as const]
      : []),
  ];
  const categoryOptions = [['', 'Não se aplica'], ...weaponCategories] as const;
  const handOptions = [['', 'Não se aplica'], ...handCounts.map((value) => [value, value === 1 ? 'Uma mão' : 'Duas mãos'] as const)] as const;
  const setList = <K extends 'equipment' | 'attacks' | 'traits' | 'actions' | 'spells' | 'phases' | 'sources'>(key: K, values: Monster[K]) => {
    if (key === 'equipment' && pendingEquipmentKindChange) setPendingEquipmentKindChange(null);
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
    else setList('sources', draft.sources.filter((_, i) => i !== index));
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
  const handleEditorKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
      const target = event.target;
      if (target instanceof Element && target.closest('textarea, select, input:not([type="button"]):not([type="submit"]), [contenteditable], [role="textbox"]')) return;
      event.preventDefault();
      event.currentTarget.requestSubmit();
    }
  };
  const updateEquipment = (index: number, changes: Partial<Monster['equipment'][number]>) => setList('equipment', draft.equipment.map((entry, i) => i === index ? { ...entry, ...changes } : entry));
  const requestEquipmentKindChange = (index: number, kind: Monster['equipment'][number]['kind']) => {
    const item = draft.equipment[index];
    if (!item || item.kind === kind) return;
    const catalogItem = equipmentCatalog.items.find((candidate) => candidate.code === item.itemCode);
    if (item.itemCode && catalogItem?.kind !== kind) {
      setPendingEquipmentKindChange({ index, kind });
      return;
    }
    setList('equipment', draft.equipment.map((entry, i) => i === index ? { ...entry, kind } : entry));
  };
  const confirmEquipmentKindChange = () => {
    if (!pendingEquipmentKindChange) return;
    const { index, kind } = pendingEquipmentKindChange;
    setList('equipment', draft.equipment.map((entry, i) => i === index ? { ...entry, kind, itemCode: null } : entry));
    setPendingEquipmentKindChange(null);
  };
  return <form className="monster-form fu-monster-form" onSubmit={onSave} onKeyDown={handleEditorKeyDown}>
    <header className="fu-editor-header"><div><p className="kicker">FÁBULA ÚLTIMA</p><h2>Editar monstro</h2><p>Organize os dados da criatura e revise os cálculos antes de salvar. Atalho: Ctrl/⌘+Enter salva a ficha.</p></div><div className="fu-editor-header-actions"><button type="button" className="secondary-button" onClick={props.onCancel}>Cancelar</button><button type="submit" className="primary-button" disabled={!validation.valid || props.saving}>{props.saving ? 'Salvando…' : 'Salvar ficha'}</button></div></header>
    {props.serverError && <p role="alert">{props.serverError}</p>}
    {!validation.valid && <div role="alert"><h3>Corrija os campos obrigatórios</h3><ul>{validation.issues.map((issue, index) => <li key={`${issue.path}-${index}`}>{issue.path}: {issue.message}</li>)}</ul></div>}
    <button type="button" className="fu-preview-toggle" aria-expanded={previewOpen} aria-controls="fu-editor-preview" onClick={() => setPreviewOpen((open) => !open)}>{previewOpen ? 'Ocultar prévia' : 'Mostrar prévia'}</button>
    <div className="fu-editor-layout">
    <div className="fu-editor-main">
    <EditorSection title="Informações básicas" className="fu-editor-basics"><fieldset><legend>Identidade</legend><Field label="Nome" value={draft.name} onChange={(name) => update({ name })} /><label>Descrição da origem<textarea value={draft.description ?? ''} onChange={(event) => update({ description: event.target.value || undefined })} /></label><label className="fu-image-upload-field">Imagem da ficha<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { if (typeof reader.result === 'string') { setImageDataUrl(reader.result); setRemoveImage(false); } }; reader.readAsDataURL(file); }} /></label>{imageDataUrl && <img src={imageDataUrl} alt={`Imagem de ${draft.name}`} width="160" />} {(imageDataUrl || draft.image) && <button type="button" className="secondary-button" onClick={() => { setImageDataUrl(null); setRemoveImage(true); }}>Remover imagem</button>}</fieldset>
    <fieldset className="fu-editor-level"><legend>Nível, espécie, patente e vilão</legend><Field label="Nível" type="number" min={5} max={60} value={draft.level} onChange={(value) => update({ level: Number(value) })} /><Select label="Espécie" value={draft.species} options={choices(species)} onChange={(species) => update({ species: species as Monster['species'] })} /><Select label="Patente" value={draft.rank.kind} options={choices(ranks)} onChange={(kind) => { if (draft.rank.kind === 'champion') setRememberedSoldiersEquivalent(draft.rank.soldiersEquivalent ?? 1); if (kind === 'champion') update({ rank: { kind, soldiersEquivalent: draft.rank.kind === 'champion' ? draft.rank.soldiersEquivalent ?? 1 : rememberedSoldiersEquivalent } }); else update({ rank: { kind: kind as 'soldier' | 'elite' } }); }} />{draft.rank.kind === 'champion' ? <Field label="Equivalente em soldados (N)" type="number" min={1} value={draft.rank.soldiersEquivalent ?? 1} onChange={(value) => { const n = Number(value); setRememberedSoldiersEquivalent(n); update({ rank: { kind: 'champion', soldiersEquivalent: n } }); }} /> : rememberedSoldiersEquivalent > 1 && <p>O valor N ({rememberedSoldiersEquivalent}) fica preservado enquanto você edita e só será salvo se a patente for Campeão.</p>}<Select label="Vilão" value={draft.villain.kind} options={choices(villains)} onChange={(kind) => update({ villain: { kind: kind as Monster['villain']['kind'] } })} /></fieldset></EditorSection>
    <EditorSection title="Atributos e progressão"><fieldset><legend>Atributos básicos</legend>{(Object.keys(labels).slice(0, 4) as (keyof Monster['attributes'])[]).map((key) => <AttributeDiceControl key={key} attribute={key} value={draft.attributes[key]} onChange={(die) => update({ attributes: { ...draft.attributes, [key]: die } })} />)}<Field label="Justificativa de progressão, se necessária" value={progressionJustification} onChange={setProgressionJustification} /><p>Distribuições fora dos modelos reconhecidos permanecem como registradas; informe a justificativa sem alterar os dados automaticamente.</p></fieldset></EditorSection>
    <details className="fu-editor-advanced"><summary>Estatísticas calculadas e auditoria</summary><fieldset><legend>Valores calculados</legend><dl>{Object.entries(calculation.stats).map(([key, value]) => <div key={key}><dt>{statLabels[key] ?? key}</dt><dd>{value ?? 'indisponível'}</dd></div>)}</dl><details><summary>Ver composição dos cálculos</summary><ul>{calculation.contributions.map((item, index) => <li key={`${item.stat}-${index}`}>{statLabels[item.stat] ?? item.stat}: {item.operation} {item.value} — {item.origin.detail} ({item.origin.path})</li>)}</ul></details>{calculation.notices.map((notice) => <p key={notice.code} role="status">{notice.message}</p>)}</fieldset>{draft.sourceMetadata && <section><h4>Dados importados preservados</h4><p>Formato: {draft.sourceMetadata.sourceFormat}; versão do adaptador: {draft.sourceMetadata.adapterVersion}</p><ul>{draft.sourceMetadata.unmapped.map((item, index) => <li key={`${item.path}-${index}`}><code>{item.path}</code>: <code>{item.rawJson}</code></li>)}</ul></section>}</details>
    <EditorSection title="Defesas, afinidades e condições"><fieldset><legend>Afinidades e condições</legend>{(Object.keys(labels).slice(4) as (keyof Monster['affinities'])[]).map((key) => <Select key={key} label={labels[key]} value={draft.affinities[key]} options={affinityStates} onChange={(value) => update({ affinities: { ...draft.affinities, [key]: value as Monster['affinities'][typeof key] } })} />)}<p>Imunidades condicionais da espécie: {calculation.species.conditionImmunities.join(', ') || 'nenhuma'}</p><fieldset><legend>Imunidades condicionais registradas</legend>{conditions.map(([code, label]) => <label key={code}><input type="checkbox" checked={(draft.conditionImmunities ?? []).includes(code as NonNullable<Monster['conditionImmunities']>[number])} onChange={(event) => { const current = draft.conditionImmunities ?? []; update({ conditionImmunities: event.target.checked ? [...new Set([...current, code as NonNullable<Monster['conditionImmunities']>[number]])] : current.filter((item) => item !== code) }); }} />{label}</label>)}</fieldset></fieldset></EditorSection>
    <EditorSection title="Equipamento"><fieldset><legend>Equipamento</legend>{draft.equipment.map((item, index) => {
      const linkedItem = catalogEntry(item.itemCode);
      const nameIsOverride = Boolean(linkedItem && item.name.trim() !== linkedItem.name);
      const hasWeaponFieldsOnOtherKind = item.kind !== 'weapon' && (item.category !== null && item.category !== undefined || item.hands !== null && item.hands !== undefined);
      return <div key={index}>
        <Select label="Tipo de equipamento" value={item.kind} options={equipmentKinds} onChange={(kind) => requestEquipmentKindChange(index, kind as typeof item.kind)} />
        <label>Buscar no catálogo (nome ou código)<input value={catalogSearch[index] ?? ''} onChange={(event) => setCatalogSearch((current) => ({ ...current, [index]: event.target.value }))} placeholder="Nome ou código" /></label><Select label="Item do catálogo de equipamento" value={item.itemCode ?? ''} options={equipmentOptions(item.kind, item.itemCode, catalogSearch[index])} onChange={(itemCode) => updateEquipment(index, { itemCode: itemCode || null })} />{linkedItem && <p className="fu-catalog-effects" role="status">Detalhes do catálogo ({linkedItem.code}): {linkedItem.defense && `DEF ${linkedItem.defense.kind === 'fixed' ? linkedItem.defense.value : 'conforme atributo'}`}{linkedItem.magicDefense && `; DEF M conforme ${linkedItem.magicDefense.attribute}`}{linkedItem.initiativeModifier !== undefined && `; iniciativa ${linkedItem.initiativeModifier > 0 ? '+' : ''}${linkedItem.initiativeModifier}`}{!linkedItem.defense && !linkedItem.magicDefense && linkedItem.initiativeModifier === undefined && 'sem efeitos mec?nicos registrados'}.</p>}
        <Field label={`Nome do equipamento ${index + 1} (personalizado se divergir do catálogo)`} value={item.name} onChange={(name) => updateEquipment(index, { name })} />
        {linkedItem && nameIsOverride && <p role="status">Nome personalizado: “{item.name || 'sem nome'}”; item-base do catálogo: “{linkedItem.name}”. O nome foi preservado e não altera o catálogo.</p>}
        {item.kind === 'weapon' ? <>
          <Select label="Categoria da arma" value={item.category ?? ''} options={categoryOptions} onChange={(category) => updateEquipment(index, { category: (category || null) as typeof item.category })} />
          <Select label="Empunhadura" value={item.hands ?? ''} options={handOptions} onChange={(hands) => updateEquipment(index, { hands: hands ? Number(hands) as 1 | 2 : null })} />
        </> : hasWeaponFieldsOnOtherKind && <div role="status">
          <p>Propriedades de arma preservadas embora a classe seja {equipmentKindLabel(item.kind)}: categoria {weaponCategoryLabel(item.category)}; empunhadura {handCountLabel(item.hands)}. Elas não serão tratadas como propriedades de {equipmentKindLabel(item.kind)}.</p>
          <button type="button" className="secondary-button" onClick={() => updateEquipment(index, { category: null, hands: null })}>Remover propriedades de arma incompatíveis</button>
        </div>}
        <label>Observações<textarea value={item.notes ?? ''} onChange={(event) => updateEquipment(index, { notes: event.target.value || null })} /></label>
        {pendingEquipmentKindChange?.index === index && <div role="alert"><p>Este equipamento está vinculado a {catalogItemLabel(item.itemCode)}. Para trocar a classe, o vínculo de catálogo será removido; nome, categoria, empunhadura e observações serão preservados. A prévia dos cálculos atualizará após confirmar.</p><button type="button" onClick={confirmEquipmentKindChange}>Confirmar classe e remover vínculo incompatível</button><button type="button" className="secondary-button" onClick={() => setPendingEquipmentKindChange(null)}>Cancelar troca</button></div>}
        <ListActions onUp={() => setList('equipment', reorder(draft.equipment, index, -1))} onDown={() => setList('equipment', reorder(draft.equipment, index, 1))} onDuplicate={() => setList('equipment', duplicate(draft.equipment, index))} onRemove={(button) => requestRemove('equipment', index, 'Equipamento', item, button)} />
      </div>;
    })}<button type="button" onClick={() => setList('equipment', [...draft.equipment, { kind: 'custom', itemCode: null, name: '', category: null, hands: null, notes: null }])}>Adicionar equipamento ou acessório personalizado</button></fieldset></EditorSection>
    <EditorSection title="Ataques básicos"><fieldset><legend>Ataques</legend>{draft.attacks.map((item, index) => <div key={index}><Field label="Nome do ataque" value={item.name} onChange={(name) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, name } : entry))} /><Select label="Arma vinculada" value={item.weaponItemCode ?? ''} options={[['', 'Sem arma vinculada'], ...draft.equipment.filter((entry) => entry.kind === 'weapon' && entry.itemCode).map((entry) => [entry.itemCode!, entry.name] as const), ...(item.weaponItemCode && !draft.equipment.some((entry) => entry.itemCode === item.weaponItemCode) ? [[item.weaponItemCode, `Referência preservada: ${item.weaponItemCode}`] as const] : [])]} onChange={(weaponItemCode) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, weaponItemCode: weaponItemCode || null } : entry))} /><Select label="Alcance" value={item.range} options={attackRanges} onChange={(range) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, range: range as typeof entry.range } : entry))} /><Select label="Defesa-alvo" value={item.targetDefense} options={targetDefenses} onChange={(targetDefense) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, targetDefense: targetDefense as typeof entry.targetDefense } : entry))} /><Select label="Tipo de dano" value={item.damageType} options={damageTypes} onChange={(damageType) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, damageType: damageType as typeof entry.damageType } : entry))} /><Select label="Condição aplicada" value={item.condition ?? ''} options={[[ '', 'Nenhuma' ], ...conditions]} onChange={(condition) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, condition: (condition || null) as typeof entry.condition } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('attacks', draft.attacks.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('attacks', reorder(draft.attacks, index, -1))} onDown={() => setList('attacks', reorder(draft.attacks, index, 1))} onDuplicate={() => setList('attacks', duplicate(draft.attacks, index))} onRemove={(button) => requestRemove('attacks', index, 'Ataque', item, button)} /></div>)}<button type="button" onClick={() => setList('attacks', [...draft.attacks, { name: '', range: 'melee', targetDefense: 'defense', damageType: 'physical', condition: null, text: null }])}>Adicionar ataque</button></fieldset></EditorSection>
    <EditorSection title="Feitiços"><fieldset><legend>Feitiços</legend>{draft.spells.map((item, index) => <div key={index}><Field label="Nome do feitiço" value={item.name} onChange={(name) => setList('spells', draft.spells.map((entry, i) => i === index ? { ...entry, name } : entry))} /><Select label="Tipo de custo" value={item.cost.kind} options={spellCostKinds} onChange={(kind) => setList('spells', draft.spells.map((entry, i) => i === index ? { ...entry, cost: { ...entry.cost, kind: kind as typeof entry.cost.kind } } : entry))} /><Field label="Custo (número ou texto)" value={item.cost.value ?? ''} onChange={(value) => setList('spells', draft.spells.map((entry, i) => i === index ? { ...entry, cost: { ...entry.cost, value: value === '' ? null : /^\d+$/.test(value) ? Number(value) : value } } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('spells', draft.spells.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('spells', reorder(draft.spells, index, -1))} onDown={() => setList('spells', reorder(draft.spells, index, 1))} onDuplicate={() => setList('spells', duplicate(draft.spells, index))} onRemove={(button) => requestRemove('spells', index, 'Feiti?o', item, button)} /></div>)}<button type="button" onClick={() => setList('spells', [...draft.spells, { name: '', cost: { kind: 'special', value: null }, text: null }])}>Adicionar feitiço</button></fieldset></EditorSection>
    <EditorSection title="Traços e poderes"><fieldset><legend>Traços e poderes</legend>{draft.traits.map((item, index) => <div key={index}><Field label="Nome do poder ou ação" value={item.name} onChange={(name) => setList('traits', draft.traits.map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('traits', draft.traits.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('traits', reorder(draft.traits, index, -1))} onDown={() => setList('traits', reorder(draft.traits, index, 1))} onDuplicate={() => setList('traits', duplicate(draft.traits, index))} onRemove={(button) => requestRemove('traits', index, 'Poder', item, button)} /></div>)}<button type="button" onClick={() => setList('traits', [...draft.traits, { name: '', text: null }])}>Adicionar poder ou ação</button>{calculation.notices.map((notice) => <p key={notice.code} role="status">Aviso: {notice.message}</p>)}</fieldset></EditorSection>
    <EditorSection title="Outras ações"><fieldset><legend>Ações importadas</legend>{(draft.actions ?? []).map((item, index) => <div key={index}><Field label="Nome da ação importada" value={item.name} onChange={(name) => setList('actions', (draft.actions ?? []).map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Descrição<textarea value={item.text ?? ''} onChange={(event) => setList('actions', (draft.actions ?? []).map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('actions', reorder(draft.actions ?? [], index, -1))} onDown={() => setList('actions', reorder(draft.actions ?? [], index, 1))} onDuplicate={() => setList('actions', duplicate((draft.actions ?? []), index))} onRemove={(button) => requestRemove('actions', index, 'Ação', item, button)} /></div>)}<button type="button" onClick={() => setList('actions', [...(draft.actions ?? []), { name: '', text: null }])}>Adicionar ação importada</button></fieldset></EditorSection>
    <EditorSection title="Notas, fases e regras"><fieldset><legend>Fases e regras</legend>{draft.phases.map((phase, index) => <div key={index}><Field label="Nome da fase" value={phase.name} onChange={(name) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, name } : entry))} /><label>Gatilho<textarea value={phase.trigger ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, trigger: event.target.value || null } : entry))} /></label><label>Mudanças<textarea value={phase.changes ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, changes: event.target.value || null } : entry))} /></label><label>Regras<textarea value={phase.text ?? ''} onChange={(event) => setList('phases', draft.phases.map((entry, i) => i === index ? { ...entry, text: event.target.value || null } : entry))} /></label>{draft.phases.length > 1 && <ListActions onUp={() => setList('phases', reorder(draft.phases, index, -1))} onDown={() => setList('phases', reorder(draft.phases, index, 1))} onDuplicate={() => setList('phases', duplicate(draft.phases, index))} onRemove={(button) => requestRemove('phases', index, 'Fase', phase, button)} />}</div>)}<button type="button" onClick={() => setList('phases', [...draft.phases, { name: '', trigger: null, changes: null, text: null }])}>Adicionar fase</button><label>Regras e notas<textarea value={draft.notes} onChange={(event) => update({ notes: event.target.value })} /></label></fieldset></EditorSection>
    <EditorSection title="Referências"><fieldset><legend>Referências</legend>{draft.sources.map((source, index) => <div key={index}><Field label="Fonte" value={source.title} onChange={(title) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, title } : entry))} /><Field label="Página" value={source.page ?? ''} onChange={(page) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, page: page || null } : entry))} /><label>Notas<textarea value={source.notes ?? ''} onChange={(event) => setList('sources', draft.sources.map((entry, i) => i === index ? { ...entry, notes: event.target.value || null } : entry))} /></label><ListActions onUp={() => setList('sources', reorder(draft.sources, index, -1))} onDown={() => setList('sources', reorder(draft.sources, index, 1))} onDuplicate={() => setList('sources', duplicate(draft.sources, index))} onRemove={(button) => requestRemove('sources', index, 'Referência', source, button)} /></div>)}<button type="button" onClick={() => setList('sources', [...draft.sources, { title: '', page: null, notes: null }])}>Adicionar referência</button></fieldset></EditorSection>
    </div>
    <aside id="fu-editor-preview" className={`fu-editor-preview${previewOpen ? ' is-open' : ''}`} aria-label="Prévia e orçamento da ficha">
      <section className="fu-editor-section fu-preview-sheet-section"><h3>Prévia da ficha</h3><FabulaUltimaViewer previewMode record={{ document: draft, imageDataUrl }} titleAccessory={null} onClose={() => undefined} onEdit={() => undefined} onArchive={() => undefined} onTrash={() => undefined} onExport={() => undefined} /></section>
      <section className="fu-editor-section fu-power-budget" aria-labelledby="fu-power-budget-title"><h3 id="fu-power-budget-title">Orçamento de poderes</h3><div className="fu-power-budget-values"><p><span>Poderes disponíveis</span><strong>{props.structuredPowerAvailable ?? calculation.powerBudget.total ?? 'A revisar'}</strong></p><p><span>Poderes utilizados</span><strong>{props.structuredPowerUsed ?? 'Não verificado'}</strong></p><p><span>Poderes restantes</span><strong>{props.structuredPowerUsed === undefined || (props.structuredPowerAvailable ?? calculation.powerBudget.total) === null ? 'A revisar' : (props.structuredPowerAvailable ?? calculation.powerBudget.total)! - props.structuredPowerUsed}</strong></p></div><details><summary>Composição dos disponíveis</summary><ul><li>Espécie: {calculation.powerBudget.base}</li><li>Nível: {calculation.powerBudget.level}</li><li>Vulnerabilidades: {calculation.powerBudget.vulnerability}</li><li>Patente: {calculation.powerBudget.rank ?? 'A revisar'}</li></ul></details><p className="fu-budget-explanation">{props.structuredPowerUsed === undefined ? 'Registros legados não permitem verificar o uso de poderes.' : 'Uso calculado somente com os custos explicitamente estruturados em Poderes adquiridos.'}</p></section>
    </aside>
    </div>
    {pendingRemoval && <div className="fu-confirm-backdrop"><section role="alertdialog" aria-modal="true" aria-labelledby="fu-remove-title" aria-describedby="fu-remove-description" className="fu-confirm-dialog"><h2 id="fu-remove-title">Remover {pendingRemoval.label}?</h2><p id="fu-remove-description">Este item contém dados preenchidos. Confirme para removê-lo do rascunho.</p><div className="form-actions"><button type="button" className="secondary-button" onClick={() => setPendingRemoval(null)}>Cancelar remoção</button><button type="button" className="danger-button" onClick={confirmRemove}>Confirmar remoção</button></div></section></div>}
  </form>;
}

export function FabulaUltimaViewer(props: ViewerProps) {
  const { document } = props.record;
  const [imageOpen, setImageOpen] = useState(false);
  const viewModel = buildFabulaUltimaViewModel(document, props.structuredPowers);
  const calculation = calculateFabulaUltima(document);
  const portraitButton = useRef<HTMLButtonElement>(null);
  const closeImageButton = useRef<HTMLButtonElement>(null);
  const technicalDetails = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!imageOpen) return;
    closeImageButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImageOpen(false);
      if (event.key === 'Tab') {
        event.preventDefault();
        closeImageButton.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      portraitButton.current?.focus();
    };
  }, [imageOpen]);
  useEffect(() => {
    const details = technicalDetails.current;
    if (!details) return;
    let wasOpenBeforePrint = details.open;
    const openTechnicalDetails = () => {
      wasOpenBeforePrint = details.open;
      details.open = true;
    };
    const restoreTechnicalDetails = () => { details.open = wasOpenBeforePrint; };
    window.addEventListener('beforeprint', openTechnicalDetails);
    window.addEventListener('afterprint', restoreTechnicalDetails);
    return () => {
      window.removeEventListener('beforeprint', openTechnicalDetails);
      window.removeEventListener('afterprint', restoreTechnicalDetails);
    };
  }, []);
  return <article className={`detail-content fu-monster-sheet${props.previewMode ? ' is-preview' : ''}`} role={props.previewMode ? undefined : 'dialog'} aria-modal={props.previewMode ? undefined : true} aria-label={`Ficha de ${document.name}`}>
    {!props.previewMode && <header className="monster-sheet-header"><button className="back-link" onClick={props.onClose}>← Voltar à biblioteca</button><div className="sheet-actions"><button className="secondary-button fu-print-action" type="button" onClick={() => window.print()}>Imprimir / Salvar PDF</button><button className="secondary-button" onClick={props.onEdit}>Editar</button><button className="secondary-button" onClick={() => props.onArchive(document.status !== 'archived')}>{document.status === 'archived' ? 'Desarquivar' : 'Arquivar'}</button><button className="danger-button" onClick={props.onTrash}>Remover</button><button className="secondary-button" onClick={props.onExport}>Exportar</button></div></header>}
    <div className={props.record.imageDataUrl ? 'fu-sheet-identity has-image' : 'fu-sheet-identity'}>
      {props.record.imageDataUrl && <button ref={portraitButton} type="button" className="monster-sheet-image fu-sheet-image" onClick={() => setImageOpen(true)} aria-label={`Ampliar imagem de ${document.name}`}><img src={props.record.imageDataUrl} alt={`Imagem de ${document.name}`} /><span>Ampliar imagem</span></button>}
      <div className="fu-sheet-introduction"><div className="fu-sheet-title-row"><h2 id="fu-monster-title" className="monster-title-with-favorite">{viewModel.identity.name}{props.titleAccessory}</h2><p>Nível {viewModel.identity.level} <span aria-hidden="true">◆</span> {viewModel.identity.species}</p></div><p className="fu-sheet-rank">{viewModel.identity.rank}{viewModel.identity.soldiersEquivalent ? ` (${viewModel.identity.soldiersEquivalent} em soldados)` : ''}{viewModel.identity.villain !== 'Nenhum' ? ` · Vilão ${viewModel.identity.villain}` : ''}</p>{viewModel.identity.description && <p className="fu-sheet-description">{viewModel.identity.description}</p>}{viewModel.sections.registeredTraits && <p className="fu-sheet-traits"><strong>Traços registrados:</strong> {viewModel.sections.registeredTraits.map((trait) => trait.name).join(', ')}</p>}</div>
    </div>
    <dl className="fu-primary-stat-ribbon" aria-label={`Atributos e estatísticas de ${viewModel.identity.name}`}>
      {viewModel.attributes.map((attribute) => <div className="fu-primary-stat" key={attribute.key}><dt>{attribute.label}</dt><dd>d{attribute.die}</dd></div>)}
      <div className="fu-primary-stat fu-hp-stat"><dt>PV máximo</dt><dd>{viewModel.statistics.hp ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat fu-crisis-stat"><dt>Crise</dt><dd>{viewModel.statistics.crisis ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat fu-mp-stat"><dt>PM máximo</dt><dd>{viewModel.statistics.mp ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat"><dt>Iniciativa</dt><dd>{viewModel.statistics.initiative ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat"><dt>DEF efetiva</dt><dd>{viewModel.statistics.defense ?? 'A revisar'}</dd></div>
      <div className="fu-primary-stat"><dt>DEF.M efetiva</dt><dd>{viewModel.statistics.magicDefense ?? 'A revisar'}</dd></div>
    </dl>
    <section className="fu-affinity-section" aria-label="Afinidades de dano">
      <h3>Afinidades</h3>
      <div className="fu-affinity-strip">
        {viewModel.affinities.map((affinity) => <div className={`fu-affinity-cell is-${affinity.state}`} key={affinity.key}>
          <button type="button" aria-label={`${affinity.label} — ${affinity.stateLabel}`}>
            <span className="fu-affinity-type" aria-hidden="true">{affinity.label.slice(0, 3).toLocaleUpperCase('pt-BR')}</span>
            <span className="fu-affinity-code" aria-hidden="true">{affinity.code ?? '·'}</span>
            <span className="fu-affinity-expanded" aria-hidden="true">{affinity.label} — {affinity.stateLabel}</span>
          </button>
        </div>)}
      </div>
      {viewModel.sections.conditionImmunities.recorded.length > 0 && <p className="fu-condition-immunities"><strong>Imunidades a condições registradas:</strong> {viewModel.sections.conditionImmunities.recorded.map((item) => item.label).join(', ')}</p>}
    </section>
    {viewModel.sections.attacks && <section className="fu-rule-section"><h3>Ataques básicos</h3><ul>{viewModel.sections.attacks.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><strong>{item.name || 'Ataque sem nome'}</strong><span className="fu-rule-meta"> · {item.range} · alvo: {item.target} · dano: {item.damageType}{item.condition ? ` · condição: ${item.condition}` : ''}</span></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {viewModel.sections.spells && <section className="fu-rule-section"><h3>Feitiços</h3><ul>{viewModel.sections.spells.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><strong>{item.name || 'Feitiço sem nome'}</strong><span className="fu-rule-meta"> · {item.cost}</span></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {viewModel.sections.actions && <section className="fu-rule-section"><h3>Outras ações</h3><ul>{viewModel.sections.actions.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><strong>{item.name}</strong></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {viewModel.sections.registeredTraits && <section className="fu-rule-section"><h3>Traços e poderes registrados</h3><ul>{viewModel.sections.registeredTraits.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><strong>{item.name}</strong></p>{item.text && <p className="fu-rule-effect">{item.text}</p>}</li>)}</ul></section>}
    {viewModel.sections.equipment && <section className="fu-rule-section"><h3>Equipamento</h3><ul>{viewModel.sections.equipment.map((item, index) => <li className="fu-rule-row" key={`${item.name}-${index}`}><p><strong>{item.name || 'Equipamento sem nome'}</strong><span className="fu-rule-meta"> · {item.kind}{item.category ? ` · ${item.category}` : ''}{item.kind === 'Arma' && item.handLabel !== 'Não se aplica' ? ` · ${item.handLabel}` : ''}</span></p>{item.notes && <p className="fu-rule-effect">{item.notes}</p>}</li>)}</ul></section>}
    {viewModel.sections.notes && <section className="fu-rule-section"><h3>Notas de uso</h3><p className="fu-preserved-text">{viewModel.sections.notes}</p></section>}
    {viewModel.sections.description && <section className="fu-rule-section"><h3>Descrição</h3><p className="fu-preserved-text">{viewModel.sections.description}</p></section>}
    {viewModel.sections.phases && <section className="fu-rule-section"><h3>Fases e regras</h3>{viewModel.sections.phases.map((phase, index) => <div className="fu-rule-row" key={`${phase.name}-${index}`}><p><strong>{phase.name}</strong></p>{phase.trigger && <p className="fu-rule-effect">Gatilho: {phase.trigger}</p>}{phase.changes && <p className="fu-rule-effect">Mudanças: {phase.changes}</p>}{phase.text && <p className="fu-rule-effect">{phase.text}</p>}</div>)}</section>}
    {viewModel.technical.spellsNeedReview && <p className="fu-review-notice" role="status">Há feitiços importados preservados sem interpretação mecânica. Revise os dados de origem antes de usá-los como regras.</p>}
    {!props.previewMode && <details ref={technicalDetails} className="fu-technical-details"><summary>Dados técnicos e composição dos cálculos</summary>
      <ul>{calculation.contributions.map((item, index) => <li key={`${item.stat}-${index}`}>{statLabels[item.stat] ?? item.stat}: {item.origin.detail} ({item.value}) — {item.origin.path}</li>)}</ul>
      {calculation.notices.length > 0 && <><h4>Avisos dos cálculos</h4><ul>{calculation.notices.map((notice, index) => <li key={`${notice.code}-${index}`}>{notice.message}</li>)}</ul></>}
      <p>Poderes disponíveis: {viewModel.powerBudget.available ?? 'A revisar'} · utilizados: {viewModel.powerBudget.used ?? 'não verificado'} · restantes: {viewModel.powerBudget.remaining ?? 'a revisar'}.</p>
      {viewModel.technical.equipment.length > 0 && <><h4>Referências técnicas de equipamento</h4><ul>{viewModel.technical.equipment.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}: código {item.itemCode ?? 'sem código'}; catálogo {item.catalogReference}{item.nameOverride && item.catalogName ? `; nome personalizado do item-base ${item.catalogName}` : ''}{item.categoryMismatch ? '; incompatibilidade preservada' : ''}</li>)}</ul></>}
      {viewModel.technical.sourceMetadata && <p>Origem: {viewModel.technical.sourceMetadata.sourceFormat}, versão do adaptador {viewModel.technical.sourceMetadata.adapterVersion}{viewModel.technical.sourceLocale ? ` · idioma ${viewModel.technical.sourceLocale}` : ''}</p>}
      {viewModel.technical.unresolvedSourceData.length > 0 && <><h4>Dados externos preservados sem interpretação</h4><ul>{viewModel.technical.unresolvedSourceData.map((item, index) => <li key={`${item.path}-${index}`}><code>{item.path}</code>: <code>{item.rawJson}</code></li>)}</ul></>}
      {viewModel.technical.source.length > 0 && <><h4>Referências</h4><ul>{viewModel.technical.source.map((source, index) => <li key={`${source.title}-${index}`}>{source.title}{source.page ? `, p. ${source.page}` : ''}{source.notes ? ` — ${source.notes}` : ''}</li>)}</ul></>}
    </details>}
    {imageOpen && props.record.imageDataUrl && <div className="image-viewer-backdrop" role="presentation" onClick={() => setImageOpen(false)}><section className="image-viewer" role="dialog" aria-modal="true" aria-label={`Imagem de ${document.name}`} onClick={(event) => event.stopPropagation()}><button ref={closeImageButton} type="button" className="dialog-close" aria-label="Fechar imagem" onClick={() => setImageOpen(false)}>×</button><img src={props.record.imageDataUrl} alt={`Imagem ampliada de ${document.name}`} /></section></div>}
  </article>;
}
