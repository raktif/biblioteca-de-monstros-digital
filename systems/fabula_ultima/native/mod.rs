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
        Ok(MonsterProjection { secondary_label: Some(format!("Nível {level} · {species}")), search_text: vec![name.to_owned(), species.to_owned()], facets: Vec::new() })
    }
}
