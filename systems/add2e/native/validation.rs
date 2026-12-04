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
        for (table_index, table) in document
            .get("auxiliaryTables")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
        {
            let columns = table.get("columns").and_then(Value::as_array).map(Vec::len);
            if let (Some(columns), Some(rows)) =
                (columns, table.get("rows").and_then(Value::as_array))
            {
                for (row_index, row) in rows.iter().enumerate() {
                    if row.as_array().is_some_and(|cells| cells.len() != columns) {
                        issues.push(format!(
                            "/auxiliaryTables/{table_index}/rows/{row_index}: a quantidade de células deve corresponder ao número de colunas."
                        ));
                    }
                }
            }
        }
    }

    for path in [
        "/narratives/description",
        "/narratives/combat",
        "/narratives/habitatSociety",
        "/narratives/ecology",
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
    if let Some(profiles) = profiles {
        for (index, profile) in profiles.iter().enumerate() {
            if profile
                .get("profileNotes")
                .and_then(Value::as_str)
                .is_some_and(crate::systems::contains_raw_html)
            {
                issues.push(format!(
                    "/profiles/{index}/profileNotes: HTML bruto não é permitido em Markdown."
                ));
            }
            if profile
                .pointer("/statistics/psionics/powers")
                .and_then(Value::as_str)
                .is_some_and(crate::systems::contains_raw_html)
            {
                issues.push(format!(
                    "/profiles/{index}/statistics/psionics/powers: HTML bruto não é permitido em Markdown."
                ));
            }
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
    let category = document
        .get("editorialCategory")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned);
    let mut search_text = vec![name.to_owned()];
    if let Some(category) = &category {
        search_text.push(category.clone());
    }
    let profiles = document.get("profiles").and_then(Value::as_array);
    if let Some(profiles) = profiles {
        search_text.extend(profiles.iter().filter_map(|profile| {
            profile
                .get("name")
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
    deduplicate_facets(&mut facets);
    Ok(MonsterProjection {
        secondary_label: category,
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

fn deduplicate_facets(facets: &mut Vec<MonsterFacet>) {
    facets.sort_by(|left, right| (&left.key, &left.value).cmp(&(&right.key, &right.value)));
    facets.dedup_by(|left, right| left.key == right.key && left.value == right.value);
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::validate_semantics;

    #[test]
    fn rejects_raw_html_in_psionic_markdown() {
        let mut fixture: Value =
            serde_json::from_str(include_str!("../../../fixtures/add2e/valid-monster.json"))
                .unwrap();
        fixture["profiles"][0]["statistics"]["psionics"]["powers"] =
            serde_json::json!("<script>alert(1)</script>");
        assert!(
            validate_semantics(&fixture)
                .unwrap_err()
                .message
                .contains("HTML bruto não é permitido")
        );
    }
}
