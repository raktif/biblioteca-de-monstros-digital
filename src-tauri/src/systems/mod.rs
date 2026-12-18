use std::collections::HashMap;

use jsonschema::Validator;
use serde_json::Value;
use std::sync::{Mutex, OnceLock};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy)]
pub struct SystemDescriptor {
    pub manifest_version: u32,
    pub code: &'static str,
    pub display_name: &'static str,
    pub module_version: &'static str,
    pub manifest_hash: &'static str,
    pub schema_key: &'static str,
    pub current_schema_version: u32,
    pub supported_schema_versions: &'static [u32],
    pub read_format_versions: &'static [u32],
    pub write_format_version: u32,
}

pub trait MonsterSystemModule: Send + Sync {
    fn descriptor(&self) -> &'static SystemDescriptor;

    fn schema_json(&self, version: u32) -> Option<&'static str>;

    fn validate_semantics(&self, document: &Value) -> AppResult<()>;

    fn migrate_document(&self, document: Value, from_version: u32) -> AppResult<Value>;

    fn project(&self, document: &Value) -> AppResult<MonsterProjection>;
}

pub fn contains_raw_html(markdown: &str) -> bool {
    let bytes = markdown.as_bytes();
    bytes.iter().enumerate().any(|(index, byte)| {
        if *byte != b'<' || index + 1 >= bytes.len() {
            return false;
        }
        let next = bytes[index + 1];
        if !(next.is_ascii_alphabetic() || matches!(next, b'/' | b'!' | b'?')) {
            return false;
        }
        bytes[index + 2..bytes.len().min(index + 258)]
            .iter()
            .take_while(|character| **character != b'\n' && **character != b'\r')
            .any(|character| *character == b'>')
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MonsterFacet {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MonsterProjection {
    pub secondary_label: Option<String>,
    pub search_text: Vec<String>,
    pub facets: Vec<MonsterFacet>,
}

static VALIDATOR_CACHE: OnceLock<Mutex<HashMap<(String, u32), Validator>>> = OnceLock::new();

fn validator_cache() -> &'static Mutex<HashMap<(String, u32), Validator>> {
    VALIDATOR_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub struct SystemRegistry {
    modules: HashMap<&'static str, &'static dyn MonsterSystemModule>,
}

impl SystemRegistry {
    pub fn new(modules: &'static [&'static dyn MonsterSystemModule]) -> Self {
        let mut by_code = HashMap::with_capacity(modules.len());
        for module in modules {
            let code = module.descriptor().code;
            assert!(
                by_code.insert(code, *module).is_none(),
                "duplicated system code in registry: {code}"
            );
        }
        Self { modules: by_code }
    }

    pub fn get(&self, code: &str) -> Option<&'static dyn MonsterSystemModule> {
        self.modules.get(code).copied()
    }

    pub fn require(&self, code: &str) -> AppResult<&'static dyn MonsterSystemModule> {
        self.get(code).ok_or_else(|| {
            AppError::new(
                "SYSTEM_NOT_INSTALLED",
                "O módulo do sistema não está disponível nesta versão.",
            )
        })
    }

    pub fn iter(&self) -> impl Iterator<Item = &'static dyn MonsterSystemModule> + '_ {
        self.modules.values().copied()
    }

    pub fn validate_document(&self, document: &Value) -> AppResult<()> {
        let system_code = document
            .get("systemCode")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SYSTEM_INVALID",
                    "O sistema da ficha não é reconhecido.",
                )
            })?;
        let module = self.require(system_code)?;
        let descriptor = module.descriptor();
        let schema_key = document
            .get("schemaKey")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SCHEMA_INVALID",
                    "A chave do schema da ficha é inválida.",
                )
            })?;
        if schema_key != descriptor.schema_key {
            return Err(AppError::new(
                "MONSTER_SCHEMA_INVALID",
                "A chave do schema da ficha não corresponde ao sistema.",
            ));
        }
        let schema_version = document
            .get("schemaVersion")
            .and_then(Value::as_u64)
            .and_then(|version| u32::try_from(version).ok())
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SCHEMA_INVALID",
                    "A versão do schema da ficha é inválida.",
                )
            })?;
        let schema = module.schema_json(schema_version).ok_or_else(|| {
            AppError::new(
                "SYSTEM_SCHEMA_UNSUPPORTED",
                "Esta versão do schema da ficha não é suportada.",
            )
        })?;
        validate_structure(system_code, schema_version, schema, document)?;
        module.validate_semantics(document)
    }

    pub fn migrate_document(
        &self,
        system_code: &str,
        document: Value,
        from_version: u32,
    ) -> AppResult<Value> {
        self.require(system_code)?
            .migrate_document(document, from_version)
    }

    /// Validate a document at its declared version, migrate it to the descriptor's current
    /// version, then validate the result before returning it. No persisted state is changed
    /// unless the whole migration succeeds.
    pub fn migrate_to_current(&self, mut document: Value) -> AppResult<Value> {
        let system_code = document
            .get("systemCode")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SYSTEM_INVALID",
                    "O sistema da ficha não é reconhecido.",
                )
            })?
            .to_owned();
        let module = self.require(&system_code)?;
        let descriptor = module.descriptor();
        if document.get("schemaKey").and_then(Value::as_str) != Some(descriptor.schema_key) {
            return Err(AppError::new(
                "MONSTER_SCHEMA_INVALID",
                "A chave do schema da ficha não corresponde ao sistema.",
            ));
        }
        let from_version = document
            .get("schemaVersion")
            .and_then(Value::as_u64)
            .and_then(|version| u32::try_from(version).ok())
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SCHEMA_INVALID",
                    "A versão do schema da ficha é inválida.",
                )
            })?;
        if !descriptor.supported_schema_versions.contains(&from_version) {
            return Err(AppError::new(
                "SYSTEM_SCHEMA_UNSUPPORTED",
                "Esta versão do schema da ficha não é suportada.",
            ));
        }
        self.validate_document(&document)?;
        if from_version == descriptor.current_schema_version {
            return Ok(document);
        }

        document = module.migrate_document(document, from_version)?;
        if document.get("systemCode").and_then(Value::as_str) != Some(system_code.as_str())
            || document.get("schemaKey").and_then(Value::as_str) != Some(descriptor.schema_key)
        {
            return Err(AppError::new(
                "MONSTER_SCHEMA_INVALID",
                "A migração não pode alterar o sistema ou a chave do schema.",
            ));
        }
        // The version changes only after the module has transformed the document.
        document["schemaVersion"] = serde_json::json!(descriptor.current_schema_version);
        self.validate_document(&document)?;
        Ok(document)
    }

    pub fn project(&self, document: &Value) -> AppResult<MonsterProjection> {
        let system_code = document
            .get("systemCode")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                AppError::new(
                    "MONSTER_SYSTEM_INVALID",
                    "O sistema da ficha não é reconhecido.",
                )
            })?;
        self.require(system_code)?.project(document)
    }
}

fn validate_structure(
    system_code: &str,
    schema_version: u32,
    schema_json: &'static str,
    document: &Value,
) -> AppResult<()> {
    let mut cache = validator_cache().lock().map_err(|_| {
        AppError::internal(
            "SYSTEM_VALIDATOR_CACHE_UNAVAILABLE",
            "Não foi possível acessar os validadores de schema.",
        )
    })?;
    let cache_key = (system_code.to_owned(), schema_version);
    if !cache.contains_key(&cache_key) {
        let schema: Value = serde_json::from_str(schema_json).map_err(|_| {
            AppError::internal(
                "SYSTEM_SCHEMA_INVALID",
                "O schema do sistema não pôde ser carregado.",
            )
        })?;
        let validator = jsonschema::validator_for(&schema).map_err(|_| {
            AppError::internal(
                "SYSTEM_SCHEMA_INVALID",
                "O schema do sistema não pôde ser preparado para validação.",
            )
        })?;
        cache.insert(cache_key.clone(), validator);
    }
    let validator = cache.get(&cache_key).expect("validator inserted above");
    let issues = validator
        .iter_errors(document)
        .take(12)
        .map(|error| format!("{}: {error}", error.instance_path()))
        .collect::<Vec<_>>();
    if issues.is_empty() {
        Ok(())
    } else {
        Err(AppError::new("MONSTER_SCHEMA_INVALID", issues.join("\n")))
    }
}

#[cfg(test)]
mod migration_tests {
    use super::{MonsterProjection, MonsterSystemModule, SystemDescriptor, SystemRegistry};
    use crate::error::{AppError, AppResult};
    use serde_json::Value;

    static VERSIONS: &[u32] = &[1, 2];
    static DESCRIPTOR: SystemDescriptor = SystemDescriptor {
        manifest_version: 1,
        code: "migration_fixture",
        display_name: "Migration fixture",
        module_version: "1.0.0",
        manifest_hash: "migration-test",
        schema_key: "migration_fixture.monster",
        current_schema_version: 2,
        supported_schema_versions: VERSIONS,
        read_format_versions: &[2],
        write_format_version: 2,
    };

    const V1: &str = r#"{
      "type":"object",
      "required":["systemCode","schemaKey","schemaVersion","value"],
      "properties":{
        "systemCode":{"const":"migration_fixture"},
        "schemaKey":{"const":"migration_fixture.monster"},
        "schemaVersion":{"const":1},
        "value":{"type":"integer","minimum":0,"maximum":20}
      },
      "additionalProperties":false
    }"#;
    const V2: &str = r#"{
      "type":"object",
      "required":["systemCode","schemaKey","schemaVersion","rating"],
      "properties":{
        "systemCode":{"const":"migration_fixture"},
        "schemaKey":{"const":"migration_fixture.monster"},
        "schemaVersion":{"const":2},
        "rating":{"type":"integer","minimum":1,"maximum":10}
      },
      "additionalProperties":false
    }"#;

    struct MigrationFixture;
    static MODULE: MigrationFixture = MigrationFixture;
    static MODULES: [&'static dyn MonsterSystemModule; 1] = [&MODULE];

    impl MonsterSystemModule for MigrationFixture {
        fn descriptor(&self) -> &'static SystemDescriptor {
            &DESCRIPTOR
        }
        fn schema_json(&self, version: u32) -> Option<&'static str> {
            match version {
                1 => Some(V1),
                2 => Some(V2),
                _ => None,
            }
        }
        fn validate_semantics(&self, _document: &Value) -> AppResult<()> {
            Ok(())
        }
        fn migrate_document(&self, mut document: Value, from_version: u32) -> AppResult<Value> {
            if from_version != 1 {
                return Err(AppError::new(
                    "SYSTEM_SCHEMA_UNSUPPORTED",
                    "unsupported source version",
                ));
            }
            let value = document
                .get("value")
                .and_then(Value::as_i64)
                .unwrap_or_default();
            if value == 0 {
                return Err(AppError::new(
                    "SCHEMA_MIGRATION_FAILED",
                    "fixture migration rejected zero",
                ));
            }
            let object = document
                .as_object_mut()
                .ok_or_else(|| AppError::new("MONSTER_SCHEMA_INVALID", "expected object"))?;
            object.remove("value");
            object.insert("rating".into(), Value::from(value));
            Ok(document)
        }
        fn project(&self, _document: &Value) -> AppResult<MonsterProjection> {
            Ok(MonsterProjection {
                secondary_label: None,
                search_text: Vec::new(),
                facets: Vec::new(),
            })
        }
    }

    fn registry() -> SystemRegistry {
        SystemRegistry::new(&MODULES)
    }

    fn v1(value: i64) -> Value {
        serde_json::json!({
            "systemCode":"migration_fixture",
            "schemaKey":"migration_fixture.monster",
            "schemaVersion":1,
            "value":value
        })
    }

    #[test]
    fn migration_transforms_then_versions_and_validates_without_losing_original_on_failure() {
        let input = v1(7);
        let migrated = registry().migrate_to_current(input.clone()).unwrap();
        assert_eq!(migrated["schemaVersion"], 2);
        assert_eq!(migrated["rating"], 7);
        assert!(migrated.get("value").is_none());
        assert_eq!(input, v1(7));

        let rejected_by_migrator = v1(0);
        assert_eq!(
            registry()
                .migrate_to_current(rejected_by_migrator.clone())
                .unwrap_err()
                .code,
            "SCHEMA_MIGRATION_FAILED"
        );
        assert_eq!(rejected_by_migrator, v1(0));

        let rejected_after_transform = v1(11);
        assert_eq!(
            registry()
                .migrate_to_current(rejected_after_transform.clone())
                .unwrap_err()
                .code,
            "MONSTER_SCHEMA_INVALID"
        );
        assert_eq!(rejected_after_transform, v1(11));
    }

    #[test]
    fn migration_preserves_current_version_and_rejects_unsupported_versions() {
        let current = serde_json::json!({
            "systemCode":"migration_fixture",
            "schemaKey":"migration_fixture.monster",
            "schemaVersion":2,
            "rating":4
        });
        assert_eq!(
            registry().migrate_to_current(current.clone()).unwrap(),
            current
        );

        let unsupported = serde_json::json!({
            "systemCode":"migration_fixture",
            "schemaKey":"migration_fixture.monster",
            "schemaVersion":3,
            "rating":4
        });
        assert_eq!(
            registry().migrate_to_current(unsupported).unwrap_err().code,
            "SYSTEM_SCHEMA_UNSUPPORTED"
        );
    }
}
