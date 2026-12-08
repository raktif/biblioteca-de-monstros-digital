use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    systems::{
        MonsterFacet, MonsterProjection, MonsterSystemModule, SystemDescriptor, SystemRegistry,
    },
};

pub struct FixtureSystem;

pub static DESCRIPTOR: SystemDescriptor = SystemDescriptor {
    manifest_version: 1,
    code: "fixture_system",
    display_name: "Fixture System",
    module_version: "1.0.0",
    manifest_hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    schema_key: "fixture_system.monster",
    current_schema_version: 2,
    supported_schema_versions: &[1, 2],
    read_format_versions: &[2],
    write_format_version: 2,
};

pub static MODULE: FixtureSystem = FixtureSystem;
pub static MODULES: [&'static dyn MonsterSystemModule; 1] = [&MODULE];

pub fn registry() -> &'static SystemRegistry {
    static REGISTRY: std::sync::OnceLock<SystemRegistry> = std::sync::OnceLock::new();
    REGISTRY.get_or_init(|| SystemRegistry::new(&MODULES))
}

impl MonsterSystemModule for FixtureSystem {
    fn descriptor(&self) -> &'static SystemDescriptor {
        &DESCRIPTOR
    }

    fn schema_json(&self, version: u32) -> Option<&'static str> {
        match version {
            1 => Some(include_str!("../contracts/domain/monster-v1.schema.json")),
            2 => Some(include_str!("../contracts/domain/monster-v2.schema.json")),
            _ => None,
        }
    }

    fn validate_semantics(&self, document: &Value) -> AppResult<()> {
        if document.get("profiles").is_some() {
            return Err(AppError::new(
                "FIXTURE_SCHEMA_INVALID",
                "Fixture documents must not contain profiles.",
            ));
        }
        Ok(())
    }

    fn migrate_document(&self, mut document: Value, from_version: u32) -> AppResult<Value> {
        if from_version == 1 {
            document["migrationMarker"] = Value::String("migrated-v1-to-v2".to_owned());
            Ok(document)
        } else {
            Err(AppError::new(
                "SYSTEM_SCHEMA_UNSUPPORTED",
                "Fixture schema version is unsupported.",
            ))
        }
    }

    fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        let name = document
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let rating = document
            .get("rating")
            .and_then(Value::as_u64)
            .unwrap_or_default();
        let notes = document
            .get("notes")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let tags = document
            .get("tags")
            .and_then(Value::as_array)
            .ok_or_else(|| AppError::new("FIXTURE_SCHEMA_INVALID", "Fixture tags are required."))?;
        let mut search_text = vec![name.to_owned(), notes.to_owned()];
        let mut facets = Vec::with_capacity(tags.len());
        for tag in tags {
            let value = tag.as_str().ok_or_else(|| {
                AppError::new("FIXTURE_SCHEMA_INVALID", "Fixture tag must be text.")
            })?;
            search_text.push(value.to_owned());
            facets.push(MonsterFacet {
                key: "tag".to_owned(),
                value: value.to_owned(),
            });
        }
        Ok(MonsterProjection {
            secondary_label: Some(format!("Rating {rating}")),
            search_text,
            facets,
        })
    }
}
