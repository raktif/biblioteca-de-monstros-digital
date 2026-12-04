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
        crate::system_registry::SYSTEM_DESCRIPTORS
            .iter()
            .filter_map(|descriptor| self.get(descriptor.code))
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
