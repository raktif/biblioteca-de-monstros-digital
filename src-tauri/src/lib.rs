mod database;
mod error;
mod favorites;
mod images;
mod libraries;
mod monster_image_storage;
mod monster_projection;
mod monster_validation;
mod monsters;
#[allow(dead_code)]
mod portable;
#[allow(dead_code)]
mod system_registry;
#[allow(dead_code)]
mod systems;

use std::path::PathBuf;

use database::AppState;
use serde::Serialize;
use tauri::Manager;

fn migration_backup_available(directory: &std::path::Path) -> bool {
    std::fs::read_dir(directory).is_ok_and(|entries| {
        entries.flatten().any(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_file())
                && entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("library.db.backup-before-migration")
        })
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    environment: &'static str,
    app_version: &'static str,
    recovery_required: bool,
    projection_failure: Option<monster_projection::ProjectionFailure>,
    backup_available: bool,
    backup_directory: String,
}

#[tauri::command]
async fn app_initialize(state: tauri::State<'_, AppState>) -> Result<RuntimeInfo, error::AppError> {
    let pool = state.pool().await?;
    let projection_status = monster_projection::status(&pool).await?;
    let backup_directory = state.app_data_dir().join("data");
    let backup_available = migration_backup_available(&backup_directory);
    Ok(RuntimeInfo {
        environment: "desktop",
        app_version: env!("CARGO_PKG_VERSION"),
        recovery_required: projection_status.state == "failed",
        projection_failure: projection_status.failure,
        backup_available,
        backup_directory: backup_directory.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
async fn projection_backfill_status(
    state: tauri::State<'_, AppState>,
) -> Result<monster_projection::ProjectionBackfillStatus, error::AppError> {
    let pool = state.pool().await?;
    monster_projection::status(&pool).await
}

#[tauri::command]
async fn projection_backfill_retry(
    state: tauri::State<'_, AppState>,
) -> Result<monster_projection::ProjectionBackfillStatus, error::AppError> {
    let pool = state.pool().await?;
    let complete = monster_projection::retry(&pool, state.registry()).await?;
    if !complete {
        return monster_projection::status(&pool).await;
    }
    monster_projection::status(&pool).await
}

#[tauri::command]
async fn open_projection_backup_folder(
    state: tauri::State<'_, AppState>,
) -> Result<(), error::AppError> {
    let directory = state.app_data_dir().join("data");
    if !migration_backup_available(&directory) {
        return Err(error::AppError::new(
            "MIGRATION_BACKUP_NOT_FOUND",
            "A pasta de backup anterior à migração não está disponível.",
        ));
    }
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer.exe")
        .arg(&directory)
        .spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&directory).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open")
        .arg(&directory)
        .spawn();
    result.map(|_| ()).map_err(|_| {
        error::AppError::new(
            "BACKUP_FOLDER_OPEN_FAILED",
            "Não foi possível abrir a pasta do backup neste ambiente.",
        )
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .max_file_size(2 * 1024 * 1024)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .targets([tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("biblioteca-monstros-digital".into()),
                    },
                )])
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let app_data_dir: PathBuf = app.path().app_data_dir()?;
            app.manage(AppState::new(app_data_dir));
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let period = std::time::Duration::from_secs(60 * 60);
                let start = tokio::time::Instant::now() + period;
                let mut interval = tokio::time::interval_at(start, period);
                loop {
                    interval.tick().await;
                    if let Some(state) = app_handle.try_state::<AppState>()
                        && let Err(error) = state.run_maintenance().await
                    {
                        log::error!(
                            "Manutenção local falhou: {} [{}]",
                            error.code,
                            error.correlation_id
                        );
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_initialize,
            projection_backfill_status,
            projection_backfill_retry,
            open_projection_backup_folder,
            favorites::favorite_legacy_migration_needed,
            favorites::favorite_import_legacy,
            favorites::favorite_list,
            favorites::favorite_set,
            libraries::library_list,
            libraries::library_get,
            libraries::library_create,
            libraries::library_update,
            libraries::library_move_to_trash,
            libraries::library_restore,
            libraries::library_delete_permanently,
            libraries::library_trash_list,
            monsters::monster_list,
            monsters::monster_export_reference_page,
            monsters::monster_get,
            monsters::monster_create,
            monsters::portable_import_batch,
            monsters::monster_update,
            monsters::monster_set_archived,
            monsters::monster_move_to_trash,
            monsters::monster_restore,
            monsters::monster_delete_permanently,
        ])
        .run(tauri::generate_context!())
        .expect("falha ao iniciar Biblioteca de Monstros Digital");
}
