import type { ShadowlordsMonster } from '../generated/monster-v1';
import type { ImportContext } from '../../../../src/core/systems/system-module';
import type { PortableMonsterEnvelope } from '../../../../src/portable/types';

type JsonObject = Record<string, any>;
function restore(value: any): any { if (Array.isArray(value)) return value.map(restore); if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item)])); return value === 'desert' ? 'deserts' : value; }
export function mapPortableShadowlords(envelope: PortableMonsterEnvelope, context: ImportContext): ShadowlordsMonster {
  const monster = restore(envelope.monster) as JsonObject;
  const result: JsonObject = { ...monster, id: context.monsterId, libraryId: context.libraryId, systemCode: envelope.systemCode, schemaKey: envelope.schemaKey, schemaVersion: envelope.schemaVersion, createdAt: context.now, updatedAt: context.now, rowVersion: 1, image: null };
  result.profiles = (monster.profiles ?? []).map((profile: JsonObject, index: number) => ({ ...profile, id: context.nextId(), sortOrder: index }));
  result.sources = (monster.sources ?? []).map((source: JsonObject, index: number) => ({ ...source, id: context.nextId(), sortOrder: index }));
  for (const profile of result.profiles as JsonObject[]) for (const key of ['damageReductions', 'attacks', 'skills', 'traits', 'spells']) {
    const statistics = profile.statistics as JsonObject;
    statistics[key] = (statistics[key] ?? []).map((item: JsonObject, index: number) => ({ ...item, id: context.nextId(), sortOrder: index }));
  }
  return result as ShadowlordsMonster;
}
