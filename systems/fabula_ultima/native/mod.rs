use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    systems::{MonsterProjection, MonsterSystemModule, SystemDescriptor},
};

pub struct FabulaUltimaModule;
pub static MODULE: FabulaUltimaModule = FabulaUltimaModule;

impl MonsterSystemModule for FabulaUltimaModule {
    fn descriptor(&self) -> &'static SystemDescriptor {
        crate::system_registry::descriptor("fabula_ultima").expect("registered fabula_ultima module must have a descriptor")
    }

    fn schema_json(&self, version: u32) -> Option<&'static str> {
        crate::system_registry::schema("fabula_ultima", version)
    }

    fn validate_semantics(&self, _document: &Value) -> AppResult<()> { Ok(()) }

    fn migrate_document(&self, mut document: Value, from_version: u32) -> AppResult<Value> {
        if from_version == 2 { return Ok(document); }
        if from_version != 1 { return Err(AppError::new("SYSTEM_SCHEMA_UNSUPPORTED", "Schema version unsupported.")); }
        let object = document.as_object_mut().ok_or_else(|| AppError::new("MONSTER_SCHEMA_INVALID", "Invalid monster document."))?;
        let legacy_traits = object.remove("traits").unwrap_or_else(|| Value::Array(vec![]));
        object.insert("schemaVersion".into(), Value::from(2));
        object.insert("traits".into(), Value::Array(vec![]));
        object.insert("legacyTraits".into(), legacy_traits);
        object.insert("powers".into(), Value::Array(vec![]));
        for attack in object.get_mut("attacks").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(item) = attack.as_object_mut() {
                for key in ["testAttributes", "modifier", "target", "effect"] { item.entry(key).or_insert(Value::Null); }
                item.entry("damageFormula").or_insert(Value::Null);
                item.entry("damageExtra").or_insert(Value::Bool(false));
            }
        }
        for spell in object.get_mut("spells").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(item) = spell.as_object_mut() { for key in ["testAttribute", "target", "duration", "damageType", "effect"] { item.insert(key.into(), Value::Null); } }
        }
        Ok(document)
    }
    fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        let name = document.get("name").and_then(Value::as_str).unwrap_or_default();
        let level = document.get("level").and_then(Value::as_u64).unwrap_or_default();
        let species = document.get("species").and_then(Value::as_str).unwrap_or_default();
        let rank = document.pointer("/rank/kind").and_then(Value::as_str).unwrap_or_default();
        let mut search_text = vec![name.to_owned()];
        let traits = document.get("traits").and_then(Value::as_array).cloned().unwrap_or_default();
        let legacy_traits = document.get("legacyTraits").and_then(Value::as_array).cloned().unwrap_or_default();
        for entry in traits.into_iter().chain(legacy_traits) {
            if let Some(value) = entry.get("name").and_then(Value::as_str) { search_text.push(value.to_owned()); }
            if let Some(value) = entry.get("text").and_then(Value::as_str) { search_text.push(value.to_owned()); }
        }
        if let Some(powers) = document.get("powers").and_then(Value::as_array) {
            for power in powers {
                if let Some(value) = power.get("name").and_then(Value::as_str) { search_text.push(value.to_owned()); }
                if let Some(value) = power.get("text").and_then(Value::as_str) { search_text.push(value.to_owned()); }
            }
        }
        let mut facets = vec![
            crate::systems::MonsterFacet { key: "species".into(), value: species.into() },
            crate::systems::MonsterFacet { key: "rank".into(), value: rank.into() },
        ];
        if let Some(affinities) = document.get("affinities").and_then(Value::as_object) {
            let mut values = std::collections::BTreeSet::new();
            for value in affinities.values().filter_map(Value::as_str).filter(|value| *value != "neutral") { values.insert(value); }
            facets.extend(values.into_iter().map(|value| crate::systems::MonsterFacet { key: "affinity".into(), value: value.into() }));
        }
        Ok(MonsterProjection { secondary_label: Some(format!("Nível {level} · {species} · {rank}")), search_text, facets })
    }
}

#[cfg(test)]
mod tests {
    use super::MODULE;
    use crate::systems::MonsterSystemModule;
    use serde_json::json;

    #[test]
    fn v1_migration_preserves_imported_extra_damage_formula() {
        let source = json!({
            "traits": [],
            "attacks": [
                { "damageFormula": "RA + 13", "damageExtra": true },
                {}
            ]
        });

        let migrated = MODULE.migrate_document(source, 1).unwrap();

        assert_eq!(migrated["attacks"][0]["damageFormula"], "RA + 13");
        assert_eq!(migrated["attacks"][0]["damageExtra"], true);
        assert!(migrated["attacks"][1]["damageFormula"].is_null());
        assert_eq!(migrated["attacks"][1]["damageExtra"], false);
    }
}
