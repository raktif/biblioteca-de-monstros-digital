use std::{
    collections::HashSet,
    env,
    fmt::Write as _,
    fs,
    path::{Path, PathBuf},
};

use jsonschema::validator_for;
use serde_json::Value;
use sha2::{Digest, Sha256};

struct System {
    code: String,
    display_name: String,
    module_version: String,
    manifest_hash: String,
    schema_key: String,
    current_schema_version: u32,
    supported_schema_versions: Vec<u32>,
    read_format_versions: Vec<u32>,
    write_format_version: u32,
    native_path: PathBuf,
    schemas: Vec<(u32, PathBuf)>,
}

fn string<'a>(value: &'a Value, key: &str, context: &str) -> &'a str {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("{context}.{key} must be a string"))
}

fn versions(value: &Value, context: &str) -> Vec<u32> {
    let values = value
        .as_array()
        .unwrap_or_else(|| panic!("{context} must be an array"));
    assert!(!values.is_empty(), "{context} must not be empty");
    let mut result = Vec::with_capacity(values.len());
    for item in values {
        let version = item
            .as_u64()
            .and_then(|number| u32::try_from(number).ok())
            .filter(|number| *number > 0)
            .unwrap_or_else(|| panic!("{context} must contain positive integers"));
        assert!(
            !result.contains(&version),
            "{context} has duplicate versions"
        );
        result.push(version);
    }
    result.sort_unstable();
    result
}

fn resolve_declared_file(
    project_root: &Path,
    system_root: &Path,
    value: &Value,
    context: &str,
) -> PathBuf {
    let relative = value
        .as_str()
        .unwrap_or_else(|| panic!("{context} must be a relative path"));
    assert!(
        !Path::new(relative).is_absolute(),
        "{context} must be a relative path"
    );
    let path = system_root.join(relative);
    let canonical = path
        .canonicalize()
        .unwrap_or_else(|_| panic!("{context} not found: {}", path.display()));
    let canonical_root = project_root.canonicalize().expect("project root exists");
    assert!(
        canonical.starts_with(&canonical_root),
        "{context} may not escape the project root"
    );
    assert!(canonical.is_file(), "{context} must be a file");
    canonical
}

fn load_systems(project_root: &Path) -> Vec<System> {
    let systems_root = project_root.join("systems");
    println!("cargo:rerun-if-changed={}", systems_root.display());
    let mut directories = fs::read_dir(&systems_root)
        .expect("systems directory must exist")
        .map(|entry| entry.expect("read system directory").path())
        .filter(|path| path.is_dir())
        .collect::<Vec<_>>();
    directories.sort();

    let mut systems = Vec::new();
    let mut codes = HashSet::new();
    let mut schemas_seen = HashSet::new();
    let canonical_project_root = project_root.canonicalize().expect("project root exists");
    for directory_entry in directories {
        let directory = directory_entry
            .canonicalize()
            .expect("system directory must resolve");
        assert!(
            directory.starts_with(&canonical_project_root),
            "system directory may not escape the project root"
        );
        let manifest_path = directory.join("system.json");
        if !manifest_path.exists() {
            continue;
        }
        let manifest_path = manifest_path
            .canonicalize()
            .expect("system manifest must resolve");
        assert!(
            manifest_path.starts_with(&canonical_project_root),
            "system manifest may not escape the project root"
        );
        println!("cargo:rerun-if-changed={}", manifest_path.display());
        let manifest_bytes = fs::read(&manifest_path).expect("system manifest must be readable");
        let manifest_text =
            std::str::from_utf8(&manifest_bytes).expect("system manifest must be UTF-8");
        let mut manifest_hash = String::with_capacity(64);
        for byte in Sha256::digest(&manifest_bytes) {
            write!(&mut manifest_hash, "{byte:02x}").expect("write manifest hash");
        }
        let manifest: Value =
            serde_json::from_str(manifest_text).expect("system manifest must be valid JSON");
        assert_eq!(
            manifest.get("manifestVersion").and_then(Value::as_u64),
            Some(1),
            "unsupported system manifest version"
        );
        let code = string(&manifest, "code", "system").to_owned();
        assert!(codes.insert(code.clone()), "duplicate system code: {code}");
        assert_eq!(
            directory.file_name().and_then(|name| name.to_str()),
            Some(code.as_str()),
            "system directory and manifest code differ"
        );
        assert!(
            code.len() >= 2
                && code.len() <= 32
                && code.as_bytes()[0].is_ascii_lowercase()
                && code.bytes().all(|byte| byte.is_ascii_lowercase()
                    || byte.is_ascii_digit()
                    || byte == b'_'
                    || byte == b'-'),
            "invalid system code: {code}"
        );
        let display_name = string(&manifest, "displayName", &code).to_owned();
        assert!(
            !display_name.trim().is_empty(),
            "displayName must not be empty for {code}"
        );
        let module_version = string(&manifest, "moduleVersion", &code).to_owned();
        assert!(
            module_version.split('.').count() >= 3
                && module_version
                    .split('.')
                    .take(3)
                    .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())),
            "moduleVersion must be semver for {code}"
        );
        let monster = manifest
            .get("monster")
            .expect("monster descriptor is required");
        let schema_key = string(monster, "schemaKey", &code).to_owned();
        let current_schema_version = monster
            .get("currentSchemaVersion")
            .and_then(Value::as_u64)
            .and_then(|number| u32::try_from(number).ok())
            .expect("currentSchemaVersion must be positive integer");
        let mut supported_schema_versions = versions(
            monster
                .get("supportedSchemaVersions")
                .expect("supportedSchemaVersions required"),
            "supportedSchemaVersions",
        );
        assert!(
            supported_schema_versions.contains(&current_schema_version),
            "current schema version must be supported"
        );
        supported_schema_versions.sort_unstable();
        let contracts = monster
            .get("contracts")
            .and_then(Value::as_object)
            .expect("monster.contracts map required");
        assert_eq!(
            contracts.len(),
            supported_schema_versions.len(),
            "each supported schema version needs a contract"
        );
        let mut schemas = Vec::new();
        for version in &supported_schema_versions {
            let schema_path = resolve_declared_file(
                project_root,
                &directory,
                contracts
                    .get(&version.to_string())
                    .expect("schema contract missing"),
                "schema contract",
            );
            println!("cargo:rerun-if-changed={}", schema_path.display());
            let schema_text = fs::read_to_string(&schema_path).expect("schema must be readable");
            let schema: Value =
                serde_json::from_str(&schema_text).expect("schema must be valid JSON");
            validator_for(&schema).expect("schema must be a supported JSON Schema");
            assert!(
                schemas_seen.insert((schema_key.clone(), *version)),
                "duplicate schemaKey/schemaVersion: {schema_key}@{version}"
            );
            schemas.push((*version, schema_path));
        }
        let portable = manifest
            .get("portable")
            .expect("portable descriptor required");
        let read_format_versions = versions(
            portable
                .get("readFormatVersions")
                .expect("readFormatVersions required"),
            "readFormatVersions",
        );
        let write_format_version = portable
            .get("writeFormatVersion")
            .and_then(Value::as_u64)
            .and_then(|number| u32::try_from(number).ok())
            .expect("writeFormatVersion must be positive integer");
        assert!(
            read_format_versions.contains(&write_format_version),
            "writeFormatVersion must be readable"
        );
        if let Some(portable_contracts) = portable.get("contracts") {
            for format_version in read_format_versions
                .iter()
                .copied()
                .filter(|version| *version >= 2)
            {
                let format_key = format_version.to_string();
                let contracts = portable_contracts
                    .get(&format_key)
                    .and_then(Value::as_object)
                    .unwrap_or_else(|| {
                        panic!("portable.contracts.{format_version} required for {code}")
                    });
                assert_eq!(
                    contracts.len(),
                    supported_schema_versions.len(),
                    "portable contracts must cover every supported schema version for {code}"
                );
                for schema_version in &supported_schema_versions {
                    let schema_key = schema_version.to_string();
                    let value = contracts
                        .get(&schema_key)
                        .unwrap_or_else(|| panic!("portable contract missing: {code} format {format_version} schema {schema_version}"));
                    let schema_path = resolve_declared_file(
                        project_root,
                        &directory,
                        value,
                        "portable schema contract",
                    );
                    println!("cargo:rerun-if-changed={}", schema_path.display());
                    let schema: Value = serde_json::from_slice(
                        &fs::read(&schema_path).expect("portable schema must be readable"),
                    )
                    .expect("portable schema must be valid JSON");
                    validator_for(&schema)
                        .expect("portable schema must be a supported JSON Schema");
                }
            }
        } else {
            assert!(
                !read_format_versions.iter().any(|version| *version >= 2),
                "portable.contracts required when reading portable format v2 for {code}"
            );
        }
        let fixtures = manifest
            .get("fixtures")
            .expect("fixtures declaration required");
        for (version, schema_path) in &schemas {
            let version_key = version.to_string();
            let fixture_declaration = fixtures
                .get("bySchemaVersion")
                .and_then(|mapping| mapping.get(&version_key))
                .or_else(|| fixtures.get("validMonster"))
                .expect("fixtures.validMonster or fixtures.bySchemaVersion required");
            let fixture_path = resolve_declared_file(
                project_root,
                &directory,
                fixture_declaration,
                "valid monster fixture",
            );
            println!("cargo:rerun-if-changed={}", fixture_path.display());
            let fixture_text = fs::read_to_string(&fixture_path).expect("fixture must be readable");
            let fixture: Value =
                serde_json::from_str(&fixture_text).expect("fixture must be valid JSON");
            let schema_text = fs::read_to_string(schema_path).expect("schema must be readable");
            let schema: Value =
                serde_json::from_str(&schema_text).expect("schema must be valid JSON");
            let validator = validator_for(&schema).expect("schema must be a supported JSON Schema");
            assert!(
                validator.is_valid(&fixture),
                "valid monster fixture does not conform to schema {}",
                schema_path.display()
            );
        }
        let native_path = directory
            .join("native/mod.rs")
            .canonicalize()
            .expect("native module must resolve");
        assert!(
            native_path.starts_with(&canonical_project_root) && native_path.is_file(),
            "native module missing: {}",
            native_path.display()
        );
        println!("cargo:rerun-if-changed={}", native_path.display());
        systems.push(System {
            code,
            display_name,
            module_version,
            manifest_hash,
            schema_key,
            current_schema_version,
            supported_schema_versions,
            read_format_versions,
            write_format_version,
            native_path,
            schemas,
        });
    }
    assert!(
        !systems.is_empty(),
        "no system manifests found under systems/"
    );
    systems
}

fn rust_string(value: &str) -> String {
    format!(
        "\"{}\"",
        value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
    )
}

fn render_registry(project_root: &Path, systems: &[System]) -> String {
    let mut output = String::from(
        "use std::sync::OnceLock;\n\
use crate::systems::{MonsterSystemModule, SystemDescriptor, SystemRegistry};\n\
\n",
    );
    for (index, system) in systems.iter().enumerate() {
        output.push_str(&format!(
            "#[path = {}] mod native_module_{index};\n",
            rust_string(&system.native_path.to_string_lossy())
        ));
        for (version, schema_path) in &system.schemas {
            let relative_path = schema_path
                .strip_prefix(project_root)
                .expect("schema is inside repository")
                .to_string_lossy()
                .replace('\\', "/");
            output.push_str(&format!("static SCHEMA_{index}_{version}: &str = include_str!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/../{relative_path}\"));\n"));
        }
    }
    output.push_str("\npub static SYSTEM_DESCRIPTORS: &[SystemDescriptor] = &[\n");
    for system in systems {
        output.push_str(&format!("    SystemDescriptor {{ manifest_version: 1, code: {}, display_name: {}, module_version: {}, manifest_hash: {}, schema_key: {}, current_schema_version: {}, supported_schema_versions: &{:?}, read_format_versions: &{:?}, write_format_version: {} }},\n",
            rust_string(&system.code), rust_string(&system.display_name), rust_string(&system.module_version), rust_string(&system.manifest_hash), rust_string(&system.schema_key), system.current_schema_version, system.supported_schema_versions, system.read_format_versions, system.write_format_version));
    }
    output.push_str("];\n\npub static SYSTEM_MODULES: &[&dyn MonsterSystemModule] = &[\n");
    for (index, _) in systems.iter().enumerate() {
        output.push_str(&format!("    &native_module_{index}::MODULE,\n"));
    }
    output.push_str("];\n\npub fn descriptor(code: &str) -> Option<&'static SystemDescriptor> {\n    SYSTEM_DESCRIPTORS.iter().find(|descriptor| descriptor.code == code)\n}\n\npub fn schema(code: &str, version: u32) -> Option<&'static str> {\n    match (code, version) {\n");
    for (index, system) in systems.iter().enumerate() {
        for (version, _) in &system.schemas {
            output.push_str(&format!(
                "        ({}, {}) => Some(SCHEMA_{index}_{version}),\n",
                rust_string(&system.code),
                version
            ));
        }
    }
    output.push_str("        _ => None,\n    }\n}\n\npub fn registry() -> &'static SystemRegistry {\n    static REGISTRY: OnceLock<SystemRegistry> = OnceLock::new();\n    REGISTRY.get_or_init(|| SystemRegistry::new(SYSTEM_MODULES))\n}\n");
    output
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let project_root = manifest_dir
        .parent()
        .expect("project root")
        .canonicalize()
        .expect("canonical project root");
    let systems = load_systems(&project_root);
    let generated = render_registry(&project_root, &systems);
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    fs::write(out_dir.join("system_registry.rs"), generated)
        .expect("write generated system registry");
    tauri_build::build();
}
