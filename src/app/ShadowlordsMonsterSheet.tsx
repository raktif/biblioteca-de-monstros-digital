import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Profile, ShadowlordsMonster } from '../../systems/shadowlords3e/web/generated/monster-v1';
import type { MonsterRecord } from '../infrastructure/monsters';
import { LimitedMarkdown } from './LimitedMarkdown';
import { TreasureReferences } from '../shared/treasure/TreasureReferences';
import { parseAlphabeticTreasureReferences } from '../shared/treasure/parse-alphabetic-references';
import { shadowlordsTreasureCatalog } from '../../systems/shadowlords3e/web/treasure/catalog';
import { activityOptions, climateOptions, damageTypeOptions, dietOptions, frequencyOptions, organizationOptions, sizeOptions, terrainOptions, traitCategoryOptions, spellModeOptions, breathShapeOptions, saveAttributeOptions } from '../domain/shadowlords-vocabularies';

type Props = {
  record: Omit<MonsterRecord, 'document'> & { document: ShadowlordsMonster };
  onClose: () => void; onEdit: () => void; onArchive: (archived: boolean) => void; onTrash: () => void; onExport: () => void; titleAccessory: ReactNode;
};

const attributeNames: Record<keyof Profile['statistics']['attributes'], string> = { for: 'FOR', agi: 'AGI', sau: 'SAÚ', int: 'INT', sab: 'SAB', per: 'PER' };
const attributeOrder: (keyof Profile['statistics']['attributes'])[] = ['for', 'agi', 'sau', 'int', 'sab', 'per'];
const dragonAgeOrder = ['hatchling', 'young', 'adult', 'old', 'ancient'];
const localized = (code: string, options: readonly (readonly [string, string])[]) => options.find(([value]) => value === code)?.[1] ?? code;

function readableKey(key: string): string {
  const labels: Record<string, string> = {
    label: 'Nome da variante', kind: 'Tipo de perfil', isPrimary: 'Perfil principal', climates: 'Climas', terrains: 'Terrenos', climateTerrainNotes: 'Observações sobre clima e terreno', frequency: 'Frequência', organization: 'Organização', activityPeriods: 'Períodos de atividade', activityNotes: 'Observações sobre atividade', diet: 'Alimentação', quantityEncounter: 'Quantidade por encontro', size: 'Tamanho', morale: 'Moral', treasure: 'Tesouro', specialDefensesSummary: 'Resumo das defesas especiais', magicProtectionSummary: 'Resumo da proteção mágica', profileNotes: 'Notas da variante', statistics: 'Estatísticas', type: 'Sistema', attributes: 'Atributos', for: 'Força', agi: 'Agilidade', sau: 'Saúde', int: 'Inteligência', sab: 'Sabedoria', per: 'Percepção', hitPoints: 'Pontos de vida', defense: 'Defesa', final: 'Defesa final', natural: 'Defesa natural', armorBonus: 'Bônus de armadura', shieldBonus: 'Bônus de escudo', magicBonus: 'Bônus mágico', otherBonus: 'Outros bônus', otherDescription: 'Descrição de outros bônus', damageReductions: 'Reduções de dano', attacks: 'Ataques', skills: 'Habilidades', traits: 'Traços', spells: 'Magias e poderes', activeDefense: 'Defesa ativa', enabled: 'Ativada', formula: 'Fórmula', cost: 'Custo', restrictions: 'Restrições', movement: 'Movimento', specialsSummary: 'Resumo das habilidades especiais', dragon: 'Dados dracônicos', ageCategory: 'Categoria etária', breath: 'Sopro', name: 'Nome', element: 'Elemento', damage: 'Dano', area: 'Área', shape: 'Formato', saveAttribute: 'Atributo para resistência', difficulty: 'Dificuldade', successEffect: 'Efeito em caso de sucesso', activeDefenseAllowed: 'Permite defesa ativa', actionRestrictions: 'Restrições de ação', summary: 'Resumo', details: 'Detalhes', uses: 'Usos', recharge: 'Recarga', category: 'Categoria', modifier: 'Modificador', notes: 'Observações', attackFormula: 'Fórmula de ataque', attackNotes: 'Observações do ataque', damageFormula: 'Fórmula de dano', damageType: 'Tipo de dano', damageTypes: 'Tipos de dano', range: 'Alcance', usageInterval: 'Intervalo de uso', source: 'Origem', value: 'Valor', usesMode: 'Disponibilidade de usos', castingSkill: 'Habilidade de conjuração', pvCost: 'Custo em pontos de vida', mode: 'Modalidade', maxPhysicalAttacksPerRound: 'Ataques físicos por rodada', maxBitesPerRound: 'Mordidas por rodada', airbornePhysicalAttackLimit: 'Limite de ataques aéreos', code: 'Classificação', other: 'Outro', frequencyCode: 'Frequência', sortOrder: 'Ordem', id: 'Identificador',
  };
  return labels[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
}

function detailEntryOrder(parentKey: string, entries: [string, unknown][]): [string, unknown][] {
  if (parentKey !== 'attributes') return entries;
  const order = ['for', 'agi', 'sau', 'int', 'sab', 'per'];
  return [...entries].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
}

function localizedProfileValue(value: unknown, fieldKey: string, parentKey: string): unknown {
  if (typeof value !== 'string') return value;
  const optionSets: Record<string, readonly (readonly [string, string])[]> = {
    kind: [['primary', 'Principal'], ['variant', 'Variante'], ['leader', 'Líder'], ['chief', 'Chefe'], ['shaman', 'Xamã'], ['form', 'Forma'], ['caste', 'Casta'], ['age', 'Categoria etária'], ['other', 'Outro']],
    organization: organizationOptions, diet: dietOptions, size: sizeOptions,
    damageType: damageTypeOptions, category: traitCategoryOptions, mode: spellModeOptions,
    shape: breathShapeOptions, saveAttribute: saveAttributeOptions, ageCategory: [['hatchling', 'Filhote'], ['young', 'Jovem'], ['adult', 'Adulto'], ['old', 'Velho'], ['ancient', 'Ancião']],
    usesMode: [['limited', 'Limitados'], ['unlimited', 'Ilimitados'], ['special', 'Especiais']],
    code: parentKey === 'climates' ? climateOptions : parentKey === 'terrains' ? terrainOptions : parentKey === 'activityPeriods' ? activityOptions : parentKey === 'frequency' ? frequencyOptions : [],
  };
  const translated = optionSets[fieldKey]?.find(([code]) => code === value)?.[1];
  if (translated) return translated;
  if (fieldKey === 'type' && value === 'shadowlords3e') return 'Shadowlords 3ª edição';
  return value;
}

function ProfileDetailValue({ value, fieldKey = '', parentKey = '', omittedRootFields = new Set<string>(), isRoot = false }: { value: unknown; fieldKey?: string; parentKey?: string; omittedRootFields?: Set<string>; isRoot?: boolean }) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return <span>{value ? 'Sim' : 'Não'}</span>;
  if (typeof value === 'string' || typeof value === 'number') return <span>{String(localizedProfileValue(value, fieldKey, parentKey))}</span>;
  if (Array.isArray(value)) {
    const items = value.filter((item) => item !== null && item !== undefined && item !== '');
    if (!items.length) return null;
    return <div className="variant-detail-array">{items.map((item, index) => <div className="variant-detail-item" key={index}><ProfileDetailValue value={item} fieldKey={fieldKey === 'damageTypes' && typeof item === 'string' ? 'damageType' : ''} parentKey={fieldKey} omittedRootFields={omittedRootFields} /></div>)}</div>;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([key, item]) => !['id', 'sortOrder'].includes(key) && !(isRoot && ['label', 'isPrimary'].includes(key)) && !(isRoot && omittedRootFields.has(key)) && item !== null && item !== undefined && item !== '');
    if (!entries.length) return null;
    return <dl className="variant-detail-fields">{detailEntryOrder(fieldKey, entries).map(([key, item]) => <div key={key}><dt>{readableKey(key)}</dt><dd><ProfileDetailValue value={item} fieldKey={key} parentKey={fieldKey} omittedRootFields={omittedRootFields} /></dd></div>)}</dl>;
  }
  return null;
}

function renderProfileDetail(profile: Profile, omittedRootFields: Set<string>) { return <ProfileDetailValue value={profile} omittedRootFields={omittedRootFields} isRoot />; }

export function ShadowlordsMonsterSheet({ record, onClose, onEdit, onArchive, onTrash, onExport, titleAccessory }: Props) {
  const document = record.document;
  const [profileId, setProfileId] = useState(document.profiles.find((p) => p.isPrimary)?.id ?? document.profiles[0].id);
  const [imageOpen, setImageOpen] = useState(false);
  const [variantOpen, setVariantOpen] = useState<Profile | null>(null);
  const profile = document.profiles.find((p) => p.id === profileId) ?? document.profiles[0];
  const stats = profile.statistics;
  const archived = document.status === 'archived';
  const generalFields: [string, string][] = [
    ['Clima', profile.climates.map((x) => localized(x.code, climateOptions)).join(', ')],
    ['Terreno', profile.terrains.map((x) => localized(x.code, terrainOptions)).join(', ')], ['Frequência', localized(profile.frequency.code, frequencyOptions)],
    ['Organização', localized(profile.organization, organizationOptions)], ['Atividade', profile.activityPeriods.map((x) => localized(x.code, activityOptions)).join(', ')],
    ['Dieta', localized(profile.diet, dietOptions)], ['Quantidade/encontro', profile.quantityEncounter], ['Tamanho', localized(profile.size, sizeOptions)], ['Moral', profile.morale === 0 ? '0' : `+${profile.morale}`], ['Tesouro', profile.treasure],
  ];
  const basicAndSharedFieldKeys = ['climates', 'terrains', 'climateTerrainNotes', 'frequency', 'organization', 'activityPeriods', 'activityNotes', 'diet', 'quantityEncounter', 'size', 'morale', 'treasure'];
  const firstProfile = document.profiles[0] as unknown as Record<string, unknown>;
  const omittedCommonFields = new Set(basicAndSharedFieldKeys.filter((key) => document.profiles.every((item) => JSON.stringify((item as unknown as Record<string, unknown>)[key]) === JSON.stringify(firstProfile[key]))));
  const variantProfiles = document.profiles.filter((item) => item.id !== profile.id);
  return <div className="monster-sheet-overlay"><article className="monster-sheet" role="dialog" aria-modal="true" aria-labelledby="shadowlords-sheet-title">
    <header className="monster-sheet-header"><button className="back-link" onClick={onClose}>← Voltar à biblioteca</button><div className="sheet-actions"><button className="secondary-button" onClick={onEdit}>Editar</button><button className="secondary-button" onClick={() => onArchive(!archived)}>{archived ? 'Desarquivar' : 'Arquivar'}</button><button className="danger-button" onClick={onTrash}>Remover</button><button className="secondary-button" onClick={onExport}>Exportar</button></div></header>
    <div className="monster-sheet-body shadowlords-sheet-body"><div className={record.imageDataUrl ? 'shadowlords-identity has-image' : 'shadowlords-identity'}><div><p className="kicker">SHADOWLORDS MINI SYSTEM 3E <span className={archived ? 'sheet-status archived' : 'sheet-status'}>{archived ? 'ARQUIVADO' : 'ATIVO'}</span></p><h1 id="shadowlords-sheet-title" className="monster-title-with-favorite">{document.name}{titleAccessory}</h1>{document.descriptors.length > 0 && <p className="monster-category">{document.descriptors.join(' · ')}</p>}<section className="shadowlords-general-lines">{generalFields.filter(([, value]) => value.trim()).map(([label, value]) => <div key={label}><strong>{label}</strong><span>{label === 'Tesouro' ? <TreasureReferences value={value} catalog={shadowlordsTreasureCatalog} parseReferences={parseAlphabeticTreasureReferences} /> : value}</span></div>)}</section></div>
        {record.imageDataUrl && <button className="monster-sheet-image" onClick={() => setImageOpen(true)} aria-label="Ampliar imagem"><img src={record.imageDataUrl} alt={`Imagem de ${document.name}`} /><span>Ampliar imagem</span></button>}
      </div>
      {document.profiles.length > 1 && <div className="profile-switcher" role="tablist" aria-label="Selecionar perfil">{document.profiles.map((p) => <button role="tab" aria-selected={p.id === profile.id} className={p.id === profile.id ? 'profile-tab selected' : 'profile-tab'} key={p.id} onClick={() => setProfileId(p.id)}>{p.label}{p.isPrimary ? ' ★' : ''}</button>)}</div>}
      {document.dragonModuleEnabled && <section className="sheet-section"><h2>Comparativo das idades dracônicas</h2><div className="sheet-table-scroll"><table><thead><tr><th>Campo</th>{[...document.profiles].filter((p) => p.statistics.dragon).sort((a,b) => dragonAgeOrder.indexOf(a.statistics.dragon!.ageCategory) - dragonAgeOrder.indexOf(b.statistics.dragon!.ageCategory)).map((p) => <th key={p.id}>{p.label}</th>)}</tr></thead><tbody>{([['Sopro',(p: Profile) => p.statistics.dragon?.breath.name],['Elemento',(p: Profile) => p.statistics.dragon?.breath.element],['Dano',(p: Profile) => p.statistics.dragon?.breath.damage],['Área',(p: Profile) => p.statistics.dragon?.breath.area],['Dificuldade',(p: Profile) => String(p.statistics.dragon?.breath.difficulty ?? '')],['Ataques físicos',(p: Profile) => String(p.statistics.dragon?.maxPhysicalAttacksPerRound ?? '')],['Mordidas',(p: Profile) => String(p.statistics.dragon?.maxBitesPerRound ?? '')]] as [string,(profile: Profile) => string | undefined][]).map(([label,read]) => <tr key={label}><th scope="row">{label}</th>{[...document.profiles].filter((p) => p.statistics.dragon).sort((a,b) => dragonAgeOrder.indexOf(a.statistics.dragon!.ageCategory) - dragonAgeOrder.indexOf(b.statistics.dragon!.ageCategory)).map((p) => <td key={p.id}>{read(p) || '—'}</td>)}</tr>)}</tbody></table></div></section>}
      <section className="sheet-section shadowlords-stat-block"><h2>ESTATÍSTICAS · {profile.label}</h2><div className="shadowlords-attribute-strip">{attributeOrder.map((key) => { const value = stats.attributes[key]; return <div key={key}><span>{attributeNames[key]}</span><strong>{value >= 0 ? `+${value}` : value}</strong></div>; })}</div><dl className="shadowlords-stat-lines">
        <div><dt>PV</dt><dd>{stats.hitPoints}</dd></div><div><dt>Defesa</dt><dd>{stats.defense.final} <small>(Natural {stats.defense.natural}; Armadura {stats.defense.armorBonus}; Escudo {stats.defense.shieldBonus}; Magia {stats.defense.magicBonus}{stats.defense.otherBonus ? `; Outros ${stats.defense.otherBonus}` : ''})</small></dd></div>
        <div><dt>RD</dt><dd>{stats.damageReductions.length ? stats.damageReductions.map((rd) => `${rd.source}: ${rd.value} (${rd.damageTypes.map((code) => localized(code, damageTypeOptions)).join(', ')})`).join(' · ') : 'Nenhuma'}</dd></div>
        <div><dt>Ataques</dt><dd>{stats.attacks.map((attack) => `${attack.name} (${attack.attackFormula}; ${attack.damageFormula}; ${localized(attack.damageType, damageTypeOptions)})`).join(' · ') || 'Nenhum'}</dd></div>
        {stats.activeDefense.enabled && <div><dt>Defesa ativa</dt><dd>{stats.activeDefense.formula} · {stats.activeDefense.cost}{stats.activeDefense.restrictions && ` · ${stats.activeDefense.restrictions}`}</dd></div>}
        <div><dt>Habilidades</dt><dd>{stats.skills.map((skill) => `${skill.name} ${skill.modifier >= 0 ? '+' : ''}${skill.modifier}`).join(' · ') || 'Nenhuma'}</dd></div>
        <div><dt>Movimento</dt><dd>{stats.movement || '—'}</dd></div><div><dt>Especiais</dt><dd>{stats.specialsSummary || profile.specialDefensesSummary || 'Nenhum'}</dd></div>
        {profile.profileNotes && <div><dt>Notas</dt><dd><LimitedMarkdown source={profile.profileNotes} /></dd></div>}
      </dl></section>
      {variantProfiles.length > 0 && <section className="sheet-section"><h2>Liderança e variações</h2><div className="sheet-table-scroll"><table><thead><tr><th>Perfil</th><th>PV</th><th>Defesa</th><th>Atributos</th><th>Ataques</th></tr></thead><tbody>{[profile, ...variantProfiles].map((item) => <tr key={item.id}><th scope="row"><button type="button" className="variant-detail-link" onClick={() => setVariantOpen(item)}>{item.label}{item.isPrimary ? ' · Principal' : ''}</button></th><td>{item.statistics.hitPoints}</td><td>{item.statistics.defense.final}</td><td>{attributeOrder.map((key) => `${attributeNames[key]} ${item.statistics.attributes[key] >= 0 ? '+' : ''}${item.statistics.attributes[key]}`).join(', ')}</td><td>{item.statistics.attacks.map((attack) => attack.name).join(', ') || '—'}</td></tr>)}</tbody></table></div></section>}
      {stats.damageReductions.length > 0 && <section className="sheet-section"><h2>Reduções de dano</h2><div className="sheet-table-scroll"><table><thead><tr><th>Fonte</th><th>Valor</th><th>Tipos</th><th>Usos</th></tr></thead><tbody>{stats.damageReductions.map((rd) => <tr key={rd.id}><td>{rd.source}</td><td>{rd.value}</td><td>{rd.damageTypes.map((code) => localized(code, damageTypeOptions)).join(', ')}</td><td>{rd.usesMode === 'limited' ? rd.uses : rd.usesMode === 'unlimited' ? 'Ilimitados' : 'Especiais'}</td></tr>)}</tbody></table></div></section>}
      {stats.attacks.length > 0 && <section className="sheet-section"><h2>Ataques</h2><div className="sheet-table-scroll"><table><thead><tr><th>Ataque</th><th>Fórmula</th><th>Dano</th><th>Tipo</th><th>Área de alcance em metros</th><th>Intervalo de uso</th></tr></thead><tbody>{stats.attacks.map((attack) => <tr key={attack.id}><td>{attack.name}</td><td>{attack.attackFormula}</td><td>{attack.damageFormula}</td><td>{localized(attack.damageType, damageTypeOptions)}</td><td>{attack.range}</td><td>{attack.usageInterval}</td></tr>)}</tbody></table></div></section>}
      {stats.activeDefense.enabled && <section className="sheet-section"><h2>Defesa ativa</h2><dl className="monster-stat-grid">{[['Fórmula',stats.activeDefense.formula],['Custo',stats.activeDefense.cost],['Restrições',stats.activeDefense.restrictions]].filter(([,value]) => value).map(([label,value]) => <div className="monster-stat" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>}
      {stats.skills.length > 0 && <section className="sheet-section"><h2>Habilidades</h2><ul>{stats.skills.map((skill) => <li key={skill.id}>{skill.name} ({skill.modifier >= 0 ? '+' : ''}{skill.modifier}){skill.notes && ` · ${skill.notes}`}</li>)}</ul></section>}
      {stats.traits.length > 0 && <section className="sheet-section"><h2>Traços</h2>{stats.traits.map((trait) => <article className="sheet-narrative" key={trait.id}><h3>{trait.name} · {localized(trait.category, traitCategoryOptions)}</h3><p>{trait.summary}</p>{trait.details && <LimitedMarkdown source={trait.details} />}{(trait.uses || trait.recharge) && <small>{trait.uses && `Usos: ${trait.uses}`} {trait.recharge && `· Recarga: ${trait.recharge}`}</small>}</article>)}</section>}
      {stats.spells.length > 0 && <section className="sheet-section"><h2>Magias e poderes</h2><div className="sheet-table-scroll"><table><thead><tr><th>Nome</th><th>Tipo</th><th>Perícia</th><th>Custo PV</th><th>Usos</th><th>Recarga</th></tr></thead><tbody>{stats.spells.map((spell) => <tr key={spell.id}><td>{spell.name}</td><td>{localized(spell.mode, spellModeOptions)}</td><td>{spell.castingSkill}</td><td>{spell.pvCost}</td><td>{spell.uses}</td><td>{spell.recharge}</td></tr>)}</tbody></table></div></section>}
      {stats.specialsSummary && <section className="sheet-section"><h2>Habilidades especiais</h2><LimitedMarkdown source={stats.specialsSummary} />{profile.specialDefensesSummary && <p>{profile.specialDefensesSummary}</p>}{profile.magicProtectionSummary && <p>{profile.magicProtectionSummary}</p>}</section>}
      {stats.dragon && <section className="sheet-section"><h2>Sopro</h2><dl className="monster-stat-grid">{[['Forma',localized(stats.dragon.breath.shape, breathShapeOptions)],['Elemento',stats.dragon.breath.element],['Dano',stats.dragon.breath.damage],['Área',stats.dragon.breath.area],['Resistência',localized(stats.dragon.breath.saveAttribute, saveAttributeOptions)],['Dificuldade',String(stats.dragon.breath.difficulty)],['Frequência',stats.dragon.breath.frequency],['Efeito de sucesso',stats.dragon.breath.successEffect]].map(([label,value]) => <div className="monster-stat" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p>Idade: {stats.dragon.ageCategory}; ataques físicos: {stats.dragon.maxPhysicalAttacksPerRound}; mordidas: {stats.dragon.maxBitesPerRound}; ataques aéreos: {stats.dragon.airbornePhysicalAttackLimit}</p></section>}
      <div className="shadowlords-narratives">{(['description','combat','habitatSociety','ecology','tactics','variations','additionalNotes'] as const).map((key) => document.narratives[key]?.trim() && <section className="sheet-narrative" key={key}><h2>{({ description: 'Descrição', combat: 'Combate', habitatSociety: 'Habitat e sociedade', ecology: 'Ecologia', tactics: 'Táticas', variations: 'Variações', additionalNotes: 'Notas adicionais' })[key]}</h2><LimitedMarkdown source={document.narratives[key] ?? ''} /></section>)}</div>
      {document.sources.length > 0 && <section className="sheet-section"><h2>Referências</h2><ol className="sheet-sources">{[...document.sources].sort((a,b) => a.sortOrder-b.sortOrder).map((source) => <li key={source.id}><strong>{source.title}</strong>{source.entry && ` · ${source.entry}`}{source.page && ` · p. ${source.page}`}{source.notes && <p>{source.notes}</p>}</li>)}</ol></section>}
      <footer className="sheet-metadata">Criado em {new Date(document.createdAt).toLocaleDateString('pt-BR')} · Atualizado em {new Date(document.updatedAt).toLocaleDateString('pt-BR')}</footer>
    </div>
    {variantOpen && <div className="variant-detail-backdrop" onClick={() => setVariantOpen(null)}><section className="variant-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="variant-detail-title" onClick={(event) => event.stopPropagation()}><header><h2 id="variant-detail-title">{variantOpen.label}{variantOpen.isPrimary ? ' · Principal' : ''}</h2><button className="secondary-button" onClick={() => setVariantOpen(null)}>Fechar</button></header><div className="variant-detail-content">{renderProfileDetail(variantOpen, omittedCommonFields)}</div></section></div>}
    {imageOpen && record.imageDataUrl && <div className="image-viewer-backdrop" onClick={() => setImageOpen(false)}><section className="image-viewer" role="dialog" aria-modal="true" aria-label={`Imagem de ${document.name}`}><button className="dialog-close" aria-label="Fechar imagem" onClick={() => setImageOpen(false)}>×</button><img src={record.imageDataUrl} alt={`Imagem ampliada de ${document.name}`} /></section></div>}
  </article></div>;
}
