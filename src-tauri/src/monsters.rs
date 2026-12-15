use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{AssertSqlSafe, FromRow, QueryBuilder, Sqlite, SqlitePool};
use tauri::Emitter;
use time::{Duration, OffsetDateTime, format_description::well_known::Rfc3339};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};
use uuid::Uuid;

use crate::{
    database::{AppState, utc_now},
    error::{AppError, AppResult},
    images::{NormalizedLibraryImage, StagedImageChange},
    monster_projection::{self, normalize_search, write_projection},
    monster_validation::{canonical_hash, validate_monster},
    systems::MonsterSystemModule,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterSummary {
    pub id: String,
    pub library_id: String,
    pub name: String,
    pub secondary_label: Option<String>,
    pub status: String,
    pub image_data_url: Option<String>,
    pub updated_at: String,
    pub created_at: String,
    pub row_version: i64,
    pub facets: HashMap<String, Vec<String>>,
    pub favorite: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableImportRecord {
    pub document: Value,
    pub image_data_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableImportBatchResult {
    pub library_id: String,
    pub monsters: Vec<MonsterDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableImportProgress {
    pub phase: String,
    pub completed: usize,
    pub total: usize,
    pub percentage: u8,
    pub message: String,
    pub current_monster_name: Option<String>,
}

struct PreparedPortableMonster {
    id: String,
    status: String,
    document: Value,
    projection: crate::systems::MonsterProjection,
    json: String,
    name: String,
    sort_name: String,
    image_path: Option<String>,
    image: Option<NormalizedLibraryImage>,
    now: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterListQuery {
    pub library_id: String,
    pub status: String,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub facets: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub favorite_only: bool,
    #[serde(default = "default_sort_direction")]
    pub sort_direction: String,
    #[serde(default)]
    pub page: i64,
    #[serde(default = "default_page_size")]
    pub page_size: i64,
}

fn default_sort_direction() -> String {
    "asc".to_owned()
}
fn default_page_size() -> i64 {
    100
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterPage {
    pub items: Vec<MonsterSummary>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterExportReferenceQuery {
    pub library_id: String,
    pub status: String,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterExportReference {
    pub id: String,
    pub name: String,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
    pub row_version: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterExportReferencePage {
    pub items: Vec<MonsterExportReference>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonsterDto {
    pub document: Value,
    pub image_data_url: Option<String>,
}

#[derive(FromRow)]
struct MonsterRow {
    id: String,
    library_id: String,
    name: String,
    status: String,
    image_path: Option<String>,
    updated_at: String,
    row_version: i64,
    created_at: String,
    secondary_label: Option<String>,
    favorite: i64,
}

#[derive(FromRow)]
struct MonsterExportReferenceRow {
    id: String,
    name: String,
    status: String,
    created_at: String,
    updated_at: String,
    row_version: i64,
}

#[tauri::command]
pub async fn monster_list(
    state: tauri::State<'_, AppState>,
    query: MonsterListQuery,
) -> AppResult<MonsterPage> {
    validate_monster_list_query(&query)?;
    let pool = state.pool().await?;
    monster_projection::ensure_ready(&pool).await?;
    list_monster_page(&pool, state.app_data_dir(), &query).await
}

#[tauri::command]
pub async fn monster_export_reference_page(
    state: tauri::State<'_, AppState>,
    query: MonsterExportReferenceQuery,
) -> AppResult<MonsterExportReferencePage> {
    validate_monster_export_reference_query(&query)?;
    let pool = state.pool().await?;
    list_monster_export_reference_page(&pool, &query).await
}

fn validate_monster_export_reference_query(query: &MonsterExportReferenceQuery) -> AppResult<()> {
    if !matches!(query.status.as_str(), "active" | "archived") {
        return Err(AppError::new(
            "MONSTER_STATUS_INVALID",
            "Selecione um estado exportável válido.",
        ));
    }
    if query.page < 0 || query.page.checked_mul(query.page_size).is_none() {
        return Err(AppError::new(
            "MONSTER_PAGE_INVALID",
            "A página solicitada é inválida.",
        ));
    }
    if !(1..=100).contains(&query.page_size) {
        return Err(AppError::new(
            "MONSTER_PAGE_SIZE_INVALID",
            "O tamanho da página deve estar entre 1 e 100.",
        ));
    }
    Ok(())
}

async fn list_monster_export_reference_page(
    pool: &SqlitePool,
    query: &MonsterExportReferenceQuery,
) -> AppResult<MonsterExportReferencePage> {
    let total = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM monsters m JOIN libraries l ON l.id = m.library_id WHERE l.deleted_at IS NULL AND m.library_id = ? AND m.status = ?",
    )
    .bind(&query.library_id)
    .bind(&query.status)
    .fetch_one(pool)
    .await?;
    let rows = sqlx::query_as::<_, MonsterExportReferenceRow>(
        "SELECT m.id, m.name, m.status, m.created_at, m.updated_at, m.row_version FROM monsters m JOIN libraries l ON l.id = m.library_id WHERE l.deleted_at IS NULL AND m.library_id = ? AND m.status = ? ORDER BY m.sort_name ASC, m.created_at ASC, m.id ASC LIMIT ? OFFSET ?",
    )
    .bind(&query.library_id)
    .bind(&query.status)
    .bind(query.page_size)
    .bind(query.page * query.page_size)
    .fetch_all(pool)
    .await?;
    Ok(MonsterExportReferencePage {
        items: rows
            .into_iter()
            .map(|row| MonsterExportReference {
                id: row.id,
                name: row.name,
                status: row.status,
                created_at: row.created_at,
                updated_at: row.updated_at,
                row_version: row.row_version,
            })
            .collect(),
        total,
        page: query.page,
        page_size: query.page_size,
    })
}

fn validate_monster_list_query(query: &MonsterListQuery) -> AppResult<()> {
    if !matches!(
        query.status.as_str(),
        "active" | "archived" | "trashed" | "all"
    ) {
        return Err(AppError::new(
            "MONSTER_STATUS_INVALID",
            "Selecione um estado de listagem válido.",
        ));
    }
    if !matches!(query.sort_direction.as_str(), "asc" | "desc") {
        return Err(AppError::new(
            "MONSTER_SORT_INVALID",
            "A ordenação solicitada é inválida.",
        ));
    }
    if query.page < 0 {
        return Err(AppError::new(
            "MONSTER_PAGE_INVALID",
            "A página deve ser um inteiro maior ou igual a zero.",
        ));
    }
    if !(1..=100).contains(&query.page_size) {
        return Err(AppError::new(
            "MONSTER_PAGE_SIZE_INVALID",
            "O tamanho da página deve estar entre 1 e 100.",
        ));
    }
    if query.page.checked_mul(query.page_size).is_none() {
        return Err(AppError::new(
            "MONSTER_PAGE_INVALID",
            "A página solicitada excede o limite permitido.",
        ));
    }
    Ok(())
}

async fn list_monster_page(
    pool: &SqlitePool,
    app_data_dir: &Path,
    query: &MonsterListQuery,
) -> AppResult<MonsterPage> {
    let search = normalize_search(&query.search);
    let mut count = QueryBuilder::<Sqlite>::new(
        "SELECT COUNT(*) FROM monsters m JOIN libraries l ON l.id = m.library_id JOIN monster_index mi ON mi.monster_id = m.id WHERE l.deleted_at IS NULL AND m.library_id = ",
    );
    count.push_bind(&query.library_id);
    append_list_conditions(&mut count, query, &search);
    let total = count.build_query_scalar::<i64>().fetch_one(pool).await?;

    let sort = if query.sort_direction == "desc" {
        "DESC"
    } else {
        "ASC"
    };
    let mut builder = QueryBuilder::<Sqlite>::new(
        "SELECT m.id, m.library_id, m.name, m.status, m.image_path, m.updated_at, m.row_version, m.created_at, mi.secondary_label, COALESCE(mus.favorite, 0) AS favorite FROM monsters m JOIN libraries l ON l.id = m.library_id JOIN monster_index mi ON mi.monster_id = m.id LEFT JOIN monster_user_state mus ON mus.monster_id = m.id WHERE l.deleted_at IS NULL AND m.library_id = ",
    );
    builder.push_bind(&query.library_id);
    append_list_conditions(&mut builder, query, &search);
    builder
        .push(" ORDER BY m.sort_name ")
        .push(sort)
        .push(", m.created_at ASC, m.id ASC LIMIT ");
    builder
        .push_bind(query.page_size)
        .push(" OFFSET ")
        .push_bind(query.page * query.page_size);
    let rows = builder
        .build_query_as::<MonsterRow>()
        .fetch_all(pool)
        .await?;

    let ids = rows.iter().map(|row| row.id.clone()).collect::<Vec<_>>();
    let mut facet_map: HashMap<String, HashMap<String, Vec<String>>> = HashMap::new();
    if !ids.is_empty() {
        let mut facets = QueryBuilder::<Sqlite>::new(
            "SELECT monster_id, facet_key, facet_value FROM monster_facets WHERE monster_id IN (",
        );
        let mut separated = facets.separated(", ");
        for id in &ids {
            separated.push_bind(id);
        }
        facets.push(") ORDER BY facet_key, facet_value");
        for (monster_id, key, value) in facets
            .build_query_as::<(String, String, String)>()
            .fetch_all(pool)
            .await?
        {
            facet_map
                .entry(monster_id)
                .or_default()
                .entry(key)
                .or_default()
                .push(value);
        }
    }

    let items = rows
        .into_iter()
        .map(|row| MonsterSummary {
            id: row.id.clone(),
            library_id: row.library_id,
            name: row.name,
            secondary_label: row.secondary_label,
            status: row.status,
            image_data_url: thumbnail_data_url(app_data_dir, row.image_path.as_deref()),
            updated_at: row.updated_at,
            created_at: row.created_at,
            row_version: row.row_version,
            facets: facet_map.remove(&row.id).unwrap_or_default(),
            favorite: row.favorite != 0,
        })
        .collect();

    Ok(MonsterPage {
        items,
        total,
        page: query.page,
        page_size: query.page_size,
    })
}

fn append_list_conditions(
    builder: &mut QueryBuilder<Sqlite>,
    query: &MonsterListQuery,
    search: &str,
) {
    if query.status != "all" {
        builder.push(" AND m.status = ").push_bind(&query.status);
    }
    if !search.is_empty() {
        builder
            .push(" AND (instr(m.sort_name, ")
            .push_bind(search)
            .push(") > 0 OR instr(mi.search_text, ")
            .push_bind(search)
            .push(") > 0)");
    }
    for (key, values) in query.facets.iter().filter(|(_, values)| !values.is_empty()) {
        builder.push(" AND EXISTS (SELECT 1 FROM monster_facets mf WHERE mf.monster_id = m.id AND mf.facet_key = ").push_bind(key).push(" AND mf.facet_value IN (");
        let mut separated = builder.separated(", ");
        for value in values {
            separated.push_bind(value);
        }
        builder.push(") )");
    }
    if query.favorite_only {
        builder.push(" AND EXISTS (SELECT 1 FROM monster_user_state musf WHERE musf.monster_id = m.id AND musf.favorite = 1)");
    }
}

#[tauri::command]
pub async fn monster_get(state: tauri::State<'_, AppState>, id: String) -> AppResult<MonsterDto> {
    let pool = state.pool().await?;
    let row = fetch_monster(&pool, &id, false).await?;
    to_dto_db(row, state.app_data_dir())
}

#[tauri::command]
pub async fn monster_create(
    state: tauri::State<'_, AppState>,
    library_id: String,
    document: Value,
    image_data_url: Option<String>,
) -> AppResult<MonsterDto> {
    create_monster(&state, library_id, document, image_data_url).await
}

async fn create_monster(
    state: &AppState,
    library_id: String,
    mut document: Value,
    image_data_url: Option<String>,
) -> AppResult<MonsterDto> {
    let pool = state.writable_pool().await?;
    let system_code = document
        .get("systemCode")
        .and_then(Value::as_str)
        .ok_or_else(invalid_document)?
        .to_owned();
    let system_module =
        ensure_library_system(state.registry(), &pool, &library_id, &system_code).await?;
    let id = Uuid::new_v4().to_string();
    let now = format_time(OffsetDateTime::now_utc())?;
    if document.get("schemaKey").is_some() || document.get("schemaVersion").is_some() {
        document["id"] = json!(id);
        document["libraryId"] = json!(library_id);
        document["status"] = json!("active");
        document["image"] = Value::Null;
        document["contentHash"] = json!("0".repeat(64));
        document["createdAt"] = json!(now);
        document["updatedAt"] = json!(now);
        document["rowVersion"] = json!(1);
        document = state.registry().migrate_to_current(document)?;
    }
    let name = validate_name(
        document
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    )?;
    document["name"] = json!(name);
    let image = image_data_url
        .as_deref()
        .map(NormalizedLibraryImage::from_data_url)
        .transpose()?;
    set_current_schema_header(&mut document, system_module.descriptor());
    set_common_fields(
        &mut document,
        &id,
        &library_id,
        &system_code,
        system_module.descriptor(),
        "active",
        1,
        &now,
        &now,
    )?;
    set_image_metadata(&mut document, &id, image.as_ref());
    document["contentHash"] = Value::String(canonical_hash(&document)?);
    validate_monster(state.registry(), &document)?;
    let projection = monster_projection::normalize_projection(system_module.project(&document)?);
    let document_json = serde_json::to_string(&document).map_err(|_| {
        AppError::internal(
            "MONSTER_SERIALIZATION_FAILED",
            "Não foi possível preparar a ficha.",
        )
    })?;
    let content_hash = document["contentHash"].as_str().unwrap_or_default();
    let name = document["name"].as_str().unwrap_or_default().to_owned();
    let sort_name = normalize_sort_name(&name);
    let image_path = image.as_ref().map(|_| monster_image_path(&id));
    let image_hash = image.as_ref().map(|image| image.sha256.as_str());
    let image_width = image.as_ref().map(|image| i64::from(image.width));
    let image_height = image.as_ref().map(|image| i64::from(image.height));
    let mut staged = image
        .as_ref()
        .map(|image| stage_monster_image(state.app_data_dir(), &id, Some(image)))
        .transpose()?;
    let mut transaction = pool.begin().await?;
    sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, image_path, thumbnail_path, image_hash, image_width, image_height, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
        .bind(&id)
        .bind(&library_id)
        .bind(&name)
        .bind(sort_name)
        .bind(document.get("schemaKey").and_then(Value::as_str).ok_or_else(invalid_document)?)
        .bind(document.get("schemaVersion").and_then(Value::as_i64).ok_or_else(invalid_document)?)
        .bind(&document_json)
        .bind(&image_path)
        .bind(image_path.as_ref().map(|path| path.replace("main.webp", "thumb.webp")))
        .bind(image_hash)
        .bind(image_width)
        .bind(image_height)
        .bind(content_hash)
        .bind(&now)
        .bind(&now)
        .execute(&mut *transaction)
        .await?;
    write_projection(&mut transaction, &id, &projection).await?;
    if let Some(change) = staged.as_mut()
        && let Err(error) = change.apply()
    {
        let _ = transaction.rollback().await;
        change.rollback();
        return Err(error);
    }
    if let Err(error) = transaction.commit().await {
        if let Some(change) = staged.as_mut() {
            change.rollback();
        }
        return Err(error.into());
    }
    if let Some(change) = staged {
        change.finish();
    }
    get_by_id(&pool, state.app_data_dir(), &id).await
}

#[tauri::command]
pub async fn portable_import_batch(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    library_id: Option<String>,
    library_name: Option<String>,
    system_code: String,
    library_image_data_url: Option<String>,
    records: Vec<PortableImportRecord>,
) -> AppResult<PortableImportBatchResult> {
    portable_import_batch_service(
        &state,
        library_id,
        library_name,
        system_code,
        library_image_data_url,
        records,
        |phase, completed, total, name| {
            let percentage = if total == 0 {
                0
            } else if phase == "preparing-images" {
                (completed * 40 / total) as u8
            } else {
                40 + (completed * 59 / total) as u8
            };
            let _ = app.emit(
                "portable-import-progress",
                PortableImportProgress {
                    phase: phase.to_owned(),
                    completed,
                    total,
                    percentage,
                    message: if phase == "preparing-images" {
                        "Preparando monstros".to_owned()
                    } else {
                        "Gravando monstros".to_owned()
                    },
                    current_monster_name: name,
                },
            );
        },
    )
    .await
}

async fn portable_import_batch_service(
    state: &AppState,
    library_id: Option<String>,
    library_name: Option<String>,
    system_code: String,
    library_image_data_url: Option<String>,
    records: Vec<PortableImportRecord>,
    mut on_progress: impl FnMut(&str, usize, usize, Option<String>),
) -> AppResult<PortableImportBatchResult> {
    if records.len() > 10_000 {
        return Err(AppError::new(
            "PACKAGE_IMPORT_FAILED",
            "A quantidade de monstros do pacote não é válida.",
        ));
    }
    if library_id.is_some() == library_name.is_some() {
        return Err(AppError::new(
            "PACKAGE_IMPORT_FAILED",
            "Informe uma biblioteca existente ou os dados de uma nova biblioteca.",
        ));
    }
    let pool = state.writable_pool().await?;
    let module = state.registry().require(&system_code).map_err(|_| {
        AppError::new(
            "PACKAGE_SYSTEM_UNAVAILABLE",
            "O módulo do sistema não está disponível.",
        )
    })?;
    let mut staged = Vec::<StagedImageChange>::new();
    let mut new_library: Option<(String, String, String, Option<NormalizedLibraryImage>)> = None;
    let library_id = if let Some(id) = library_id {
        let row =
            sqlx::query("SELECT system_code FROM libraries WHERE id = ? AND deleted_at IS NULL")
                .bind(&id)
                .fetch_optional(&pool)
                .await?;
        let Some(row) = row else {
            return Err(AppError::new(
                "LIBRARY_NOT_FOUND",
                "A biblioteca de destino não está disponível.",
            ));
        };
        let destination: String = sqlx::Row::try_get(&row, "system_code")?;
        if destination != system_code {
            return Err(AppError::new(
                "PACKAGE_TARGET_SYSTEM_MISMATCH",
                "O sistema da biblioteca de destino diverge do pacote.",
            ));
        }
        id
    } else {
        let name = validate_name(library_name.as_deref().unwrap_or_default())?;
        let image = library_image_data_url
            .as_deref()
            .map(NormalizedLibraryImage::from_data_url)
            .transpose()?;
        let id = Uuid::new_v4().to_string();
        let now = format_time(OffsetDateTime::now_utc())?;
        if let Some(image) = image.as_ref() {
            staged.push(StagedImageChange::stage(
                state.app_data_dir(),
                &id,
                Some(image),
            )?);
        }
        new_library = Some((id.clone(), name, now, image));
        id
    };

    let total = records.len();
    let mut prepared = Vec::<PreparedPortableMonster>::with_capacity(total);
    for (index, record) in records.into_iter().enumerate() {
        let mut document = record.document;
        let status = document
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if status != "active" && status != "archived" {
            for change in &mut staged {
                change.rollback();
            }
            return Err(AppError::new(
                "PACKAGE_MONSTER_INVALID",
                "O status do monstro do pacote não é exportável.",
            ));
        }
        let name = match validate_name(
            document
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        ) {
            Ok(value) => value,
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        document["name"] = json!(name);
        let id = Uuid::new_v4().to_string();
        let now = match format_time(OffsetDateTime::now_utc()) {
            Ok(value) => value,
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        let image = match record
            .image_data_url
            .as_deref()
            .map(NormalizedLibraryImage::from_data_url)
            .transpose()
        {
            Ok(value) => value,
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        document = match state.registry().migrate_to_current(document) {
            Ok(document) => document,
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        if let Err(error) = set_common_fields(
            &mut document,
            &id,
            &library_id,
            &system_code,
            module.descriptor(),
            &status,
            1,
            &now,
            &now,
        ) {
            for change in &mut staged {
                change.rollback();
            }
            return Err(error);
        }
        set_image_metadata(&mut document, &id, image.as_ref());
        let content_hash = match canonical_hash(&document) {
            Ok(value) => value,
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        document["contentHash"] = Value::String(content_hash);
        if let Err(error) = validate_monster(state.registry(), &document) {
            for change in &mut staged {
                change.rollback();
            }
            return Err(error);
        }
        let projection = match module.project(&document) {
            Ok(value) => monster_projection::normalize_projection(value),
            Err(error) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(error);
            }
        };
        let json = match serde_json::to_string(&document) {
            Ok(value) => value,
            Err(_) => {
                for change in &mut staged {
                    change.rollback();
                }
                return Err(AppError::new(
                    "PACKAGE_IMPORT_FAILED",
                    "Falha de serialização do documento importado.",
                ));
            }
        };
        let sort_name = normalize_sort_name(&name);
        if let Some(image) = image.as_ref() {
            match stage_monster_image(state.app_data_dir(), &id, Some(image)) {
                Ok(change) => staged.push(change),
                Err(error) => {
                    for change in &mut staged {
                        change.rollback();
                    }
                    return Err(error);
                }
            }
        }
        let image_path = image.as_ref().map(|_| monster_image_path(&id));
        prepared.push(PreparedPortableMonster {
            id,
            status,
            document,
            projection,
            json,
            name,
            sort_name,
            image_path,
            image,
            now,
        });
        on_progress(
            "preparing-images",
            index + 1,
            total,
            Some(prepared.last().expect("just pushed").name.clone()),
        );
    }

    let mut transaction = match pool.begin().await {
        Ok(transaction) => transaction,
        Err(error) => {
            for change in &mut staged {
                change.rollback();
            }
            return Err(error.into());
        }
    };
    if let Some((id, name, now, image)) = new_library.as_ref() {
        let path = image
            .as_ref()
            .map(|_| format!("images/libraries/{id}/cover.webp"));
        let result = sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, image_path, image_hash, image_width, image_height, crop_x, crop_y, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.5, 0.5, ?, ?)")
            .bind(id).bind(&system_code).bind(name).bind(normalize_sort_name(name)).bind(&path)
            .bind(image.as_ref().map(|item| item.sha256.as_str()))
            .bind(image.as_ref().map(|item| i64::from(item.width))).bind(image.as_ref().map(|item| i64::from(item.height)))
            .bind(now).bind(now).execute(&mut *transaction).await;
        if let Err(error) = result {
            let _ = transaction.rollback().await;
            for change in &mut staged {
                change.rollback();
            }
            return Err(error.into());
        }
    }
    for (index, item) in prepared.iter().enumerate() {
        let result = sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, image_path, thumbnail_path, image_hash, image_width, image_height, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
            .bind(&item.id).bind(&library_id).bind(&item.name).bind(&item.sort_name).bind(&item.status)
            .bind(item.document.get("schemaKey").and_then(Value::as_str).ok_or_else(invalid_document)?)
            .bind(item.document.get("schemaVersion").and_then(Value::as_i64).ok_or_else(invalid_document)?)
            .bind(&item.json).bind(&item.image_path).bind(item.image_path.as_ref().map(|path| path.replace("main.webp", "thumb.webp")))
            .bind(item.image.as_ref().map(|image| image.sha256.as_str()))
            .bind(item.image.as_ref().map(|image| i64::from(image.width))).bind(item.image.as_ref().map(|image| i64::from(image.height)))
            .bind(item.document.get("contentHash").and_then(Value::as_str).unwrap_or_default()).bind(&item.now).bind(&item.now)
            .execute(&mut *transaction).await;
        if let Err(error) = result {
            let _ = transaction.rollback().await;
            for change in &mut staged {
                change.rollback();
            }
            return Err(error.into());
        }
        if let Err(error) = write_projection(&mut transaction, &item.id, &item.projection).await {
            let _ = transaction.rollback().await;
            for change in &mut staged {
                change.rollback();
            }
            return Err(error);
        }
        on_progress(
            "importing-records",
            index + 1,
            total,
            Some(item.name.clone()),
        );
    }
    for index in 0..staged.len() {
        if let Err(error) = staged[index].apply() {
            let _ = transaction.rollback().await;
            for staged_change in &mut staged {
                staged_change.rollback();
            }
            return Err(error);
        }
    }
    if let Err(error) = transaction.commit().await {
        for change in &mut staged {
            change.rollback();
        }
        return Err(error.into());
    }
    for change in staged {
        change.finish();
    }
    let mut monsters = Vec::with_capacity(prepared.len());
    for item in prepared {
        monsters.push(get_by_id(&pool, state.app_data_dir(), &item.id).await?);
    }
    Ok(PortableImportBatchResult {
        library_id,
        monsters,
    })
}

#[tauri::command]
pub async fn monster_update(
    state: tauri::State<'_, AppState>,
    id: String,
    document: Value,
    image_data_url: Option<String>,
    remove_image: bool,
    expected_row_version: i64,
) -> AppResult<MonsterDto> {
    update_monster(
        &state,
        id,
        document,
        image_data_url,
        remove_image,
        expected_row_version,
    )
    .await
}

async fn update_monster(
    state: &AppState,
    id: String,
    mut document: Value,
    image_data_url: Option<String>,
    remove_image: bool,
    expected_row_version: i64,
) -> AppResult<MonsterDto> {
    if remove_image && image_data_url.is_some() {
        return Err(AppError::new(
            "INVALID_IMAGE_OPERATION",
            "Escolha uma imagem nova ou remova a imagem atual, mas não faça as duas ações juntas.",
        ));
    }
    let pool = state.writable_pool().await?;
    let current = fetch_monster(&pool, &id, true).await?;
    if current.row_version != expected_row_version {
        return Err(conflict());
    }
    let previous = parse_document(&current.document_json)?;
    let library_id = current.library_id.clone();
    let system_code = previous
        .get("systemCode")
        .and_then(Value::as_str)
        .ok_or_else(invalid_document)?
        .to_owned();
    if document.get("systemCode").and_then(Value::as_str) != Some(system_code.as_str()) {
        return Err(AppError::new(
            "MONSTER_SYSTEM_MISMATCH",
            "O sistema da ficha não pode ser alterado.",
        ));
    }
    let system_module =
        ensure_monster_authority(state.registry(), &pool, &id, &library_id, &previous).await?;
    document = state.registry().migrate_to_current(document)?;
    let name = validate_name(
        document
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    )?;
    document["name"] = json!(name);
    let now = format_time(OffsetDateTime::now_utc())?;
    let row_version = expected_row_version + 1;
    let status = current.status.as_str();
    if remove_image {
        document["image"] = Value::Null;
    } else if image_data_url.is_none() {
        document["image"] = previous.get("image").cloned().unwrap_or(Value::Null);
    }
    set_common_fields(
        &mut document,
        &id,
        &library_id,
        &system_code,
        system_module.descriptor(),
        status,
        row_version,
        previous
            .get("createdAt")
            .and_then(Value::as_str)
            .unwrap_or(&now),
        &now,
    )?;
    let image = image_data_url
        .as_deref()
        .map(NormalizedLibraryImage::from_data_url)
        .transpose()?;
    if image.is_some() {
        set_image_metadata(&mut document, &id, image.as_ref());
    }
    document["contentHash"] = Value::String(canonical_hash(&document)?);
    validate_monster(state.registry(), &document)?;
    let projection = monster_projection::normalize_projection(system_module.project(&document)?);
    let document_json = serde_json::to_string(&document).map_err(|_| {
        AppError::internal(
            "MONSTER_SERIALIZATION_FAILED",
            "Não foi possível preparar a ficha.",
        )
    })?;
    let content_hash = document["contentHash"].as_str().unwrap_or_default();
    let mut staged = if image.is_some() || (remove_image && current.image_path.is_some()) {
        Some(stage_monster_image(
            state.app_data_dir(),
            &id,
            image.as_ref(),
        )?)
    } else {
        None
    };
    let image_path = if remove_image {
        None
    } else if image.is_some() {
        Some(monster_image_path(&id))
    } else {
        current.image_path.clone()
    };
    let image_hash = if remove_image {
        None
    } else {
        image
            .as_ref()
            .map(|image| image.sha256.clone())
            .or_else(|| {
                current.image_path.as_ref().and_then(|_| {
                    previous
                        .get("image")
                        .and_then(|value| value.get("sha256"))
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
            })
    };
    let image_width = if remove_image {
        None
    } else {
        image
            .as_ref()
            .map(|image| i64::from(image.width))
            .or_else(|| {
                previous
                    .get("image")
                    .and_then(|value| value.get("width"))
                    .and_then(Value::as_i64)
            })
    };
    let image_height = if remove_image {
        None
    } else {
        image
            .as_ref()
            .map(|image| i64::from(image.height))
            .or_else(|| {
                previous
                    .get("image")
                    .and_then(|value| value.get("height"))
                    .and_then(Value::as_i64)
            })
    };
    if previous["schemaVersion"].as_u64().is_some_and(|version| {
        version < u64::from(system_module.descriptor().current_schema_version)
    }) {
        backup_before_document_schema_migration(
            &pool,
            state.app_data_dir(),
            previous["schemaVersion"].as_u64().unwrap_or_default() as u32,
            system_module.descriptor().current_schema_version,
        )
        .await?;
    }
    let mut transaction = pool.begin().await?;
    let updated = sqlx::query("UPDATE monsters SET name = ?, sort_name = ?, schema_key = ?, schema_version = ?, document_json = ?, image_path = ?, thumbnail_path = ?, image_hash = ?, image_width = ?, image_height = ?, content_hash = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND status <> 'trashed' AND row_version = ?")
        .bind(&name)
        .bind(normalize_sort_name(&name))
        .bind(document.get("schemaKey").and_then(Value::as_str).ok_or_else(invalid_document)?)
        .bind(document.get("schemaVersion").and_then(Value::as_i64).ok_or_else(invalid_document)?)
        .bind(document_json)
        .bind(&image_path)
        .bind(image_path.as_ref().map(|path| path.replace("main.webp", "thumb.webp")))
        .bind(image_hash)
        .bind(image_width)
        .bind(image_height)
        .bind(content_hash)
        .bind(&now)
        .bind(&id)
        .bind(expected_row_version)
        .execute(&mut *transaction)
        .await?;
    if updated.rows_affected() != 1 {
        let _ = transaction.rollback().await;
        return Err(conflict());
    }
    write_projection(&mut transaction, &id, &projection).await?;
    if let Some(change) = staged.as_mut()
        && let Err(error) = change.apply()
    {
        let _ = transaction.rollback().await;
        change.rollback();
        return Err(error);
    }
    if let Err(error) = transaction.commit().await {
        if let Some(change) = staged.as_mut() {
            change.rollback();
        }
        return Err(error.into());
    }
    if let Some(change) = staged {
        change.finish();
    }
    get_by_id(&pool, state.app_data_dir(), &id).await
}

async fn backup_before_document_schema_migration(
    pool: &sqlx::SqlitePool,
    app_data_dir: &Path,
    from_version: u32,
    to_version: u32,
) -> AppResult<PathBuf> {
    let database_dir = app_data_dir.join("data");
    let database_path = database_dir.join("library.db");
    fs::create_dir_all(&database_dir)?;
    let snapshot_name = format!(
        "library.db.backup-before-migration-v{from_version}-to-v{to_version}-{}",
        Uuid::new_v4()
    );
    let staging_path = database_dir.join(format!(".{snapshot_name}.pending"));
    let snapshot_path = database_dir.join(snapshot_name);
    fs::create_dir(&staging_path)?;

    let result = async {
        let backup_database_path = staging_path.join("library.db.sqlite");
        let escaped_path = backup_database_path.to_string_lossy().replace('\'', "''");
        sqlx::query(AssertSqlSafe(format!("VACUUM INTO '{escaped_path}'")))
            .execute(pool)
            .await?;
        if !database_path.exists() || !backup_database_path.exists() {
            return Err(AppError::internal(
                "DB_MIGRATION_BACKUP_FAILED",
                "O backup anterior à atualização do schema não foi criado.",
            ));
        }

        let source_images = app_data_dir.join("images");
        let snapshot_images = staging_path.join("images");
        copy_snapshot_tree(&source_images, &snapshot_images)?;
        verify_snapshot_images(&backup_database_path, &staging_path).await?;
        Ok(())
    }
    .await;

    if let Err(error) = result {
        if let Err(cleanup_error) = fs::remove_dir_all(&staging_path)
            && cleanup_error.kind() != std::io::ErrorKind::NotFound
        {
            log::error!(
                "Falha ao remover snapshot incompleto de migração ({}): {}",
                staging_path.display(),
                cleanup_error.kind()
            );
        }
        return Err(error);
    }

    // Publish the database and its matching image tree as one recoverable directory.
    if let Err(error) = fs::rename(&staging_path, &snapshot_path) {
        if let Err(cleanup_error) = fs::remove_dir_all(&staging_path)
            && cleanup_error.kind() != std::io::ErrorKind::NotFound
        {
            log::error!(
                "Falha ao remover snapshot não publicado de migração ({}): {}",
                staging_path.display(),
                cleanup_error.kind()
            );
        }
        return Err(error.into());
    }
    Ok(snapshot_path)
}

fn copy_snapshot_tree(source: &Path, destination: &Path) -> AppResult<()> {
    fs::create_dir_all(destination)?;
    if !source.exists() {
        return Ok(());
    }
    let metadata = fs::symlink_metadata(source)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(AppError::internal(
            "DB_MIGRATION_BACKUP_FAILED",
            "A pasta de imagens não pode ser incluída no backup do schema.",
        ));
    }

    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            return Err(AppError::internal(
                "DB_MIGRATION_BACKUP_FAILED",
                "O backup de imagens não aceita links simbólicos.",
            ));
        }
        let source_path = entry.path();
        let destination_path = destination.join(entry.file_name());
        if file_type.is_dir() {
            copy_snapshot_tree(&source_path, &destination_path)?;
        } else if file_type.is_file() {
            // Images are replaced by renaming directories, not modified in place. Hard links
            // keep a point-in-time copy without duplicating large image files on the same volume.
            if fs::hard_link(&source_path, &destination_path).is_err() {
                let mut source_file = fs::File::open(&source_path)?;
                let mut destination_file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&destination_path)?;
                std::io::copy(&mut source_file, &mut destination_file)?;
                destination_file.sync_all()?;
            }
        } else {
            return Err(AppError::internal(
                "DB_MIGRATION_BACKUP_FAILED",
                "O backup de imagens encontrou um tipo de arquivo não suportado.",
            ));
        }
    }
    Ok(())
}

async fn verify_snapshot_images(database_path: &Path, snapshot_root: &Path) -> AppResult<()> {
    let backup_pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(database_path)
                .read_only(true)
                .foreign_keys(true),
        )
        .await?;
    let result = async {
        let image_refs = sqlx::query_as::<_, (String, String)>(
            "SELECT image_path, image_hash FROM libraries WHERE image_path IS NOT NULL \
             UNION ALL SELECT image_path, image_hash FROM monsters WHERE image_path IS NOT NULL",
        )
        .fetch_all(&backup_pool)
        .await?;
        let thumbnail_refs = sqlx::query_scalar::<_, String>(
            "SELECT thumbnail_path FROM monsters WHERE thumbnail_path IS NOT NULL",
        )
        .fetch_all(&backup_pool)
        .await?;

        for (relative_path, expected_hash) in image_refs {
            let path = safe_app_path(snapshot_root, &relative_path).ok_or_else(|| {
                AppError::internal(
                    "DB_MIGRATION_BACKUP_FAILED",
                    "O banco contém um caminho de imagem inseguro para o backup.",
                )
            })?;
            let bytes = fs::read(path)?;
            let actual_hash = Sha256::digest(bytes)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>();
            if actual_hash != expected_hash {
                return Err(AppError::internal(
                    "DB_MIGRATION_BACKUP_FAILED",
                    "A imagem do snapshot não corresponde ao hash registrado no banco.",
                ));
            }
        }
        for relative_path in thumbnail_refs {
            let path = safe_app_path(snapshot_root, &relative_path).ok_or_else(|| {
                AppError::internal(
                    "DB_MIGRATION_BACKUP_FAILED",
                    "O banco contém um caminho de miniatura inseguro para o backup.",
                )
            })?;
            if !path.is_file() {
                return Err(AppError::internal(
                    "DB_MIGRATION_BACKUP_FAILED",
                    "Uma miniatura do snapshot não foi encontrada.",
                ));
            }
        }
        Ok(())
    }
    .await;
    backup_pool.close().await;
    result
}

#[tauri::command]
pub async fn monster_set_archived(
    state: tauri::State<'_, AppState>,
    id: String,
    archived: bool,
    expected_row_version: i64,
) -> AppResult<MonsterDto> {
    set_monster_archived(&state, id, archived, expected_row_version).await
}

async fn set_monster_archived(
    state: &AppState,
    id: String,
    archived: bool,
    expected_row_version: i64,
) -> AppResult<MonsterDto> {
    let pool = state.writable_pool().await?;
    let row = fetch_monster(&pool, &id, true).await?;
    if row.row_version != expected_row_version || row.status == "trashed" {
        return Err(conflict());
    }
    let status = if archived { "archived" } else { "active" };
    let previous = parse_document(&row.document_json)?;
    ensure_monster_authority(state.registry(), &pool, &id, &row.library_id, &previous).await?;
    let document = update_document_state(state.registry(), previous, status, row.row_version + 1)?;
    let now = utc_now()?;
    let archived_at = if archived { Some(now.clone()) } else { None };
    let mut transaction = pool.begin().await?;
    let update = sqlx::query("UPDATE monsters SET status = ?, archived_at = ?, document_json = ?, content_hash = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ? AND status <> 'trashed'")
        .bind(status)
        .bind(archived_at)
        .bind(serde_json::to_string(&document).map_err(|_| AppError::internal("MONSTER_SERIALIZATION_FAILED", "Não foi possível preparar a ficha."))?)
        .bind(document["contentHash"].as_str().unwrap_or_default())
        .bind(now)
        .bind(&id)
        .bind(expected_row_version)
        .execute(&mut *transaction)
        .await?;
    if update.rows_affected() != 1 {
        let _ = transaction.rollback().await;
        return Err(conflict());
    }
    transaction.commit().await?;
    get_by_id(&pool, state.app_data_dir(), &id).await
}

#[tauri::command]
pub async fn monster_move_to_trash(
    state: tauri::State<'_, AppState>,
    id: String,
    expected_row_version: i64,
) -> AppResult<()> {
    move_monster_to_trash(&state, id, expected_row_version).await
}

async fn move_monster_to_trash(
    state: &AppState,
    id: String,
    expected_row_version: i64,
) -> AppResult<()> {
    let pool = state.writable_pool().await?;
    let row = fetch_monster(&pool, &id, true).await?;
    if row.row_version != expected_row_version || row.status == "trashed" {
        return Err(conflict());
    }
    let previous_status = row.status.clone();
    let previous = parse_document(&row.document_json)?;
    ensure_monster_authority(state.registry(), &pool, &id, &row.library_id, &previous).await?;
    let document =
        update_document_state(state.registry(), previous, "trashed", row.row_version + 1)?;
    let now = OffsetDateTime::now_utc();
    let deleted_at = format_time(now)?;
    let purge_after = format_time(now + Duration::days(30))?;
    let mut transaction = pool.begin().await?;
    let result = sqlx::query("UPDATE monsters SET status = 'trashed', previous_status = ?, archived_at = NULL, deleted_at = ?, purge_after = ?, document_json = ?, content_hash = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ? AND status <> 'trashed'")
        .bind(previous_status)
        .bind(&deleted_at)
        .bind(purge_after)
        .bind(serde_json::to_string(&document).map_err(|_| AppError::internal("MONSTER_SERIALIZATION_FAILED", "Não foi possível preparar a ficha."))?)
        .bind(document["contentHash"].as_str().unwrap_or_default())
        .bind(&deleted_at)
        .bind(&id)
        .bind(expected_row_version)
        .execute(&mut *transaction)
        .await?;
    if result.rows_affected() != 1 {
        let _ = transaction.rollback().await;
        return Err(conflict());
    }
    transaction.commit().await?;
    Ok(())
}

#[tauri::command]
pub async fn monster_restore(state: tauri::State<'_, AppState>, id: String) -> AppResult<()> {
    restore_monster(&state, id).await
}

async fn restore_monster(state: &AppState, id: String) -> AppResult<()> {
    let pool = state.writable_pool().await?;
    let row = fetch_monster(&pool, &id, true).await?;
    if row.status != "trashed" {
        return Err(not_found());
    }
    let now = OffsetDateTime::now_utc();
    let now_text = format_time(now)?;
    let purge_after = parse_time(row.purge_after.as_deref()).ok_or_else(not_found)?;
    if purge_after <= now {
        return Err(AppError::new(
            "MONSTER_PURGE_EXPIRED",
            "O prazo de restauração deste monstro terminou.",
        ));
    }
    let status = row.previous_status.as_deref().unwrap_or("active");
    let previous = parse_document(&row.document_json)?;
    ensure_monster_authority(state.registry(), &pool, &id, &row.library_id, &previous).await?;
    let document = update_document_state(state.registry(), previous, status, row.row_version + 1)?;
    let archived_at = if status == "archived" {
        Some(now_text.clone())
    } else {
        None
    };
    let result = sqlx::query("UPDATE monsters SET status = ?, previous_status = NULL, archived_at = ?, deleted_at = NULL, purge_after = NULL, document_json = ?, content_hash = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND status = 'trashed' AND row_version = ? AND purge_after > ?")
        .bind(status)
        .bind(archived_at)
        .bind(serde_json::to_string(&document).map_err(|_| AppError::internal("MONSTER_SERIALIZATION_FAILED", "Não foi possível preparar a ficha."))?)
        .bind(document["contentHash"].as_str().unwrap_or_default())
        .bind(&now_text)
        .bind(&id)
        .bind(row.row_version)
        .bind(&now_text)
        .execute(&pool)
        .await?;
    if result.rows_affected() != 1 {
        return Err(conflict());
    }
    Ok(())
}

#[tauri::command]
pub async fn monster_delete_permanently(
    state: tauri::State<'_, AppState>,
    id: String,
    confirmation_name: String,
) -> AppResult<()> {
    delete_monster_permanently(&state, id, confirmation_name).await
}

async fn delete_monster_permanently(
    state: &AppState,
    id: String,
    confirmation_name: String,
) -> AppResult<()> {
    let pool = state.writable_pool().await?;
    let row = fetch_monster(&pool, &id, true).await?;
    if row.status != "trashed" {
        return Err(AppError::new(
            "MONSTER_MUST_BE_TRASHED",
            "Envie o monstro à lixeira antes de excluí-lo definitivamente.",
        ));
    }
    let document = parse_document(&row.document_json)?;
    ensure_monster_authority(state.registry(), &pool, &id, &row.library_id, &document).await?;
    let name = row.name.clone();
    if confirmation_name != name {
        return Err(AppError::new(
            "CONFIRMATION_NAME_MISMATCH",
            "Digite o nome exato do monstro para confirmar a exclusão.",
        ));
    }
    let mut transaction = pool.begin().await?;
    let result = sqlx::query("DELETE FROM monsters WHERE id = ? AND status = 'trashed'")
        .bind(&id)
        .execute(&mut *transaction)
        .await?;
    if result.rows_affected() != 1 {
        let _ = transaction.rollback().await;
        return Err(not_found());
    }
    transaction.commit().await?;
    cleanup_or_enqueue(&pool, state.app_data_dir(), &monster_directory_path(&id)).await
}

async fn fetch_monster(
    pool: &SqlitePool,
    id: &str,
    include_trashed: bool,
) -> AppResult<MonsterDbRow> {
    let trashed_clause = if include_trashed {
        ""
    } else {
        " AND m.status <> 'trashed'"
    };
    let query = format!(
        "SELECT m.library_id, m.name, m.status, m.previous_status, m.document_json, m.image_path, m.purge_after, m.row_version FROM monsters m JOIN libraries l ON l.id = m.library_id WHERE m.id = ? AND l.deleted_at IS NULL{trashed_clause}"
    );
    sqlx::query_as::<_, MonsterDbRow>(AssertSqlSafe(query.as_str()))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(not_found)
}

#[derive(FromRow)]
struct MonsterDbRow {
    library_id: String,
    name: String,
    status: String,
    previous_status: Option<String>,
    document_json: String,
    image_path: Option<String>,
    purge_after: Option<String>,
    row_version: i64,
}

async fn get_by_id(pool: &SqlitePool, app_data_dir: &Path, id: &str) -> AppResult<MonsterDto> {
    let row = fetch_monster(pool, id, false).await?;
    to_dto_db(row, app_data_dir)
}

fn parse_document(serialized: &str) -> AppResult<Value> {
    serde_json::from_str(serialized).map_err(|_| {
        AppError::internal(
            "MONSTER_DOCUMENT_CORRUPT",
            "O documento salvo desta ficha está inválido.",
        )
    })
}

#[allow(clippy::too_many_arguments)] // Agrupa campos administrativos usados pelos três fluxos de gravação.
fn set_common_fields(
    document: &mut Value,
    id: &str,
    library_id: &str,
    system_code: &str,
    descriptor: &crate::systems::SystemDescriptor,
    status: &str,
    row_version: i64,
    created_at: &str,
    updated_at: &str,
) -> AppResult<()> {
    validate_schema_header(document, descriptor)?;
    let object = document.as_object_mut().ok_or_else(|| {
        AppError::new(
            "MONSTER_DOCUMENT_INVALID",
            "A ficha deve ser um objeto JSON.",
        )
    })?;
    object.insert("id".into(), json!(id));
    object.insert("libraryId".into(), json!(library_id));
    object.insert("systemCode".into(), json!(system_code));
    object.insert("status".into(), json!(status));
    object.insert("createdAt".into(), json!(created_at));
    object.insert("updatedAt".into(), json!(updated_at));
    object.insert("rowVersion".into(), json!(row_version));
    Ok(())
}

fn set_current_schema_header(document: &mut Value, descriptor: &crate::systems::SystemDescriptor) {
    document["schemaKey"] = json!(descriptor.schema_key);
    document["schemaVersion"] = json!(descriptor.current_schema_version);
}

fn validate_schema_header(
    document: &Value,
    descriptor: &crate::systems::SystemDescriptor,
) -> AppResult<()> {
    let schema_key = document.get("schemaKey").and_then(Value::as_str);
    let schema_version = document
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .and_then(|version| u32::try_from(version).ok());
    if schema_key != Some(descriptor.schema_key)
        || !schema_version
            .is_some_and(|version| descriptor.supported_schema_versions.contains(&version))
    {
        return Err(AppError::new(
            "MONSTER_SCHEMA_INVALID",
            "O cabeçalho schemaKey/schemaVersion não corresponde a uma versão suportada do documento.",
        ));
    }
    Ok(())
}

fn set_image_metadata(document: &mut Value, id: &str, image: Option<&NormalizedLibraryImage>) {
    if image.is_none() {
        document["image"] = Value::Null;
    } else if let Some(image) = image {
        document["image"] = json!({
            "path": monster_image_path(id), "mediaType": "image/webp", "width": image.width,
            "height": image.height, "sha256": image.sha256,
        });
    }
}

fn update_document_state(
    registry: &crate::systems::SystemRegistry,
    mut document: Value,
    status: &str,
    row_version: i64,
) -> AppResult<Value> {
    let now = format_time(OffsetDateTime::now_utc())?;
    document["status"] = json!(status);
    document["updatedAt"] = json!(now);
    document["rowVersion"] = json!(row_version);
    document["contentHash"] = json!(canonical_hash(&document)?);
    validate_monster(registry, &document)?;
    Ok(document)
}

async fn ensure_library_system(
    registry: &crate::systems::SystemRegistry,
    pool: &SqlitePool,
    id: &str,
    expected: &str,
) -> AppResult<&'static dyn MonsterSystemModule> {
    let system: Option<(String, i64)> = sqlx::query_as(
        "SELECT l.system_code, COALESCE(s.enabled, 0) FROM libraries l LEFT JOIN systems s ON s.code = l.system_code WHERE l.id = ? AND l.deleted_at IS NULL",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    let (actual, enabled) = match system {
        Some(system) => system,
        None => {
            return Err(AppError::new(
                "LIBRARY_NOT_FOUND",
                "Biblioteca nao encontrada ou na lixeira.",
            ));
        }
    };
    if enabled != 1 {
        return Err(AppError::new(
            "SYSTEM_NOT_INSTALLED",
            "Sistema desta biblioteca indisponivel nesta instalacao.",
        ));
    }
    if actual != expected {
        return Err(AppError::new(
            "MONSTER_SYSTEM_MISMATCH",
            "O sistema da ficha precisa corresponder ao sistema da biblioteca.",
        ));
    }
    registry.require(&actual)
}

async fn ensure_monster_authority(
    registry: &crate::systems::SystemRegistry,
    pool: &SqlitePool,
    monster_id: &str,
    library_id: &str,
    document: &Value,
) -> AppResult<&'static dyn MonsterSystemModule> {
    if document.get("id").and_then(Value::as_str) != Some(monster_id)
        || document.get("libraryId").and_then(Value::as_str) != Some(library_id)
    {
        return Err(AppError::new(
            "MONSTER_SYSTEM_MISMATCH",
            "A identidade da ficha nao corresponde ao registro armazenado.",
        ));
    }
    let system_code = document
        .get("systemCode")
        .and_then(Value::as_str)
        .ok_or_else(invalid_document)?;
    ensure_library_system(registry, pool, library_id, system_code).await
}

fn invalid_document() -> AppError {
    AppError::new(
        "MONSTER_DOCUMENT_INVALID",
        "A ficha contém dados incompatíveis com o contrato do sistema selecionado.",
    )
}

fn validate_name(value: &str) -> AppResult<String> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::new(
            "MONSTER_NAME_INVALID",
            "O nome deve ter de 1 a 120 caracteres.",
        ));
    }
    Ok(name.to_owned())
}

fn normalize_sort_name(name: &str) -> String {
    name.trim()
        .nfd()
        .filter(|character| !is_combining_mark(*character))
        .flat_map(char::to_lowercase)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn stage_monster_image(
    app_data_dir: &Path,
    id: &str,
    image: Option<&NormalizedLibraryImage>,
) -> AppResult<StagedImageChange> {
    StagedImageChange::stage_at(
        app_data_dir,
        &monster_directory_path(id),
        "main.webp",
        "thumb.webp",
        image,
    )
}

fn monster_image_path(id: &str) -> String {
    format!("{}/main.webp", monster_directory_path(id))
}

fn monster_directory_path(id: &str) -> String {
    format!("images/monsters/{id}")
}

fn thumbnail_data_url(app_data_dir: &Path, image_path: Option<&str>) -> Option<String> {
    let relative = image_path?
        .strip_suffix("main.webp")
        .map(|prefix| format!("{prefix}thumb.webp"))?;
    let path = safe_app_path(app_data_dir, &relative)?;
    fs::read(path)
        .ok()
        .map(|bytes| format!("data:image/webp;base64,{}", STANDARD.encode(bytes)))
}

fn main_image_data_url(app_data_dir: &Path, image_path: Option<&str>) -> Option<String> {
    let path = safe_app_path(app_data_dir, image_path?)?;
    fs::read(path)
        .ok()
        .map(|bytes| format!("data:image/webp;base64,{}", STANDARD.encode(bytes)))
}

fn safe_app_path(root: &Path, relative: &str) -> Option<PathBuf> {
    let path = Path::new(relative);
    if path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return None;
    }
    Some(root.join(path))
}

async fn cleanup_or_enqueue(
    pool: &SqlitePool,
    app_data_dir: &Path,
    relative: &str,
) -> AppResult<()> {
    let path = safe_app_path(app_data_dir, relative).ok_or_else(|| {
        AppError::internal(
            "UNSAFE_STORAGE_PATH",
            "O caminho local do monstro não é válido.",
        )
    })?;
    if !path.exists() {
        return Ok(());
    }
    if let Err(error) = fs::remove_dir_all(&path) {
        log::warn!("Limpeza da imagem do monstro adiada ({})", error.kind());
        sqlx::query(
            "INSERT OR IGNORE INTO file_cleanup_tasks (relative_path, created_at) VALUES (?, ?)",
        )
        .bind(relative)
        .bind(utc_now()?)
        .execute(pool)
        .await?;
    }
    Ok(())
}

fn to_dto_db(row: MonsterDbRow, app_data_dir: &Path) -> AppResult<MonsterDto> {
    let image_data_url = main_image_data_url(app_data_dir, row.image_path.as_deref());
    Ok(MonsterDto {
        document: parse_document(&row.document_json)?,
        image_data_url,
    })
}

fn format_time(value: OffsetDateTime) -> AppResult<String> {
    let format = time::format_description::parse(
        "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z",
    )
    .map_err(|_| {
        AppError::internal(
            "DATETIME_FORMAT_FAILED",
            "O formato de data UTC não pôde ser preparado.",
        )
    })?;
    value.format(&format).map_err(|_| {
        AppError::internal(
            "DATETIME_FORMAT_FAILED",
            "Não foi possível gerar o horário UTC.",
        )
    })
}

fn parse_time(value: Option<&str>) -> Option<OffsetDateTime> {
    value.and_then(|value| OffsetDateTime::parse(value, &Rfc3339).ok())
}

fn conflict() -> AppError {
    AppError::new(
        "CONFLICT_ROW_VERSION",
        "A ficha foi alterada em outra operação. Recarregue os dados e tente novamente.",
    )
}
fn not_found() -> AppError {
    AppError::new(
        "MONSTER_NOT_FOUND",
        "O monstro não foi encontrado ou está indisponível.",
    )
}

#[cfg(test)]
mod tests {
    use std::{io::Cursor, path::Path};

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use image::{DynamicImage, ImageFormat};
    use serde_json::Value;
    use sqlx::{
        SqlitePool,
        sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    };
    use time::OffsetDateTime;

    use super::{
        MonsterExportReferenceQuery, MonsterListQuery, format_time,
        list_monster_export_reference_page, list_monster_page, validate_monster_list_query,
    };
    use crate::monster_validation::validate_monster as validate_with_registry;

    fn validate_monster(document: &Value) -> crate::error::AppResult<()> {
        validate_with_registry(crate::system_registry::registry(), document)
    }

    #[path = "../../../../tests/fixtures/systems/fixture_system/native/mod.rs"]
    mod fixture_native;

    struct TestDataDir(std::path::PathBuf);

    impl TestDataDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("bmd-fase9-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDataDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn versioned_migration_backups(data_dir: &Path) -> Vec<std::path::PathBuf> {
        std::fs::read_dir(data_dir.join("data"))
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("library.db.backup-before-migration-v"))
            })
            .collect()
    }

    fn image_data_url() -> String {
        let mut png = Cursor::new(Vec::new());
        DynamicImage::new_rgba8(24, 16)
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();
        format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        )
    }

    #[tokio::test]
    async fn fabula_ultima_uses_generic_sqlite_crud_and_never_writes_profiles() {
        let data_dir = TestDataDir::new();
        let state = crate::database::AppState::new(data_dir.0.clone());
        let pool = state.pool().await.unwrap();
        let library_id = "70000000-0000-4000-8000-000000000013";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fabula_ultima', 'Biblioteca FU teste', 'biblioteca fu teste', '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')")
            .bind(library_id).execute(&pool).await.unwrap();
        let mut draft: Value = serde_json::from_str(include_str!(
            "../../systems/fabula_ultima/fixtures/valid-monster.json"
        ))
        .unwrap();
        draft["name"] = serde_json::json!("Registro FU ciclo CRUD");
        let created = super::create_monster(&state, library_id.to_owned(), draft, None)
            .await
            .unwrap();
        let id = created.document["id"].as_str().unwrap().to_owned();
        assert_eq!(created.document["systemCode"], "fabula_ultima");
        assert!(created.document.get("profiles").is_none());
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM monster_profiles WHERE monster_id = ?"
            )
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_index WHERE monster_id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_facets WHERE monster_id = ? AND facet_key IN ('species','rank','affinity')").bind(&id).fetch_one(&pool).await.unwrap(), 4);

        let mut edited = created.document.clone();
        edited["name"] = serde_json::json!("Registro FU editado");
        edited["powers"] = serde_json::json!([{
            "name": "Sentinela Arcana",
            "text": "Sua guarda reverbera contra o próximo agressor.",
            "budgetCost": 2
        }]);
        let updated = super::update_monster(
            &state,
            id.clone(),
            edited,
            None,
            false,
            created.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(updated.document["name"], "Registro FU editado");
        for search in ["Sentinela Arcana", "guarda reverbera"] {
            let page = super::list_monster_page(
                &pool,
                &data_dir.0,
                &super::MonsterListQuery {
                    library_id: library_id.to_owned(),
                    status: "active".into(),
                    search: search.into(),
                    facets: Default::default(),
                    favorite_only: false,
                    sort_direction: "asc".into(),
                    page: 0,
                    page_size: 100,
                },
            )
            .await
            .unwrap();
            assert_eq!(page.total, 1, "structured power search failed for {search}");
            assert_eq!(page.items[0].id, id);
        }
        let archived = super::set_monster_archived(
            &state,
            id.clone(),
            true,
            updated.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(archived.document["status"], "archived");
        super::move_monster_to_trash(
            &state,
            id.clone(),
            archived.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        super::restore_monster(&state, id.clone()).await.unwrap();
        let restored = super::get_by_id(&pool, &data_dir.0, &id).await.unwrap();
        assert_eq!(restored.document["status"], "archived");
        let active = super::set_monster_archived(
            &state,
            id.clone(),
            false,
            restored.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        super::move_monster_to_trash(
            &state,
            id.clone(),
            active.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        super::delete_monster_permanently(&state, id.clone(), "Registro FU editado".to_owned())
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monsters WHERE id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_index WHERE monster_id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM monster_facets WHERE monster_id = ?"
            )
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap(),
            0
        );
    }

    #[tokio::test]
    async fn fultimator_orc_hero_payload_survives_native_sqlite_create_and_reload() {
        let data_dir = TestDataDir::new();
        let state = crate::database::AppState::new(data_dir.0.clone());
        let pool = state.pool().await.unwrap();
        let library_id = "70000000-0000-4000-8000-000000000014";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fabula_ultima', 'Biblioteca Orc Hero', 'biblioteca orc hero', '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')")
            .bind(library_id).execute(&pool).await.unwrap();

        let mut document: Value = serde_json::from_str(include_str!(
            "../../systems/fabula_ultima/fixtures/valid-monster.json"
        ))
        .unwrap();
        let expected: Value = serde_json::from_str(include_str!(
            "../../systems/fabula_ultima/fixtures/orc-hero-expected.json"
        ))
        .unwrap();
        for (key, value) in expected.as_object().unwrap() {
            document[key] = value.clone();
        }

        let created = super::create_monster(&state, library_id.to_owned(), document, None)
            .await
            .unwrap();
        let id = created.document["id"].as_str().unwrap().to_owned();
        let reloaded = super::get_by_id(&pool, &data_dir.0, &id).await.unwrap();
        assert_eq!(reloaded.document["actions"], expected["actions"]);
        assert_eq!(reloaded.document["attacks"], expected["attacks"]);
        assert_eq!(reloaded.document["equipment"], expected["equipment"]);
        assert_eq!(
            reloaded.document["sourceMetadata"],
            expected["sourceMetadata"]
        );
        assert_eq!(reloaded.document["rowVersion"], 1);

        let stored_json: String =
            sqlx::query_scalar("SELECT document_json FROM monsters WHERE id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap();
        let stored: Value = serde_json::from_str(&stored_json).unwrap();
        let serialized = serde_json::to_string(&stored).unwrap();
        for forbidden in [
            "8R9QeJwrGwVgJDRZeYw3",
            "m75NPXeazlbcdTlGCPm4QwDBC0X2",
            "KG",
            "publishedAt",
            "published",
            "searchString",
            "imgurl",
        ] {
            assert!(
                !serialized.contains(forbidden),
                "persisted document leaked {forbidden}"
            );
        }
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monsters WHERE id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
    }

    async fn restored_documents(path: &Path) -> Vec<(String, String)> {
        let database_path = if path.is_dir() {
            path.join("library.db.sqlite")
        } else {
            path.to_owned()
        };
        let backup = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(&database_path)
                    .read_only(true)
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        let documents = sqlx::query_as::<_, (String, String)>(
            "SELECT id, document_json FROM monsters ORDER BY id",
        )
        .fetch_all(&backup)
        .await
        .unwrap();
        backup.close().await;
        documents
    }

    fn snapshot_image_path(snapshot: &Path, relative_path: &str) -> std::path::PathBuf {
        snapshot.join(relative_path)
    }

    #[tokio::test]
    async fn injected_fixture_uses_real_create_update_lifecycle_import_and_list_without_profiles() {
        let data_dir = TestDataDir::new();
        let state = crate::database::AppState::with_registry(
            data_dir.0.clone(),
            fixture_native::registry(),
        );
        let pool = state.pool().await.unwrap();
        assert!(
            crate::system_registry::registry()
                .get("fixture_system")
                .is_none()
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM systems WHERE code = 'fixture_system' AND enabled = 1"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            1,
            "AppState startup must synchronize the injected registry"
        );

        let library_id = "70000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fixture_system', 'Fixture Library', 'fixture library', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();
        let stale_backup_path = data_dir.0.join("data/library.db.backup-before-migration");
        sqlx::query("VACUUM INTO ?")
            .bind(stale_backup_path.to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        let valid_stale_backup_documents = restored_documents(&stale_backup_path).await;
        assert!(valid_stale_backup_documents.is_empty());

        let created = super::create_monster(
            &state,
            library_id.to_owned(),
            serde_json::json!({"systemCode":"fixture_system", "schemaKey":"fixture_system.monster", "schemaVersion":1, "name":"Criatura de Teste", "rating":7, "notes":"texto", "tags":["alpha"]}),
            Some(image_data_url()),
        )
        .await
        .unwrap();
        assert_eq!(created.document["schemaVersion"], 2);
        assert_eq!(created.document["migrationMarker"], "migrated-v1-to-v2");
        assert!(created.document.get("profiles").is_none());
        let image_relative_path = created.document["image"]["path"].as_str().unwrap();
        let thumbnail_relative_path = image_relative_path.replace("main.webp", "thumb.webp");
        let original_main_image = std::fs::read(data_dir.0.join(image_relative_path)).unwrap();
        let original_thumbnail = std::fs::read(data_dir.0.join(&thumbnail_relative_path)).unwrap();
        let before_rejected_create: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM monsters WHERE library_id = ?")
                .bind(library_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        let rejected = super::create_monster(
            &state,
            library_id.to_owned(),
            serde_json::json!({"systemCode":"fixture_system", "schemaKey":"fixture_system.monster", "schemaVersion":1, "name":"Falha de Migração", "rating":101, "notes":"não deve persistir", "tags":["alpha"]}),
            None,
        ).await.unwrap_err();
        assert_eq!(rejected.code, "MONSTER_SCHEMA_INVALID");
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monsters WHERE library_id = ?")
                .bind(library_id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            before_rejected_create,
            "failed migration/validation must leave SQL data untouched"
        );
        let (saved, sql_schema_version): (String, i64) =
            sqlx::query_as("SELECT document_json, schema_version FROM monsters WHERE id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        let saved: Value = serde_json::from_str(&saved).unwrap();
        assert_eq!(sql_schema_version, 2);
        assert_eq!(
            saved["schemaVersion"], 2,
            "SQL header must match document_json after migration"
        );
        assert_eq!(saved["migrationMarker"], "migrated-v1-to-v2");
        assert!(saved.get("profiles").is_none());
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_index WHERE monster_id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_facets WHERE monster_id = ? AND facet_key = 'tag' AND facet_value = 'alpha'")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );

        let mut request = super::MonsterListQuery {
            library_id: library_id.to_owned(),
            status: "all".to_owned(),
            search: String::new(),
            facets: [("tag".to_owned(), vec!["alpha".to_owned()])].into(),
            favorite_only: false,
            sort_direction: "asc".to_owned(),
            page: 0,
            page_size: 100,
        };
        let page = list_monster_page(&pool, &data_dir.0, &request)
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].name, "Criatura de Teste");
        request.facets.clear();
        request.search = "alpha".into();
        assert_eq!(
            list_monster_page(&pool, &data_dir.0, &request)
                .await
                .unwrap()
                .total,
            1
        );

        // Older persisted documents remain at their declared version during projection repair.
        // A normal edit is the explicit path that migrates and writes the new version.
        let mut legacy = saved.clone();
        legacy.as_object_mut().unwrap().remove("migrationMarker");
        legacy["schemaVersion"] = serde_json::json!(1);
        sqlx::query("UPDATE monsters SET schema_version = 1, document_json = ? WHERE id = ?")
            .bind(legacy.to_string())
            .bind(created.document["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM monster_index WHERE monster_id = ?")
            .bind(created.document["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM monster_facets WHERE monster_id = ?")
            .bind(created.document["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();
        assert!(
            crate::monster_projection::retry(&pool, state.registry())
                .await
                .unwrap()
        );
        let archived_legacy = super::set_monster_archived(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            true,
            1,
        )
        .await
        .unwrap();
        assert_eq!(archived_legacy.document["schemaVersion"], 1);
        let active_legacy = super::set_monster_archived(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            false,
            archived_legacy.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(active_legacy.document["schemaVersion"], 1);
        super::move_monster_to_trash(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            active_legacy.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        super::restore_monster(&state, created.document["id"].as_str().unwrap().to_owned())
            .await
            .unwrap();
        let restored_legacy =
            super::get_by_id(&pool, &data_dir.0, created.document["id"].as_str().unwrap())
                .await
                .unwrap();
        assert_eq!(restored_legacy.document["status"], "active");
        assert_eq!(restored_legacy.document["schemaVersion"], 1);
        let migration_row_version = restored_legacy.document["rowVersion"].as_i64().unwrap();
        let (preserved_json, preserved_version): (String, i64) =
            sqlx::query_as("SELECT document_json, schema_version FROM monsters WHERE id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        let preserved: Value = serde_json::from_str(&preserved_json).unwrap();
        assert_eq!(preserved_version, 1);
        assert_eq!(preserved["schemaVersion"], 1);
        assert!(preserved.get("migrationMarker").is_none());
        std::fs::write(data_dir.0.join(image_relative_path), b"tampered image").unwrap();
        let mut image_backup_failure_edit = preserved.clone();
        image_backup_failure_edit["notes"] = serde_json::json!("backup hash mismatch");
        let image_backup_failure = super::update_monster(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            image_backup_failure_edit,
            None,
            false,
            migration_row_version,
        )
        .await
        .unwrap_err();
        assert_eq!(image_backup_failure.code, "DB_MIGRATION_BACKUP_FAILED");
        assert!(versioned_migration_backups(&data_dir.0).is_empty());
        std::fs::write(data_dir.0.join(image_relative_path), &original_main_image).unwrap();
        let persisted_version: i64 =
            sqlx::query_scalar("SELECT schema_version FROM monsters WHERE id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            persisted_version, 1,
            "failed snapshot must not migrate SQL data"
        );
        let expected_before_first_migration: Vec<(String, String)> =
            sqlx::query_as("SELECT id, document_json FROM monsters ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
        sqlx::query("CREATE TRIGGER fail_fixture_projection_update BEFORE UPDATE ON monster_index BEGIN SELECT RAISE(ABORT, 'forced projection failure'); END")
            .execute(&pool).await.unwrap();
        let mut rejected_edit = preserved.clone();
        rejected_edit["notes"] = serde_json::json!("não deve persistir");
        assert!(
            super::update_monster(
                &state,
                created.document["id"].as_str().unwrap().to_owned(),
                rejected_edit,
                None,
                false,
                migration_row_version
            )
            .await
            .is_err()
        );
        let (rolled_back_json, rolled_back_version): (String, i64) =
            sqlx::query_as("SELECT document_json, schema_version FROM monsters WHERE id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        let rolled_back: Value = serde_json::from_str(&rolled_back_json).unwrap();
        assert_eq!(
            rolled_back_version, 1,
            "failed SQL projection write must roll back schema header"
        );
        assert_eq!(rolled_back["schemaVersion"], 1);
        assert_eq!(rolled_back["notes"], preserved["notes"]);
        assert!(rolled_back.get("migrationMarker").is_none());
        let first_failed_migration_backups = versioned_migration_backups(&data_dir.0);
        assert_eq!(first_failed_migration_backups.len(), 1);
        assert_eq!(
            restored_documents(&first_failed_migration_backups[0]).await,
            expected_before_first_migration,
            "snapshot from a failed update must still be a restorable full database image"
        );
        assert_eq!(
            restored_documents(&stale_backup_path).await,
            valid_stale_backup_documents,
            "valid preexisting snapshot must remain unchanged"
        );
        sqlx::query("DROP TRIGGER fail_fixture_projection_update")
            .execute(&pool)
            .await
            .unwrap();

        let mut explicit_edit = preserved;
        explicit_edit["notes"] = serde_json::json!("migração explícita");
        let migrated = super::update_monster(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            explicit_edit,
            None,
            true,
            migration_row_version,
        )
        .await
        .unwrap();
        assert_eq!(migrated.document["schemaVersion"], 2);
        assert_eq!(migrated.document["migrationMarker"], "migrated-v1-to-v2");
        assert!(migrated.document["image"].is_null());
        assert!(!data_dir.0.join(image_relative_path).exists());
        let sql_header: i64 =
            sqlx::query_scalar("SELECT schema_version FROM monsters WHERE id = ?")
                .bind(created.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            sql_header,
            migrated.document["schemaVersion"].as_i64().unwrap()
        );
        let first_successful_migration_backups = versioned_migration_backups(&data_dir.0);
        assert_eq!(first_successful_migration_backups.len(), 2);
        for backup in &first_successful_migration_backups {
            assert_eq!(
                restored_documents(backup).await,
                expected_before_first_migration,
                "each versioned snapshot must restore every document from its own pre-migration state"
            );
            assert_eq!(
                std::fs::read(snapshot_image_path(backup, image_relative_path)).unwrap(),
                original_main_image,
                "database snapshots must retain image bytes removed by a migration update"
            );
            assert_eq!(
                std::fs::read(snapshot_image_path(backup, &thumbnail_relative_path)).unwrap(),
                original_thumbnail,
                "database snapshots must retain thumbnail bytes removed by a migration update"
            );
            // Exercise the documented recovery step: restore the retained assets beside
            // the restored database, where its document paths resolve again.
            let restored_main_path = data_dir.0.join(image_relative_path);
            let restored_thumbnail_path = data_dir.0.join(&thumbnail_relative_path);
            std::fs::create_dir_all(restored_main_path.parent().unwrap()).unwrap();
            std::fs::copy(
                snapshot_image_path(backup, image_relative_path),
                &restored_main_path,
            )
            .unwrap();
            std::fs::copy(
                snapshot_image_path(backup, &thumbnail_relative_path),
                &restored_thumbnail_path,
            )
            .unwrap();
            assert_eq!(
                std::fs::read(restored_main_path).unwrap(),
                original_main_image
            );
            assert_eq!(
                std::fs::read(restored_thumbnail_path).unwrap(),
                original_thumbnail
            );
        }
        assert_eq!(
            restored_documents(&stale_backup_path).await,
            valid_stale_backup_documents,
            "later snapshot must not overwrite a valid older snapshot"
        );

        let second = super::create_monster(
            &state,
            library_id.to_owned(),
            serde_json::json!({"systemCode":"fixture_system", "schemaKey":"fixture_system.monster", "schemaVersion":1, "name":"Segunda Ficha", "rating":6, "notes":"v1 before second migration", "tags":["beta"]}),
            None,
        ).await.unwrap();
        assert_eq!(second.document["schemaVersion"], 2);
        let mut second_legacy = second.document.clone();
        second_legacy
            .as_object_mut()
            .unwrap()
            .remove("migrationMarker");
        second_legacy["schemaVersion"] = serde_json::json!(1);
        sqlx::query("UPDATE monsters SET schema_version = 1, document_json = ? WHERE id = ?")
            .bind(second_legacy.to_string())
            .bind(second.document["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();
        let expected_before_second_migration: Vec<(String, String)> =
            sqlx::query_as("SELECT id, document_json FROM monsters ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(expected_before_second_migration.len(), 2);
        let second_migrated = super::update_monster(
            &state,
            second.document["id"].as_str().unwrap().to_owned(),
            second_legacy,
            None,
            false,
            1,
        )
        .await
        .unwrap();
        assert_eq!(second_migrated.document["schemaVersion"], 2);
        let all_backups = versioned_migration_backups(&data_dir.0);
        assert_eq!(
            all_backups.len(),
            3,
            "second migration adds a new snapshot without replacing earlier ones"
        );
        let mut restored_intermediate_state = false;
        for backup in &all_backups {
            if restored_documents(backup).await == expected_before_second_migration {
                restored_intermediate_state = true;
                break;
            }
        }
        assert!(
            restored_intermediate_state,
            "a versioned snapshot must restore the complete intermediate state, including documents changed or created since the prior backup"
        );
        assert_eq!(
            restored_documents(&stale_backup_path).await,
            valid_stale_backup_documents,
            "second migration must preserve the original valid snapshot"
        );

        let mut changed = migrated.document.clone();
        changed["rating"] = serde_json::json!(8);
        changed["notes"] = serde_json::json!("texto atualizado");
        changed["tags"] = serde_json::json!(["beta"]);
        let updated = super::update_monster(
            &state,
            created.document["id"].as_str().unwrap().to_owned(),
            changed,
            None,
            false,
            migrated.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        assert!(updated.document.get("profiles").is_none());
        assert_eq!(updated.document["rating"], 8);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monster_facets WHERE monster_id = ? AND facet_key = 'tag' AND facet_value = 'beta'")
                .bind(updated.document["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        let archived = super::set_monster_archived(
            &state,
            updated.document["id"].as_str().unwrap().to_owned(),
            true,
            updated.document["rowVersion"].as_i64().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(archived.document["status"], "archived");
        assert!(archived.document.get("profiles").is_none());

        let valid_batch_document: Value = serde_json::from_str(include_str!(
            "../../tests/fixtures/systems/fixture_system/fixtures/portable-import-document.json"
        ))
        .unwrap();
        let mut invalid_batch_document = valid_batch_document.clone();
        invalid_batch_document["rating"] = serde_json::json!(101);
        let before_failed_batch: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM monsters WHERE library_id = ?")
                .bind(library_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        let mut failed_batch_progress = Vec::new();
        let batch_error = super::portable_import_batch_service(
            &state,
            Some(library_id.to_owned()),
            None,
            "fixture_system".to_owned(),
            None,
            vec![
                super::PortableImportRecord {
                    document: valid_batch_document.clone(),
                    image_data_url: None,
                },
                super::PortableImportRecord {
                    document: invalid_batch_document,
                    image_data_url: None,
                },
            ],
            |phase, completed, total, _| {
                failed_batch_progress.push((phase.to_owned(), completed, total));
            },
        )
        .await
        .unwrap_err();
        assert_eq!(batch_error.code, "MONSTER_SCHEMA_INVALID");
        assert_eq!(
            failed_batch_progress,
            [("preparing-images".to_owned(), 1, 2)]
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM monsters WHERE library_id = ?")
                .bind(library_id)
                .fetch_one(&pool)
                .await
                .unwrap(),
            before_failed_batch,
            "a failed batch must not partially commit a prior successful v1-to-v2 migration"
        );

        let mut successful_batch_progress = Vec::new();
        let imported = super::portable_import_batch_service(
            &state,
            Some(library_id.to_owned()),
            None,
            "fixture_system".to_owned(),
            None,
            vec![super::PortableImportRecord {
                document: valid_batch_document,
                image_data_url: None,
            }],
            |phase, completed, total, _| {
                successful_batch_progress.push((phase.to_owned(), completed, total));
            },
        )
        .await
        .unwrap();
        assert_eq!(
            successful_batch_progress,
            [
                ("preparing-images".to_owned(), 1, 1),
                ("importing-records".to_owned(), 1, 1),
            ]
        );
        let imported_document = &imported.monsters[0].document;
        assert_eq!(imported_document["schemaVersion"], 2);
        assert_eq!(imported_document["migrationMarker"], "migrated-v1-to-v2");
        assert!(imported_document.get("profiles").is_none());
        request.search.clear();
        request.facets = [("tag".to_owned(), vec!["alpha".to_owned()])].into();
        assert_eq!(
            list_monster_page(&pool, &data_dir.0, &request)
                .await
                .unwrap()
                .total,
            1
        );
        request.facets.clear();
        request.search = "via pacote".into();
        assert_eq!(
            list_monster_page(&pool, &data_dir.0, &request)
                .await
                .unwrap()
                .total,
            1
        );

        pool.close().await;
    }

    #[tokio::test]
    async fn unavailable_library_parent_blocks_monster_mutations_even_with_installed_document_header()
     {
        let data_dir = TestDataDir::new();
        let mut modules = crate::system_registry::SYSTEM_MODULES.to_vec();
        modules.extend(fixture_native::MODULES);
        let modules = Box::leak(modules.into_boxed_slice());
        let registry = Box::leak(Box::new(crate::systems::SystemRegistry::new(modules)));
        let state = crate::database::AppState::with_registry(data_dir.0.clone(), registry);
        let pool = state.pool().await.unwrap();
        let library_id = "70000000-0000-4000-8000-000000000099";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fixture_system', 'Unavailable Library', 'unavailable library', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();

        let mut documents = Vec::new();
        for index in 0..5 {
            let created = super::create_monster(
                &state,
                library_id.to_owned(),
                serde_json::json!({"systemCode":"fixture_system", "schemaKey":"fixture_system.monster", "schemaVersion":1, "name":format!("Unavailable {index}"), "rating":7, "notes":"preserve me", "tags":["alpha"]}),
                None,
            )
            .await
            .unwrap();
            documents.push(created.document);
        }

        // Simulate legacy/corrupt persisted state: the SQL trigger is bypassed only
        // in this test fixture, and the document header claims an installed system.
        sqlx::query("DROP TRIGGER IF EXISTS trg_monster_document_matches_library_update")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("UPDATE systems SET enabled = 0 WHERE code = 'fixture_system'")
            .execute(&pool)
            .await
            .unwrap();
        let mut saved_bytes = Vec::new();
        for (index, mut document) in documents.into_iter().enumerate() {
            let id = document["id"].as_str().unwrap().to_owned();
            let status = if index >= 3 { "trashed" } else { "active" };
            document["systemCode"] = serde_json::json!("add2e");
            document["schemaKey"] = serde_json::json!("add2e.monster");
            document["status"] = serde_json::json!(status);
            let serialized = serde_json::to_string(&document).unwrap();
            sqlx::query("UPDATE monsters SET status = ?, previous_status = ?, deleted_at = CASE WHEN ? = 'trashed' THEN '2026-12-05T00:00:00Z' ELSE NULL END, purge_after = CASE WHEN ? = 'trashed' THEN '2099-12-05T00:00:00Z' ELSE NULL END, document_json = ? WHERE id = ?")
                .bind(status)
                .bind(if status == "trashed" { Some("active") } else { None })
                .bind(status)
                .bind(status)
                .bind(&serialized)
                .bind(&id)
                .execute(&pool)
                .await
                .unwrap();
            saved_bytes.push((id, serialized));
        }
        let installed_system = state.registry().require("add2e");
        assert!(
            installed_system.is_ok(),
            "the mismatched document header uses an installed module"
        );

        let rejected_update = super::update_monster(
            &state,
            saved_bytes[0].0.clone(),
            serde_json::from_str(&saved_bytes[0].1).unwrap(),
            None,
            false,
            1,
        )
        .await
        .unwrap_err();
        assert_eq!(rejected_update.code, "SYSTEM_NOT_INSTALLED");

        let rejected_archive =
            super::set_monster_archived(&state, saved_bytes[1].0.clone(), true, 1)
                .await
                .unwrap_err();
        assert_eq!(rejected_archive.code, "SYSTEM_NOT_INSTALLED");

        let rejected_trash = super::move_monster_to_trash(&state, saved_bytes[2].0.clone(), 1)
            .await
            .unwrap_err();
        assert_eq!(rejected_trash.code, "SYSTEM_NOT_INSTALLED");

        let rejected_restore = super::restore_monster(&state, saved_bytes[3].0.clone())
            .await
            .unwrap_err();
        assert_eq!(rejected_restore.code, "SYSTEM_NOT_INSTALLED");

        let rejected_delete = super::delete_monster_permanently(
            &state,
            saved_bytes[4].0.clone(),
            "Unavailable 4".to_owned(),
        )
        .await
        .unwrap_err();
        assert_eq!(rejected_delete.code, "SYSTEM_NOT_INSTALLED");

        for (id, expected_document) in saved_bytes {
            let (status, version, document): (String, i64, String) = sqlx::query_as(
                "SELECT status, row_version, document_json FROM monsters WHERE id = ?",
            )
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(version, 1);
            assert_eq!(
                document, expected_document,
                "document bytes must remain unchanged"
            );
            let expected_status = if serde_json::from_str::<Value>(&expected_document).unwrap()["status"]
                == "trashed"
            {
                "trashed"
            } else {
                "active"
            };
            assert_eq!(status, expected_status);
        }
    }

    #[test]
    fn complete_fixture_survives_json_round_trip() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        let serialized = serde_json::to_string(&fixture).unwrap();
        let loaded: Value = serde_json::from_str(&serialized).unwrap();
        assert_eq!(loaded, fixture);
        assert!(validate_monster(&loaded).is_ok());
    }

    #[test]
    fn generated_timestamps_match_the_versioned_schema_precision() {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        fixture["updatedAt"] = serde_json::json!(format_time(OffsetDateTime::now_utc()).unwrap());
        assert!(validate_monster(&fixture).is_ok());
    }

    async fn query_test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        let library_id = "60000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'add2e', 'Query Test', 'query test', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();

        for (id, name, status, terrain, activity) in [
            (
                "60000000-0000-4000-8000-000000000011",
                "Dragão Azul",
                "active",
                "forest",
                "day",
            ),
            (
                "60000000-0000-4000-8000-000000000012",
                "Goblin",
                "archived",
                "desert",
                "night",
            ),
            (
                "60000000-0000-4000-8000-000000000013",
                "Dragão Azul",
                "active",
                "forest",
                "night",
            ),
        ] {
            let mut document: Value = serde_json::from_str(include_str!(
                "../../systems/add2e/fixtures/valid-monster.json"
            ))
            .unwrap();
            document["id"] = serde_json::json!(id);
            document["libraryId"] = serde_json::json!(library_id);
            document["name"] = serde_json::json!(name);
            document["status"] = serde_json::json!(status);
            document["rowVersion"] = serde_json::json!(1);
            document["profiles"][0]["terrains"][0]["code"] = serde_json::json!(terrain);
            document["profiles"][0]["activityPeriods"][0]["code"] = serde_json::json!(activity);
            let sort_name = crate::monster_projection::normalize_search(name);
            let archived_at = (status == "archived").then_some("2026-12-02T00:00:00Z");
            sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, archived_at, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, ?, ?, 'add2e.monster', 1, ?, ?, '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', 1)")
                .bind(id)
                .bind(library_id)
                .bind(name)
                .bind(&sort_name)
                .bind(status)
                .bind(archived_at)
                .bind(document.to_string())
                .bind("a".repeat(64))
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO monster_index (monster_id, secondary_label, search_text) VALUES (?, NULL, ?)")
                .bind(id)
                .bind(format!("{} {}", sort_name, activity))
                .execute(&pool)
                .await
                .unwrap();
            for (key, value) in [("terrain", terrain), ("activity_period", activity)] {
                sqlx::query("INSERT INTO monster_facets (monster_id, facet_key, facet_value) VALUES (?, ?, ?)")
                    .bind(id)
                    .bind(key)
                    .bind(value)
                    .execute(&pool)
                    .await
                    .unwrap();
            }
        }
        sqlx::query("INSERT INTO monster_user_state (monster_id, favorite) VALUES ('60000000-0000-4000-8000-000000000013', 1)")
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    fn query() -> MonsterListQuery {
        MonsterListQuery {
            library_id: "60000000-0000-4000-8000-000000000001".into(),
            status: "all".into(),
            search: String::new(),
            facets: Default::default(),
            favorite_only: false,
            sort_direction: "asc".into(),
            page: 0,
            page_size: 100,
        }
    }

    #[tokio::test]
    async fn export_reference_query_pages_metadata_without_images_or_projection_fields() {
        let pool = query_test_pool().await;
        let request = MonsterExportReferenceQuery {
            library_id: "60000000-0000-4000-8000-000000000001".into(),
            status: "active".into(),
            page: 0,
            page_size: 1,
        };
        let first = list_monster_export_reference_page(&pool, &request)
            .await
            .unwrap();
        let second = list_monster_export_reference_page(
            &pool,
            &MonsterExportReferenceQuery { page: 1, ..request },
        )
        .await
        .unwrap();
        assert_eq!(first.total, 2);
        assert_eq!(first.items.len(), 1);
        assert_eq!(second.items.len(), 1);
        assert_ne!(first.items[0].id, second.items[0].id);
        let json = serde_json::to_value(&first.items[0]).unwrap();
        assert_eq!(
            json.as_object()
                .unwrap()
                .keys()
                .map(String::as_str)
                .collect::<Vec<_>>(),
            [
                "createdAt",
                "id",
                "name",
                "rowVersion",
                "status",
                "updatedAt"
            ]
        );
        assert!(json.get("imageDataUrl").is_none());
        assert!(json.get("facets").is_none());
        assert!(json.get("secondaryLabel").is_none());
    }

    #[tokio::test]
    async fn monster_query_applies_search_facets_favorites_status_stable_sort_and_total_before_pagination()
     {
        let pool = query_test_pool().await;
        let mut request = query();
        request.search = "  DRAGÃO   AZUL ".into();
        let page = list_monster_page(&pool, Path::new(""), &request)
            .await
            .unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.items[0].id, "60000000-0000-4000-8000-000000000011");
        assert_eq!(page.items[1].id, "60000000-0000-4000-8000-000000000013");

        request.search.clear();
        request
            .facets
            .insert("terrain".into(), vec!["forest".into(), "desert".into()]);
        request
            .facets
            .insert("activity_period".into(), vec!["night".into()]);
        let page = list_monster_page(&pool, Path::new(""), &request)
            .await
            .unwrap();
        assert_eq!(
            page.total, 2,
            "OR within terrain values and AND across facet keys"
        );
        assert!(
            page.items
                .iter()
                .all(|item| item.facets["activity_period"].contains(&"night".into()))
        );

        request.facets.clear();
        request.favorite_only = true;
        let page = list_monster_page(&pool, Path::new(""), &request)
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, "60000000-0000-4000-8000-000000000013");

        request.favorite_only = false;
        request.status = "archived".into();
        assert_eq!(
            list_monster_page(&pool, Path::new(""), &request)
                .await
                .unwrap()
                .total,
            1
        );
        request.status = "all".into();
        request.page_size = 1;
        request.page = 1;
        let page = list_monster_page(&pool, Path::new(""), &request)
            .await
            .unwrap();
        assert_eq!(page.total, 3);
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].id, "60000000-0000-4000-8000-000000000013");
        request.sort_direction = "desc".into();
        request.page = 0;
        assert_eq!(
            list_monster_page(&pool, Path::new(""), &request)
                .await
                .unwrap()
                .items[0]
                .name,
            "Goblin"
        );
    }

    #[tokio::test]
    #[ignore = "manual FU-5 SQLite performance measurement; run with --ignored --nocapture"]
    async fn fu5_database_performance_at_100_1000_and_10000_monsters() {
        use std::time::Instant;

        let data_dir = TestDataDir::new();
        let state = crate::database::AppState::new(data_dir.0.clone());
        let pool = state.pool().await.unwrap();
        let library_id = "72000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fabula_ultima', 'FU-5 performance', 'fu-5 performance', '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();

        let module = crate::system_registry::registry()
            .require("fabula_ultima")
            .unwrap();
        let mut next_index = 0usize;
        let mut report = Vec::new();

        for target_count in [100usize, 1_000, 10_000] {
            let mut tx = pool.begin().await.unwrap();
            while next_index < target_count {
                let id = format!("72000000-0000-4000-8000-{next_index:012x}");
                let name = format!("Orc Hero {next_index:05}");
                let mut document: Value = serde_json::from_str(include_str!(
                    "../../systems/fabula_ultima/fixtures/valid-monster.json"
                ))
                .unwrap();
                document["id"] = serde_json::json!(id);
                document["libraryId"] = serde_json::json!(library_id);
                document["name"] = serde_json::json!(name);
                document["species"] = serde_json::json!("humanoid");
                document["rank"]["kind"] = serde_json::json!("elite");
                document["affinities"]["physical"] = serde_json::json!("resistant");
                document["traits"][0]["name"] = serde_json::json!("Ruthless");
                document["status"] = serde_json::json!("active");
                document["rowVersion"] = serde_json::json!(1);
                let document_json = serde_json::to_string(&document).unwrap();
                let projection = crate::monster_projection::normalize_projection(
                    module.project(&document).unwrap(),
                );
                let sort_name = crate::monster_projection::normalize_search(&name);

                sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, image_path, thumbnail_path, image_hash, image_width, image_height, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'fabula_ultima.monster', 1, ?, NULL, NULL, NULL, NULL, NULL, ?, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z', 1)")
                    .bind(&id)
                    .bind(library_id)
                    .bind(&name)
                    .bind(&sort_name)
                    .bind(&document_json)
                    .bind("a".repeat(64))
                    .execute(&mut *tx)
                    .await
                    .unwrap();
                sqlx::query("INSERT INTO monster_index (monster_id, secondary_label, search_text) VALUES (?, ?, ?)")
                    .bind(&id)
                    .bind(projection.secondary_label)
                    .bind(projection.search_text.join(" "))
                    .execute(&mut *tx)
                    .await
                    .unwrap();
                for facet in projection.facets {
                    sqlx::query("INSERT INTO monster_facets (monster_id, facet_key, facet_value) VALUES (?, ?, ?)")
                        .bind(&id)
                        .bind(facet.key)
                        .bind(facet.value)
                        .execute(&mut *tx)
                        .await
                        .unwrap();
                }
                next_index += 1;
            }
            tx.commit().await.unwrap();

            let mut query = MonsterListQuery {
                library_id: library_id.into(),
                status: "active".into(),
                search: format!("orc hero {:05}", target_count - 1),
                facets: Default::default(),
                favorite_only: false,
                sort_direction: "asc".into(),
                page: 0,
                page_size: 50,
            };
            query
                .facets
                .insert("species".into(), vec!["humanoid".into()]);
            query.facets.insert("rank".into(), vec!["elite".into()]);
            query
                .facets
                .insert("affinity".into(), vec!["resistant".into()]);

            let mut search_samples = Vec::new();
            for _ in 0..9 {
                let started = Instant::now();
                let page = list_monster_page(&pool, &data_dir.0, &query).await.unwrap();
                search_samples.push(started.elapsed().as_micros());
                assert_eq!(page.total, 1);
                assert_eq!(
                    page.items[0].name,
                    format!("Orc Hero {:05}", target_count - 1)
                );
            }
            search_samples.sort_unstable();
            let search_p50_us = search_samples[search_samples.len() / 2];

            query.search = "ruthless".into();
            let mut trait_search_samples = Vec::new();
            for _ in 0..9 {
                let started = Instant::now();
                let page = list_monster_page(&pool, &data_dir.0, &query).await.unwrap();
                trait_search_samples.push(started.elapsed().as_micros());
                assert_eq!(page.total, target_count as i64);
            }
            trait_search_samples.sort_unstable();
            let trait_search_p50_us = trait_search_samples[trait_search_samples.len() / 2];

            let mut create_samples = Vec::new();
            let mut update_samples = Vec::new();
            let mut archive_samples = Vec::new();
            let mut trash_samples = Vec::new();
            let mut restore_samples = Vec::new();
            for cycle in 0..5 {
                let mut operation_document: Value = serde_json::from_str(include_str!(
                    "../../systems/fabula_ultima/fixtures/valid-monster.json"
                ))
                .unwrap();
                let created_name = format!("FU-5 operation {target_count}-{cycle}");
                let updated_name = format!("FU-5 updated {target_count}-{cycle}");
                operation_document["name"] = serde_json::json!(created_name);
                let started = Instant::now();
                let created =
                    super::create_monster(&state, library_id.into(), operation_document, None)
                        .await
                        .unwrap();
                create_samples.push(started.elapsed().as_micros());
                let id = created.document["id"].as_str().unwrap().to_owned();

                let mut updated_document = created.document.clone();
                updated_document["name"] = serde_json::json!(&updated_name);
                let started = Instant::now();
                let updated = super::update_monster(
                    &state,
                    id.clone(),
                    updated_document,
                    None,
                    false,
                    created.document["rowVersion"].as_i64().unwrap(),
                )
                .await
                .unwrap();
                update_samples.push(started.elapsed().as_micros());

                let started = Instant::now();
                let archived = super::set_monster_archived(
                    &state,
                    id.clone(),
                    true,
                    updated.document["rowVersion"].as_i64().unwrap(),
                )
                .await
                .unwrap();
                archive_samples.push(started.elapsed().as_micros());

                let started = Instant::now();
                super::move_monster_to_trash(
                    &state,
                    id.clone(),
                    archived.document["rowVersion"].as_i64().unwrap(),
                )
                .await
                .unwrap();
                trash_samples.push(started.elapsed().as_micros());

                let started = Instant::now();
                super::restore_monster(&state, id.clone()).await.unwrap();
                restore_samples.push(started.elapsed().as_micros());

                let restored = super::get_by_id(&pool, &data_dir.0, &id).await.unwrap();
                super::move_monster_to_trash(
                    &state,
                    id.clone(),
                    restored.document["rowVersion"].as_i64().unwrap(),
                )
                .await
                .unwrap();
                super::delete_monster_permanently(&state, id, updated_name)
                    .await
                    .unwrap();
            }
            for samples in [
                &mut create_samples,
                &mut update_samples,
                &mut archive_samples,
                &mut trash_samples,
                &mut restore_samples,
            ] {
                samples.sort_unstable();
            }
            let p50 = |samples: &[u128]| samples[samples.len() / 2];

            report.push(format!(
                "N={target_count}: name+facets p50={search_p50_us}us, trait+facets p50={trait_search_p50_us}us, create p50={}us, update p50={}us, archive p50={}us, trash p50={}us, restore p50={}us",
                p50(&create_samples), p50(&update_samples), p50(&archive_samples), p50(&trash_samples), p50(&restore_samples)
            ));
        }

        for line in report {
            println!("FU5_BENCH {line}");
        }
    }

    #[test]
    fn monster_query_rejects_invalid_pages_sizes_and_sort_direction() {
        let mut request = query();
        request.page = -1;
        assert_eq!(
            validate_monster_list_query(&request).unwrap_err().code,
            "MONSTER_PAGE_INVALID"
        );
        request.page = 0;
        request.page_size = 0;
        assert_eq!(
            validate_monster_list_query(&request).unwrap_err().code,
            "MONSTER_PAGE_SIZE_INVALID"
        );
        request.page_size = 101;
        assert_eq!(
            validate_monster_list_query(&request).unwrap_err().code,
            "MONSTER_PAGE_SIZE_INVALID"
        );
        request.page_size = 1;
        request.sort_direction = "random".into();
        assert_eq!(
            validate_monster_list_query(&request).unwrap_err().code,
            "MONSTER_SORT_INVALID"
        );
    }
}
