use std::collections::HashMap;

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
}

pub struct ManifestSystemModule {
    pub code: &'static str,
}

impl MonsterSystemModule for ManifestSystemModule {
    fn descriptor(&self) -> &'static SystemDescriptor {
        crate::system_registry::descriptor(self.code)
            .expect("registered native module must have a generated descriptor")
    }

    fn schema_json(&self, version: u32) -> Option<&'static str> {
        crate::system_registry::schema(self.code, version)
    }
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
}
