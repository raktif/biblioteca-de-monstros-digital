use serde_json::Value;
use sha2::Digest;
use unicode_normalization::UnicodeNormalization;

use crate::{error::AppResult, systems::SystemRegistry};

pub fn validate_monster(registry: &SystemRegistry, document: &Value) -> AppResult<()> {
    registry.validate_document(document)
}

pub fn canonical_hash(document: &Value) -> AppResult<String> {
    let mut canonical = document.clone();
    normalize_strings(&mut canonical);
    if let Some(object) = canonical.as_object_mut() {
        for key in ["contentHash", "updatedAt", "rowVersion"] {
            object.remove(key);
        }
        if let Some(image) = object.get_mut("image").and_then(Value::as_object_mut) {
            image.remove("path");
        }
    }
    let serialized = serde_json::to_vec(&canonical).map_err(|_| {
        crate::error::AppError::internal(
            "MONSTER_SERIALIZATION_FAILED",
            "Não foi possível preparar o conteúdo da ficha.",
        )
    })?;
    Ok(sha2::Sha256::digest(serialized)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>())
}

fn normalize_strings(value: &mut Value) {
    match value {
        Value::String(text) => *text = text.nfc().collect(),
        Value::Array(items) => items.iter_mut().for_each(normalize_strings),
        Value::Object(properties) => {
            let existing = std::mem::take(properties);
            for (key, mut value) in existing {
                normalize_strings(&mut value);
                let normalized_key: String = key.nfc().collect();
                properties.insert(normalized_key, value);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::canonical_hash;

    fn validate(document: &Value) -> crate::error::AppResult<()> {
        crate::system_registry::registry().validate_document(document)
    }

    #[test]
    fn validates_full_add2e_fixture_through_registry_pipeline() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        assert!(validate(&fixture).is_ok());
    }

    #[test]
    fn canonical_hash_ignores_local_path_row_version_and_update_time() {
        let mut first: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        let mut second = first.clone();
        first["rowVersion"] = serde_json::json!(1);
        second["rowVersion"] = serde_json::json!(8);
        second["updatedAt"] = serde_json::json!("2026-11-24T00:00:00Z");
        assert_eq!(
            canonical_hash(&first).unwrap(),
            canonical_hash(&second).unwrap()
        );
    }

    #[test]
    fn rejects_raw_html_in_add2e_psionic_markdown() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        fixture["profiles"][0]["statistics"]["psionics"]["powers"] =
            serde_json::json!("<script>alert(1)</script>");
        assert!(
            validate(&fixture)
                .unwrap_err()
                .message
                .contains("HTML bruto")
        );
    }

    #[test]
    fn validates_shadowlords_and_rejects_inconsistent_defense() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../systems/shadowlords3e/fixtures/valid-monster.json"
        ))
        .unwrap();
        assert!(validate(&fixture).is_ok());
        fixture["profiles"][0]["statistics"]["defense"]["final"] = serde_json::json!(12);
        assert!(
            validate(&fixture)
                .unwrap_err()
                .message
                .contains("defense/final")
        );
    }

    #[test]
    fn rejects_schema_version_not_registered_for_system() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        fixture["schemaVersion"] = serde_json::json!(2);
        assert_eq!(
            validate(&fixture).unwrap_err().code,
            "SYSTEM_SCHEMA_UNSUPPORTED"
        );
    }
}
