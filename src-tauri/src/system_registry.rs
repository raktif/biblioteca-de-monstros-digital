include!(concat!(env!("OUT_DIR"), "/system_registry.rs"));

#[cfg(test)]
mod tests {
    use super::{SYSTEM_DESCRIPTORS, registry, schema};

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
}
