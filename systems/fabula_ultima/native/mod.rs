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

    fn migrate_document(&self, document: Value, from_version: u32) -> AppResult<Value> {
        if from_version == self.descriptor().current_schema_version { Ok(document) }
        else { Err(AppError::new("SYSTEM_SCHEMA_UNSUPPORTED", "Esta versão do schema Fábula Última não é suportada.")) }
    }

    fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        let name = document.get("name").and_then(Value::as_str).unwrap_or_default();
        let level = document.get("level").and_then(Value::as_u64).unwrap_or_default();
        let species = document.get("species").and_then(Value::as_str).unwrap_or_default();
        let rank = document.pointer("/rank/kind").and_then(Value::as_str).unwrap_or_default();
        let mut search_text = vec![name.to_owned()];
        let traits = document.get("traits").and_then(Value::as_array).cloned().unwrap_or_default();
        for entry in traits {
            if let Some(value) = entry.get("name").and_then(Value::as_str) { search_text.push(value.to_owned()); }
            if let Some(value) = entry.get("text").and_then(Value::as_str) { search_text.push(value.to_owned()); }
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
