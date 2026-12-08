include!(concat!(env!("OUT_DIR"), "/system_registry.rs"));

#[cfg(test)]
mod tests {
    use super::{SYSTEM_DESCRIPTORS, SYSTEM_MODULES, registry, schema};
    use crate::error::{AppError, AppResult};
    use crate::systems::{
        MonsterFacet, MonsterProjection, MonsterSystemModule, SystemDescriptor, SystemRegistry,
    };
    use serde_json::Value;
    use std::collections::HashSet;

    static THIRD_DESCRIPTOR: SystemDescriptor = SystemDescriptor {
        manifest_version: 1,
        code: "third_test_system",
        display_name: "Third test system",
        module_version: "1.0.0",
        manifest_hash: "test",
        schema_key: "third_test_system.monster",
        current_schema_version: 1,
        supported_schema_versions: &[1],
        read_format_versions: &[2],
        write_format_version: 2,
    };

    struct ThirdModule;
    static THIRD_MODULE: ThirdModule = ThirdModule;
    impl MonsterSystemModule for ThirdModule {
        fn descriptor(&self) -> &'static SystemDescriptor {
            &THIRD_DESCRIPTOR
        }
        fn schema_json(&self, _version: u32) -> Option<&'static str> {
            None
        }
        fn validate_semantics(&self, _document: &Value) -> AppResult<()> {
            Ok(())
        }
        fn migrate_document(&self, _document: Value, _from_version: u32) -> AppResult<Value> {
            Err(AppError::new("SYSTEM_SCHEMA_UNSUPPORTED", "test"))
        }
        fn project(&self, _document: &Value) -> AppResult<MonsterProjection> {
            Ok(MonsterProjection {
                secondary_label: None,
                search_text: vec![],
                facets: vec![MonsterFacet {
                    key: "test".into(),
                    value: "value".into(),
                }],
            })
        }
    }

    #[test]
    fn generated_registry_exposes_descriptors_and_explicit_schema_versions() {
        let codes = SYSTEM_DESCRIPTORS
            .iter()
            .map(|item| item.code)
            .collect::<HashSet<_>>();
        assert_eq!(
            codes.len(),
            SYSTEM_DESCRIPTORS.len(),
            "system codes must be unique"
        );
        for required in ["add2e", "shadowlords3e"] {
            assert!(SYSTEM_DESCRIPTORS.iter().any(|item| item.code == required));
        }
        for descriptor in SYSTEM_DESCRIPTORS {
            assert!(registry().get(descriptor.code).is_some());
            for version in descriptor.supported_schema_versions {
                assert!(schema(descriptor.code, *version).is_some());
            }
        }
        assert!(schema("add2e", 1).is_some_and(|json| json.contains("add2e")));
        assert!(schema("shadowlords3e", 1).is_some_and(|json| json.contains("shadowlords3e")));
        assert!(schema("add2e", 2).is_none());
    }

    #[test]
    fn injected_registry_resolves_fixture_without_fixed_cardinality() {
        let mut modules = SYSTEM_MODULES.to_vec();
        modules.push(&THIRD_MODULE);
        let module_codes = modules
            .iter()
            .map(|module| module.descriptor().code)
            .collect::<HashSet<_>>();
        assert_eq!(
            module_codes.len(),
            modules.len(),
            "injected system codes must be unique"
        );
        let expected_count = modules.len();
        let modules = Box::leak(modules.into_boxed_slice());
        let injected = SystemRegistry::new(modules);
        assert_eq!(
            injected.iter().count(),
            expected_count,
            "registry must expose every injected module"
        );
        assert_eq!(
            injected
                .require("third_test_system")
                .unwrap()
                .descriptor()
                .code,
            "third_test_system"
        );
        for module in modules.iter() {
            assert_eq!(
                injected
                    .require(module.descriptor().code)
                    .unwrap()
                    .descriptor()
                    .code,
                module.descriptor().code
            );
        }
    }

    #[test]
    fn native_registry_lookup_uses_manifest_codes() {
        assert_eq!(
            registry().require("add2e").unwrap().descriptor().code,
            "add2e"
        );
        assert_eq!(
            registry()
                .require("shadowlords3e")
                .unwrap()
                .descriptor()
                .code,
            "shadowlords3e"
        );
        assert_eq!(
            registry()
                .get("unknown")
                .map(|module| module.descriptor().code),
            None
        );
    }

    #[test]
    fn module_migrations_and_projections_are_deterministic_for_both_systems() {
        for fixture in [
            include_str!("../../systems/add2e/fixtures/valid-monster.json"),
            include_str!("../../systems/shadowlords3e/fixtures/valid-monster.json"),
        ] {
            let document: Value = serde_json::from_str(fixture).unwrap();
            let code = document["systemCode"].as_str().unwrap();
            let version = document["schemaVersion"].as_u64().unwrap() as u32;
            let module = registry().require(code).unwrap();
            let migrated = registry()
                .migrate_document(code, document.clone(), version)
                .unwrap();
            assert_eq!(migrated, document);
            let first = module.project(&migrated).unwrap();
            let second = module.project(&migrated).unwrap();
            assert_eq!(first, second);
            assert!(
                first
                    .facets
                    .iter()
                    .all(|facet| !facet.key.is_empty() && !facet.value.is_empty())
            );
        }
    }
}
