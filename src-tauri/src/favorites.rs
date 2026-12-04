use sqlx::{QueryBuilder, Sqlite, SqlitePool};

use crate::{
    database::AppState,
    error::{AppError, AppResult},
};

const LEGACY_MIGRATION_KEY: &str = "favorites_legacy_localstorage_migrated_v1";
const MAX_MIGRATED_IDS: usize = 100_000;

#[tauri::command]
pub async fn favorite_legacy_migration_needed(
    state: tauri::State<'_, AppState>,
) -> AppResult<bool> {
    let pool = state.pool().await?;
    let migrated: Option<String> = sqlx::query_scalar("SELECT value FROM app_meta WHERE key = ?")
        .bind(LEGACY_MIGRATION_KEY)
        .fetch_optional(&pool)
        .await?;
    Ok(migrated.as_deref() != Some("1"))
}

#[tauri::command]
pub async fn favorite_import_legacy(
    state: tauri::State<'_, AppState>,
    monster_ids: Vec<String>,
) -> AppResult<Vec<String>> {
    if monster_ids.len() > MAX_MIGRATED_IDS {
        return Err(AppError::new(
            "FAVORITES_MIGRATION_INVALID",
            "A lista antiga de favoritos excede o limite permitido.",
        ));
    }
    let pool = state.writable_pool().await?;
    let mut tx = pool.begin().await?;
    let mut unique = monster_ids;
    unique.sort();
    unique.dedup();
    let mut imported = Vec::new();
    for chunk in unique.chunks(500) {
        if chunk.is_empty() {
            continue;
        }
        let mut query = QueryBuilder::<Sqlite>::new("SELECT id FROM monsters WHERE id IN (");
        let mut separated = query.separated(", ");
        for id in chunk {
            separated.push_bind(id);
        }
        query.push(")");
        let existing = query
            .build_query_scalar::<String>()
            .fetch_all(&mut *tx)
            .await?;
        for id in existing {
            sqlx::query("INSERT INTO monster_user_state (monster_id, favorite) VALUES (?, 1) ON CONFLICT(monster_id) DO UPDATE SET favorite = 1")
                .bind(&id)
                .execute(&mut *tx)
                .await?;
            imported.push(id);
        }
    }
    sqlx::query("INSERT INTO app_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
        .bind(LEGACY_MIGRATION_KEY)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    imported.sort();
    Ok(imported)
}

#[tauri::command]
pub async fn favorite_list(state: tauri::State<'_, AppState>) -> AppResult<Vec<String>> {
    let pool = state.pool().await?;
    list(&pool).await
}

#[tauri::command]
pub async fn favorite_set(
    state: tauri::State<'_, AppState>,
    monster_id: String,
    favorite: bool,
) -> AppResult<Vec<String>> {
    let pool = state.writable_pool().await?;
    if favorite {
        sqlx::query("INSERT INTO monster_user_state (monster_id, favorite) VALUES (?, 1) ON CONFLICT(monster_id) DO UPDATE SET favorite = 1")
            .bind(monster_id)
            .execute(&pool)
            .await?;
    } else {
        sqlx::query("DELETE FROM monster_user_state WHERE monster_id = ?")
            .bind(monster_id)
            .execute(&pool)
            .await?;
    }
    list(&pool).await
}

async fn list(pool: &SqlitePool) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT monster_id FROM monster_user_state WHERE favorite = 1 ORDER BY monster_id",
    )
    .fetch_all(pool)
    .await?)
}
