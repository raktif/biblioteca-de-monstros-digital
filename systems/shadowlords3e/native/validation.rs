use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    systems::{MonsterFacet, MonsterProjection},
};

pub fn validate_semantics(document: &Value) -> AppResult<()> {
    let mut issues = Vec::new();
    let profiles = document.get("profiles").and_then(Value::as_array);
    if let Some(profiles) = profiles {
        let primary_count = profiles
            .iter()
            .filter(|profile| profile.get("isPrimary").and_then(Value::as_bool) == Some(true))
            .count();
        if primary_count != 1 {
            issues.push("/profiles: deve haver exatamente um perfil principal.".to_owned());
        }
        let mut dragon_ages = Vec::new();
        let mut age_profiles = Vec::new();
        for (index, profile) in profiles.iter().enumerate() {
            let statistics = profile.get("statistics");
            if profile.get("kind").and_then(Value::as_str) == Some("age") {
                age_profiles.push(
                    statistics
                        .and_then(|value| value.get("dragon"))
                        .filter(|value| !value.is_null())
                        .and_then(|dragon| dragon.get("ageCategory"))
                        .and_then(Value::as_str),
                );
            }
            if profile.get("isPrimary").and_then(Value::as_bool) == Some(true)
                && statistics
                    .and_then(|value| value.get("attacks"))
                    .and_then(Value::as_array)
                    .is_none_or(Vec::is_empty)
            {
                issues.push(format!("/profiles/{index}/statistics/attacks: o perfil principal precisa ter ao menos um ataque."));
            }
            if let Some(defense) = statistics.and_then(|value| value.get("defense")) {
                let fields = [
                    "natural",
                    "armorBonus",
                    "shieldBonus",
                    "magicBonus",
                    "otherBonus",
                ];
                if fields
                    .iter()
                    .all(|key| defense.get(key).and_then(Value::as_i64).is_some())
                {
                    let total: i64 = fields
                        .iter()
                        .filter_map(|key| defense.get(key).and_then(Value::as_i64))
                        .sum();
                    if defense.get("final").and_then(Value::as_i64) != Some(total) {
                        issues.push(format!("/profiles/{index}/statistics/defense/final: deve ser igual à soma dos componentes ({total})."));
                    }
                }
            }
            if let Some(dragon) = statistics
                .and_then(|value| value.get("dragon"))
                .filter(|value| !value.is_null())
            {
                dragon_ages.push(
                    dragon
                        .get("ageCategory")
                        .and_then(Value::as_str)
                        .unwrap_or_default(),
                );
                if profile.get("kind").and_then(Value::as_str) != Some("age") {
                    issues.push(format!("/profiles/{index}/statistics/dragon: apenas perfil etário pode conter dados dracônicos."));
                }
            }
            if profile
                .pointer("/profileNotes")
                .and_then(Value::as_str)
                .is_some_and(crate::systems::contains_raw_html)
            {
                issues.push(format!(
                    "/profiles/{index}/profileNotes: HTML bruto não é permitido em Markdown."
                ));
            }
            let statistics = statistics.unwrap_or(&Value::Null);
            if statistics
                .get("specialsSummary")
                .and_then(Value::as_str)
                .is_some_and(crate::systems::contains_raw_html)
            {
                issues.push(format!("/profiles/{index}/statistics/specialsSummary: HTML bruto não é permitido em Markdown."));
            }
            if let Some(traits) = statistics.get("traits").and_then(Value::as_array) {
                for (trait_index, item) in traits.iter().enumerate() {
                    if item
                        .get("details")
                        .and_then(Value::as_str)
                        .is_some_and(crate::systems::contains_raw_html)
                    {
                        issues.push(format!("/profiles/{index}/statistics/traits/{trait_index}/details: HTML bruto não é permitido em Markdown."));
                    }
                }
            }
        }
        if document.get("dragonModuleEnabled").and_then(Value::as_bool) == Some(true) {
            let expected = ["hatchling", "young", "adult", "old", "ancient"];
            if age_profiles.len() != expected.len()
                || dragon_ages.len() != expected.len()
                || expected.iter().any(|age| {
                    age_profiles
                        .iter()
                        .filter(|value| **value == Some(*age))
                        .count()
                        != 1
                })
                || expected
                    .iter()
                    .any(|age| dragon_ages.iter().filter(|value| *value == age).count() != 1)
            {
                issues.push("/profiles: o modulo draconico exige um perfil completo para cada uma das cinco idades.".into());
            }
        } else if profiles.iter().any(|profile| {
            profile
                .pointer("/statistics/dragon")
                .is_some_and(|value| !value.is_null())
                || profile.get("kind").and_then(Value::as_str) == Some("age")
        }) {
            issues.push(
                "/profiles: perfis etarios e dados de dragao exigem o modulo habilitado.".into(),
            );
        }
    }
    for path in [
        "/narratives/description",
        "/narratives/combat",
        "/narratives/habitatSociety",
        "/narratives/ecology",
        "/narratives/tactics",
        "/narratives/variations",
        "/narratives/additionalNotes",
    ] {
        if document
            .pointer(path)
            .and_then(Value::as_str)
            .is_some_and(crate::systems::contains_raw_html)
        {
            issues.push(format!("{path}: HTML bruto não é permitido em Markdown."));
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(AppError::new(
            "MONSTER_SYSTEM_RULE_INVALID",
            issues.join("\n"),
        ))
    }
}

pub fn project(document: &Value) -> AppResult<MonsterProjection> {
    let name = required_string(document, "name")?;
    let descriptors = document
        .get("descriptors")
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let secondary_label = if descriptors.is_empty() {
        None
    } else {
        Some(descriptors.join(" · "))
    };
    let mut search_text = vec![name.to_owned()];
    search_text.extend(descriptors.iter().cloned());
    let profiles = document.get("profiles").and_then(Value::as_array);
    if let Some(profiles) = profiles {
        search_text.extend(profiles.iter().filter_map(|profile| {
            profile
                .get("label")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .map(str::to_owned)
        }));
    }
    let mut facets = Vec::new();
    if let Some(profiles) = profiles {
        for (field, key) in [
            ("terrains", "terrain"),
            ("activityPeriods", "activity_period"),
        ] {
            for value in profiles
                .iter()
                .flat_map(|profile| {
                    profile
                        .get(field)
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
                .filter_map(|entry| entry.get("code").and_then(Value::as_str))
            {
                facets.push(MonsterFacet {
                    key: key.into(),
                    value: value.into(),
                });
            }
        }
    }
    facets.sort_by(|left, right| (&left.key, &left.value).cmp(&(&right.key, &right.value)));
    facets.dedup_by(|left, right| left.key == right.key && left.value == right.value);
    Ok(MonsterProjection {
        secondary_label,
        search_text,
        facets,
    })
}

fn required_string<'a>(document: &'a Value, key: &str) -> AppResult<&'a str> {
    document
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            AppError::new(
                "MONSTER_PROJECTION_FAILED",
                format!("O campo {key} é obrigatório para projeção."),
            )
        })
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::{project, validate_semantics};

    #[test]
    fn validates_shadowlords_fixture_and_cross_field_defense_rule() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../fixtures/valid-monster.json"
        ))
        .unwrap();
        assert!(validate_semantics(&fixture).is_ok());
        fixture["profiles"][0]["statistics"]["defense"]["final"] = serde_json::json!(12);
        assert!(
            validate_semantics(&fixture)
                .unwrap_err()
                .message
                .contains("defense/final")
        );
    }

    #[test]
    fn semantic_error_keeps_utf8_accents() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../fixtures/valid-monster.json"
        ))
        .unwrap();
        fixture["narratives"]["description"] = serde_json::json!("<script>unsafe</script>");
        assert!(
            validate_semantics(&fixture)
                .unwrap_err()
                .message
                .contains("HTML bruto não é permitido")
        );
    }

    #[test]
    fn projection_matches_web_contract_for_labels_search_and_facets() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../fixtures/valid-monster.json"
        ))
        .unwrap();
        let projection = project(&fixture).unwrap();

        assert_eq!(
            projection.secondary_label.as_deref(),
            Some("Humanoide monstruoso · guerreiro tribal")
        );
        assert_eq!(
            projection.search_text,
            vec![
                "Bugbear",
                "Humanoide monstruoso",
                "guerreiro tribal",
                "Vigia comum",
                "Bugbear chefe",
            ]
        );
        assert_eq!(
            projection.facets,
            vec![
                crate::systems::MonsterFacet {
                    key: "activity_period".into(),
                    value: "night".into(),
                },
                crate::systems::MonsterFacet {
                    key: "terrain".into(),
                    value: "swamps".into(),
                },
            ]
        );

        for (label, included) in [
            ("\u{0085}", false),
            ("\u{2028}", false),
            ("\u{feff}", true),
            ("\u{001c}", true),
            ("\u{0085}\u{001c}", true),
        ] {
            let mut document = fixture.clone();
            document["profiles"][0]["label"] = serde_json::json!(label);
            assert_eq!(project(&document).unwrap().search_text.contains(&label.to_owned()), included);
        }
    }
}
