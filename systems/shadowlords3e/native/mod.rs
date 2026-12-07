mod validation;

use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    systems::{MonsterProjection, MonsterSystemModule, SystemDescriptor},
};

pub struct Shadowlords3eModule;

pub static MODULE: Shadowlords3eModule = Shadowlords3eModule;

impl MonsterSystemModule for Shadowlords3eModule {
    fn descriptor(&self) -> &'static SystemDescriptor {
        crate::system_registry::descriptor("shadowlords3e")
            .expect("registered shadowlords3e module must have a descriptor")
    }

    fn schema_json(&self, version: u32) -> Option<&'static str> {
        crate::system_registry::schema("shadowlords3e", version)
    }

    fn validate_semantics(&self, document: &Value) -> AppResult<()> {
        validation::validate_semantics(document)
    }

    fn migrate_document(&self, document: Value, from_version: u32) -> AppResult<Value> {
        if from_version == self.descriptor().current_schema_version {
            Ok(document)
        } else {
            Err(AppError::new(
                "SYSTEM_SCHEMA_UNSUPPORTED",
                "Esta versão do schema Shadowlords não é suportada.",
            ))
        }
    }

    fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        validation::project(document)
    }
}
