mod validation;

use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    systems::{MonsterProjection, MonsterSystemModule, SystemDescriptor},
};

pub struct Add2eModule;

pub static MODULE: Add2eModule = Add2eModule;

impl MonsterSystemModule for Add2eModule {
    fn descriptor(&self) -> &'static SystemDescriptor {
        crate::system_registry::descriptor("add2e")
            .expect("registered add2e module must have a descriptor")
    }

    fn schema_json(&self, version: u32) -> Option<&'static str> {
        crate::system_registry::schema("add2e", version)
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
                "Esta versão do schema AD&D não é suportada.",
            ))
        }
    }

    fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        validation::project(document)
    }
}
