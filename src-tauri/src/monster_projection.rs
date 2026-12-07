use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, Sqlite, SqlitePool, Transaction};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

use crate::{
    error::{AppError, AppResult},
    systems::{MonsterProjection, SystemRegistry},
};

const STATE_KEY: &str = "projection_backfill_v1_state";
const CURSOR_KEY: &str = "projection_backfill_v1_cursor";
const FAILURE_KEY: &str = "projection_backfill_v1_failure";
const BATCH_SIZE: i64 = 200;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectionFailure {
    pub monster_id: String,
    pub system_code: String,
    pub error_code: String,
    pub message: String,
    pub failed_at: String,
    pub correlation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectionBackfillStatus {
    pub state: String,
    pub cursor: Option<String>,
    pub failure: Option<ProjectionFailure>,
}

#[derive(FromRow)]
struct BackfillRow {
    id: String,
    system_code: String,
    document_json: String,
}

pub async fn status(pool: &SqlitePool) -> AppResult<ProjectionBackfillStatus> {
    let state = read_meta(pool, STATE_KEY)
        .await?
        .unwrap_or_else(|| "pending".to_owned());
    let cursor = read_meta(pool, CURSOR_KEY).await?;
    let failure = read_meta(pool, FAILURE_KEY)
        .await?
        .and_then(|value| serde_json::from_str(&value).ok());
    Ok(ProjectionBackfillStatus {
        state,
        cursor,
        failure,
    })
}

pub async fn is_ready(pool: &SqlitePool) -> AppResult<bool> {
    Ok(status(pool).await?.state == "complete")
}

pub async fn ensure_ready(pool: &SqlitePool) -> AppResult<()> {
    if is_ready(pool).await? {
        Ok(())
    } else {
        Err(AppError::new(
            "RECOVERY_REQUIRED",
            "A projeção de busca ainda não está pronta. Conclua a recuperação antes de alterar os dados.",
        ))
    }
}

/// Runs or resumes the V1 projection backfill. Returns `false` when a deterministic document
/// error leaves the application in RECOVERY_REQUIRED; database failures remain hard errors.
pub async fn run_backfill(pool: &SqlitePool, registry: &SystemRegistry) -> AppResult<bool> {
    let current_state = read_meta(pool, STATE_KEY)
        .await?
        .unwrap_or_else(|| "pending".to_owned());
    if current_state == "failed" {
        let previous_failure = read_meta(pool, FAILURE_KEY)
            .await?
            .and_then(|value| serde_json::from_str::<ProjectionFailure>(&value).ok());
        if previous_failure.is_none_or(|failure| failure.error_code != "SYSTEM_NOT_INSTALLED") {
            return Ok(false);
        }
        // Older builds treated a missing module as a global projection failure. Re-scan on
        // upgrade so those databases can become writable while their unavailable records wait.
        set_meta(pool, STATE_KEY, "pending").await?;
        set_meta(pool, FAILURE_KEY, "").await?;
    }
    set_meta(pool, STATE_KEY, "running").await?;

    // Start at the beginning on each invocation. Rows skipped because their module is absent
    // remain unindexed and will be reconsidered when that module is installed later.
    let mut scan_cursor: Option<String> = None;
    loop {
        let rows = sqlx::query_as::<_, BackfillRow>(
            "SELECT m.id, l.system_code, m.document_json
             FROM monsters m
             JOIN libraries l ON l.id = m.library_id
             LEFT JOIN monster_index mi ON mi.monster_id = m.id
             WHERE mi.monster_id IS NULL AND (? IS NULL OR m.id > ?)
             ORDER BY m.id
             LIMIT ?",
        )
        .bind(scan_cursor.as_deref())
        .bind(scan_cursor.as_deref())
        .bind(BATCH_SIZE)
        .fetch_all(pool)
        .await?;
        if rows.is_empty() {
            let mut tx = pool.begin().await?;
            set_meta_tx(&mut tx, STATE_KEY, "complete").await?;
            set_meta_tx(&mut tx, FAILURE_KEY, "").await?;
            tx.commit().await?;
            return Ok(true);
        }

        let last_scanned_id = rows.last().map(|row| row.id.clone());
        let mut prepared = Vec::with_capacity(rows.len());
        for row in rows {
            let document = match serde_json::from_str::<Value>(&row.document_json) {
                Ok(document) => document,
                Err(_) => {
                    return persist_projection_failure(
                        pool,
                        &row,
                        AppError::new(
                            "MONSTER_DOCUMENT_CORRUPT",
                            "O documento salvo desta ficha está inválido.",
                        ),
                    )
                    .await;
                }
            };
            let Some(module) = registry.get(&row.system_code) else {
                // The canonical document remains untouched. Its projection can be rebuilt when
                // this system module is present again; other installed systems can proceed.
                continue;
            };
            if let Err(error) = registry.validate_document(&document) {
                return persist_projection_failure(pool, &row, error).await;
            }
            let projection = match module.project(&document) {
                Ok(projection) => normalize_projection(projection),
                Err(error) => return persist_projection_failure(pool, &row, error).await,
            };
            if let Err(error) = validate_projection(&projection) {
                return persist_projection_failure(pool, &row, error).await;
            }
            prepared.push((row.id, projection));
        }

        let mut tx = pool.begin().await?;
        for (monster_id, projection) in &prepared {
            write_projection(&mut tx, monster_id, projection).await?;
        }
        if let Some(cursor) = &last_scanned_id {
            set_meta_tx(&mut tx, CURSOR_KEY, cursor).await?;
        }
        set_meta_tx(&mut tx, STATE_KEY, "running").await?;
        tx.commit().await?;
        scan_cursor = last_scanned_id;
    }
}

pub async fn retry(pool: &SqlitePool, registry: &SystemRegistry) -> AppResult<bool> {
    let mut tx = pool.begin().await?;
    set_meta_tx(&mut tx, STATE_KEY, "pending").await?;
    set_meta_tx(&mut tx, FAILURE_KEY, "").await?;
    tx.commit().await?;
    run_backfill(pool, registry).await
}

pub fn normalize_search(value: &str) -> String {
    value
        .trim()
        .nfd()
        .filter(|character| !is_combining_mark(*character))
        .flat_map(char::to_lowercase)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn normalize_projection(mut projection: MonsterProjection) -> MonsterProjection {
    projection.search_text = projection
        .search_text
        .iter()
        .map(|value| normalize_search(value))
        .filter(|value| !value.is_empty())
        .collect();
    projection.search_text.sort();
    projection.search_text.dedup();
    projection
        .facets
        .sort_by(|left, right| (&left.key, &left.value).cmp(&(&right.key, &right.value)));
    projection
        .facets
        .dedup_by(|left, right| left.key == right.key && left.value == right.value);
    projection
}

fn validate_projection(projection: &MonsterProjection) -> AppResult<()> {
    if projection
        .facets
        .iter()
        .any(|facet| facet.key.trim().is_empty() || facet.value.trim().is_empty())
    {
        return Err(AppError::new(
            "MONSTER_PROJECTION_FAILED",
            "A projeção contém uma faceta vazia.",
        ));
    }
    Ok(())
}

pub async fn write_projection(
    tx: &mut Transaction<'_, Sqlite>,
    monster_id: &str,
    projection: &MonsterProjection,
) -> AppResult<()> {
    sqlx::query("DELETE FROM monster_facets WHERE monster_id = ?")
        .bind(monster_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("INSERT INTO monster_index (monster_id, secondary_label, search_text) VALUES (?, ?, ?) ON CONFLICT(monster_id) DO UPDATE SET secondary_label = excluded.secondary_label, search_text = excluded.search_text")
        .bind(monster_id)
        .bind(&projection.secondary_label)
        .bind(projection.search_text.join(" "))
        .execute(&mut **tx)
        .await?;
    for facet in &projection.facets {
        sqlx::query(
            "INSERT INTO monster_facets (monster_id, facet_key, facet_value) VALUES (?, ?, ?)",
        )
        .bind(monster_id)
        .bind(&facet.key)
        .bind(&facet.value)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn persist_projection_failure(
    pool: &SqlitePool,
    row: &BackfillRow,
    error: AppError,
) -> AppResult<bool> {
    let failure = ProjectionFailure {
        monster_id: row.id.clone(),
        system_code: row.system_code.clone(),
        error_code: error.code.to_owned(),
        message: error.message,
        failed_at: time::OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap_or_default(),
        correlation_id: error.correlation_id,
    };
    let failure = serde_json::to_string(&failure).map_err(|_| {
        AppError::internal(
            "PROJECTION_FAILURE_SERIALIZATION_FAILED",
            "Não foi possível registrar o erro de recuperação.",
        )
    })?;
    let mut tx = pool.begin().await?;
    set_meta_tx(&mut tx, STATE_KEY, "failed").await?;
    set_meta_tx(&mut tx, FAILURE_KEY, &failure).await?;
    tx.commit().await?;
    Ok(false)
}

async fn read_meta(pool: &SqlitePool, key: &str) -> AppResult<Option<String>> {
    Ok(
        sqlx::query_scalar("SELECT value FROM app_meta WHERE key = ?")
            .bind(key)
            .fetch_optional(pool)
            .await?,
    )
}

async fn set_meta(pool: &SqlitePool, key: &str, value: &str) -> AppResult<()> {
    sqlx::query("INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(key)
        .bind(value)
        .execute(pool)
        .await?;
    Ok(())
}

async fn set_meta_tx(tx: &mut Transaction<'_, Sqlite>, key: &str, value: &str) -> AppResult<()> {
    sqlx::query("INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(key)
        .bind(value)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::normalize_search;

    #[test]
    fn search_normalization_is_accent_case_and_whitespace_insensitive() {
        assert_eq!(normalize_search("  Dragão   AZUL "), "dragao azul");
        assert_eq!(normalize_search("Árvore"), "arvore");
    }
}
