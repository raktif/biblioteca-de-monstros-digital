include!(concat!(env!("OUT_DIR"), "/system_registry.rs"));

#[cfg(test)]
mod tests {
    use super::{SYSTEM_DESCRIPTORS, registry, schema};
    use serde_json::Value;

    #[test]
    fn generated_registry_exposes_descriptors_and_explicit_schema_versions() {
        assert_eq!(SYSTEM_DESCRIPTORS.len(), 2);
        assert_eq!(SYSTEM_DESCRIPTORS[0].code, "add2e");
        assert_eq!(SYSTEM_DESCRIPTORS[1].code, "shadowlords3e");
        assert!(schema("add2e", 1).is_some_and(|json| json.contains("add2e")));
        assert!(schema("shadowlords3e", 1).is_some_and(|json| json.contains("shadowlords3e")));
        assert!(schema("add2e", 2).is_none());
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
