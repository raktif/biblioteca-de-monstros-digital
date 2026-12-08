use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use sqlx::{
    AssertSqlSafe, SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::{
    error::{AppError, AppResult},
    libraries, system_registry,
    systems::SystemRegistry,
};

static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

pub struct AppState {
    app_data_dir: PathBuf,
    pool: Mutex<Option<SqlitePool>>,
    registry: &'static SystemRegistry,
}

impl AppState {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self::with_registry(app_data_dir, system_registry::registry())
    }

    pub fn with_registry(app_data_dir: PathBuf, registry: &'static SystemRegistry) -> Self {
        Self {
            app_data_dir,
            pool: Mutex::new(None),
            registry,
        }
    }

    pub fn registry(&self) -> &'static SystemRegistry {
        self.registry
    }

    pub fn app_data_dir(&self) -> &PathBuf {
        &self.app_data_dir
    }

    pub async fn pool(&self) -> AppResult<SqlitePool> {
        let mut guard = self.pool.lock().await;
        if let Some(pool) = guard.as_ref() {
            return Ok(pool.clone());
        }

        let database_dir = self.app_data_dir.join("data");
        let directories = [
            database_dir.clone(),
            self.app_data_dir.join("images/libraries"),
            self.app_data_dir.join("images/monsters"),
            self.app_data_dir.join("staging/imports"),
            self.app_data_dir.join("staging/exports"),
            self.app_data_dir.join("staging/images"),
            self.app_data_dir.join("backups/import-journals"),
            self.app_data_dir.join("logs"),
        ];
        for directory in &directories {
            std::fs::create_dir_all(directory)?;
        }
        if let Err(error) = cleanup_pending_migration_snapshots(&database_dir) {
            log::warn!(
                "N\u{00e3}o foi poss\u{00ed}vel limpar snapshots tempor\u{00e1}rios de migra\u{00e7}\u{00e3}o: {}",
                error.kind()
            );
        }

        let database_path = database_dir.join("library.db");
        let options = SqliteConnectOptions::new()
            .filename(&database_path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;

        if database_path.exists() {
            let migration_table_exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
            )
            .fetch_one(&pool)
            .await?;
            if migration_table_exists > 0 {
                let applied_migrations: i64 =
                    sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations WHERE success = 1")
                        .fetch_one(&pool)
                        .await?;
                if applied_migrations > 0 && applied_migrations < MIGRATOR.iter().len() as i64 {
                    let backup_path = database_dir.join("library.db.backup-before-migration");
                    if backup_path.exists() {
                        std::fs::remove_file(&backup_path)?;
                    }
                    let escaped_path = backup_path.to_string_lossy().replace('\'', "''");
                    sqlx::query(AssertSqlSafe(format!("VACUUM INTO '{escaped_path}'")))
                        .execute(&pool)
                        .await?;
                }
            }
        }

        MIGRATOR.run(&pool).await?;
        let foreign_key_violations = sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&pool)
            .await?;
        if !foreign_key_violations.is_empty() {
            return Err(AppError::internal(
                "DB_FOREIGN_KEY_CHECK_FAILED",
                "A migração encontrou referências inconsistentes no banco local.",
            ));
        }
        let installation_id = Uuid::new_v4().to_string();
        sqlx::query("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('installation_id', ?)")
            .bind(installation_id)
            .execute(&pool)
            .await?;
        sqlx::query("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('last_purge_at', '1970-01-01T00:00:00Z')")
            .execute(&pool)
            .await?;

        sync_system_catalog(&pool, self.registry).await?;
        crate::images::recover_crash_orphans(&pool, &self.app_data_dir).await?;
        let projection_ready =
            crate::monster_projection::run_backfill(&pool, self.registry).await?;
        if projection_ready {
            libraries::run_startup_maintenance(&pool, &self.app_data_dir).await?;
        } else {
            log::error!("Inicialização em RECOVERY_REQUIRED: backfill de projeções falhou.");
        }
        log::info!("Banco local inicializado e migrações aplicadas.");
        *guard = Some(pool.clone());
        Ok(pool)
    }

    pub async fn writable_pool(&self) -> AppResult<SqlitePool> {
        let pool = self.pool().await?;
        crate::monster_projection::ensure_ready(&pool).await?;
        Ok(pool)
    }

    pub async fn run_maintenance(&self) -> AppResult<()> {
        let pool = self.pool().await?;
        crate::monster_projection::ensure_ready(&pool).await?;
        libraries::run_startup_maintenance(&pool, &self.app_data_dir).await
    }
}

fn is_pending_migration_snapshot_name(name: &str) -> bool {
    let Some(name) = name
        .strip_prefix(".library.db.backup-before-migration-v")
        .and_then(|name| name.strip_suffix(".pending"))
    else {
        return false;
    };
    let Some((from_version, remainder)) = name.split_once("-to-v") else {
        return false;
    };
    let Some((to_version, id)) = remainder.split_once('-') else {
        return false;
    };
    !from_version.is_empty()
        && from_version.bytes().all(|byte| byte.is_ascii_digit())
        && !to_version.is_empty()
        && to_version.bytes().all(|byte| byte.is_ascii_digit())
        && uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
}

fn cleanup_pending_migration_snapshots(database_dir: &Path) -> std::io::Result<()> {
    if !database_dir.exists() {
        return Ok(());
    }
    for entry in std::fs::read_dir(database_dir)? {
        let entry = entry?;
        if !is_pending_migration_snapshot_name(&entry.file_name().to_string_lossy())
            || !entry.file_type()?.is_dir()
        {
            continue;
        }
        std::fs::remove_dir_all(entry.path())?;
    }
    Ok(())
}

pub async fn sync_system_catalog(pool: &SqlitePool, registry: &SystemRegistry) -> AppResult<()> {
    let mut descriptors = registry
        .iter()
        .map(|module| *module.descriptor())
        .collect::<Vec<_>>();
    descriptors.sort_by(|left, right| left.code.cmp(right.code));
    let last_seen_at = utc_now()?;
    let mut transaction = pool.begin().await?;

    sqlx::query("UPDATE systems SET enabled = 0")
        .execute(&mut *transaction)
        .await?;

    for descriptor in descriptors {
        sqlx::query(
            "INSERT INTO systems (code, display_name, module_version, current_schema_key, current_schema_version, enabled, manifest_hash, last_seen_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(code) DO UPDATE SET display_name = excluded.display_name, module_version = excluded.module_version, current_schema_key = excluded.current_schema_key, current_schema_version = excluded.current_schema_version, enabled = 1, manifest_hash = excluded.manifest_hash, last_seen_at = excluded.last_seen_at",
        )
        .bind(descriptor.code)
        .bind(descriptor.display_name)
        .bind(descriptor.module_version)
        .bind(descriptor.schema_key)
        .bind(i64::from(descriptor.current_schema_version))
        .bind(descriptor.manifest_hash)
        .bind(&last_seen_at)
        .execute(&mut *transaction)
        .await?;

        sqlx::query("DELETE FROM system_schema_versions WHERE system_code = ?")
            .bind(descriptor.code)
            .execute(&mut *transaction)
            .await?;

        for version in descriptor.supported_schema_versions {
            sqlx::query(
                "INSERT INTO system_schema_versions (system_code, entity_kind, schema_key, schema_version, is_current) VALUES (?, 'monster', ?, ?, ?)",
            )
            .bind(descriptor.code)
            .bind(descriptor.schema_key)
            .bind(i64::from(*version))
            .bind(i64::from(*version == descriptor.current_schema_version))
            .execute(&mut *transaction)
            .await?;
        }
    }

    transaction.commit().await?;
    Ok(())
}

pub fn utc_now() -> AppResult<String> {
    OffsetDateTime::now_utc().format(&Rfc3339).map_err(|_| {
        AppError::internal(
            "DATETIME_FORMAT_FAILED",
            "Não foi possível gerar o horário UTC.",
        )
    })
}

#[cfg(test)]
mod tests {
    use crate::{
        error::AppResult,
        system_registry,
        systems::{
            MonsterFacet, MonsterProjection, MonsterSystemModule, SystemDescriptor, SystemRegistry,
        },
    };
    use serde_json::Value;
    use sqlx::{
        SqlitePool,
        sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    };

    struct FixtureSystem;

    static FIXTURE_DESCRIPTOR: SystemDescriptor = SystemDescriptor {
        manifest_version: 1,
        code: "fixture_system",
        display_name: "Fixture System",
        module_version: "1.0.0",
        manifest_hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        schema_key: "fixture_system.monster",
        current_schema_version: 1,
        supported_schema_versions: &[1],
        read_format_versions: &[1],
        write_format_version: 1,
    };

    impl MonsterSystemModule for FixtureSystem {
        fn descriptor(&self) -> &'static SystemDescriptor {
            &FIXTURE_DESCRIPTOR
        }

        fn schema_json(&self, version: u32) -> Option<&'static str> {
            (version == 1).then_some(r#"{"type":"object"}"#)
        }

        fn validate_semantics(&self, _document: &Value) -> AppResult<()> {
            Ok(())
        }

        fn migrate_document(&self, document: Value, from_version: u32) -> AppResult<Value> {
            if from_version == 1 {
                Ok(document)
            } else {
                Err(crate::error::AppError::new(
                    "SYSTEM_SCHEMA_UNSUPPORTED",
                    "unsupported fixture schema",
                ))
            }
        }

        fn project(&self, _document: &Value) -> AppResult<MonsterProjection> {
            Ok(MonsterProjection {
                secondary_label: None,
                search_text: Vec::new(),
                facets: vec![MonsterFacet {
                    key: "tag".into(),
                    value: "fixture".into(),
                }],
            })
        }
    }

    static FIXTURE_MODULE: FixtureSystem = FixtureSystem;
    static FIXTURE_MODULES: [&'static dyn MonsterSystemModule; 1] = [&FIXTURE_MODULE];

    async fn test_pool() -> SqlitePool {
        SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap()
    }

    #[test]
    fn startup_cleanup_removes_only_exact_orphaned_migration_snapshots() {
        let root =
            std::env::temp_dir().join(format!("bmd-pending-cleanup-{}", uuid::Uuid::new_v4()));
        let database_dir = root.join("data");
        std::fs::create_dir_all(&database_dir).unwrap();
        let orphan = database_dir.join(format!(
            ".library.db.backup-before-migration-v1-to-v2-{}.pending",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(orphan.join("images")).unwrap();
        std::fs::write(orphan.join("images/main.webp"), b"partial").unwrap();

        let published = database_dir.join(format!(
            "library.db.backup-before-migration-v1-to-v2-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(published.join("images")).unwrap();
        std::fs::write(published.join("images/main.webp"), b"published").unwrap();
        let active_database = database_dir.join("library.db");
        std::fs::write(&active_database, b"active database").unwrap();
        let malformed =
            database_dir.join(".library.db.backup-before-migration-v1-to-v2-not-a-uuid.pending");
        std::fs::create_dir(&malformed).unwrap();
        let simple_uuid = database_dir.join(
            ".library.db.backup-before-migration-v1-to-v2-aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa.pending",
        );
        std::fs::create_dir(&simple_uuid).unwrap();
        let uppercase_uuid = database_dir.join(
            ".library.db.backup-before-migration-v1-to-v2-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA.pending",
        );
        std::fs::create_dir(&uppercase_uuid).unwrap();
        let regular_file = database_dir.join(
            ".library.db.backup-before-migration-v1-to-v2-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.pending",
        );
        std::fs::write(&regular_file, b"not a directory").unwrap();

        super::cleanup_pending_migration_snapshots(&database_dir).unwrap();

        assert!(
            !orphan.exists(),
            "exact pending snapshot directories are removed"
        );
        assert_eq!(
            std::fs::read(published.join("images/main.webp")).unwrap(),
            b"published"
        );
        assert_eq!(std::fs::read(active_database).unwrap(), b"active database");
        assert!(malformed.exists(), "non-matching names are preserved");
        assert!(
            simple_uuid.exists(),
            "non-canonical simple UUIDs are preserved"
        );
        assert!(uppercase_uuid.exists(), "uppercase UUIDs are preserved");
        assert!(
            regular_file.is_file(),
            "a canonical name that is a file is preserved"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    async fn insert_legacy_monster(pool: &SqlitePool, system_code: &str) {
        let library_id = format!(
            "40000000-0000-4000-8000-{:012}",
            if system_code == "add2e" { 1 } else { 2 }
        );
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, ?, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(&library_id)
            .bind(system_code)
            .bind(format!("{system_code} library"))
            .bind(format!("{system_code} library"))
            .execute(pool)
            .await
            .unwrap();

        let fixture_path = if system_code == "add2e" {
            "../../systems/add2e/fixtures/valid-monster.json"
        } else {
            "../../systems/shadowlords3e/fixtures/valid-monster.json"
        };
        let mut document: Value =
            serde_json::from_str(fixture_path_contents(fixture_path)).unwrap();
        document["libraryId"] = serde_json::json!(library_id);
        document["rowVersion"] = serde_json::json!(1);
        sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', ?, 1, ?, ?, ?, ?, 1)")
            .bind(document["id"].as_str().unwrap())
            .bind(library_id)
            .bind(document["name"].as_str().unwrap())
            .bind(system_code)
            .bind(format!("{system_code}.monster"))
            .bind(serde_json::to_string(&document).unwrap())
            .bind(document["contentHash"].as_str().unwrap())
            .bind(document["createdAt"].as_str().unwrap())
            .bind(document["updatedAt"].as_str().unwrap())
            .execute(pool)
            .await
            .unwrap();
    }

    async fn insert_fixture_system_monsters(
        pool: &SqlitePool,
        count: usize,
    ) -> Vec<(String, String)> {
        let library_id = "40000000-0000-4000-8000-000000000099";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fixture_system', 'Unavailable Fixture Library', 'unavailable fixture library', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(library_id)
            .execute(pool)
            .await
            .unwrap();

        let mut records = Vec::with_capacity(count);
        for index in 0..count {
            let id = format!("00000000-0000-4000-8000-{index:012x}");
            let document = serde_json::json!({
                "id": id,
                "libraryId": library_id,
                "systemCode": "fixture_system",
                "schemaKey": "fixture_system.monster",
                "schemaVersion": 1,
                "name": format!("Fixture Monster {index}"),
                "status": "active",
                "image": null,
                "contentHash": "0000000000000000000000000000000000000000000000000000000000000000",
                "createdAt": "2026-12-04T00:00:00Z",
                "updatedAt": "2026-12-04T00:00:00Z",
                "rowVersion": 1,
                "rating": 4,
                "notes": "preserve exactly",
                "tags": ["fixture"]
            });
            // Keep non-canonical surrounding whitespace so the test proves byte preservation,
            // not merely JSON-value equality.
            let document_json = format!(" \n{}\t", serde_json::to_string(&document).unwrap());
            sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'fixture_system.monster', 1, ?, ?, ?, ?, 1)")
                .bind(&id)
                .bind(library_id)
                .bind(format!("Fixture Monster {index}"))
                .bind(format!("fixture monster {index:012}"))
                .bind(&document_json)
                .bind("0".repeat(64))
                .bind("2026-12-04T00:00:00Z")
                .bind("2026-12-04T00:00:00Z")
                .execute(pool)
                .await
                .unwrap();
            records.push((id, document_json));
        }
        records
    }

    fn fixture_path_contents(path: &str) -> &'static str {
        match path {
            "../../systems/add2e/fixtures/valid-monster.json" => {
                include_str!("../../systems/add2e/fixtures/valid-monster.json")
            }
            "../../systems/shadowlords3e/fixtures/valid-monster.json" => {
                include_str!("../../systems/shadowlords3e/fixtures/valid-monster.json")
            }
            _ => unreachable!(),
        }
    }

    #[tokio::test]
    async fn initial_migration_seeds_supported_systems_and_constraints() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        super::MIGRATOR.run(&pool).await.unwrap();
        let systems: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM systems WHERE enabled = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(systems, 2);

        let bad_system = sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES ('x', 'unknown', 'Test', 'test', 'now', 'now')")
            .execute(&pool)
            .await;
        assert!(bad_system.is_err());

        let library_id = "4e5ac62a-29d5-4b2e-89a7-6ff2d2e0c75a";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'shadowlords3e', 'Biblioteca Shadowlords', 'biblioteca shadowlords', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();
        let mut document: serde_json::Value = serde_json::from_str(include_str!(
            "../../systems/shadowlords3e/fixtures/valid-monster.json"
        ))
        .unwrap();
        document["libraryId"] = serde_json::json!(library_id);
        document["rowVersion"] = serde_json::json!(1);
        sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'shadowlords3e.monster', 1, ?, ?, ?, ?, 1)")
            .bind(document["id"].as_str().unwrap())
            .bind(library_id)
            .bind(document["name"].as_str().unwrap())
            .bind("vigia de junco")
            .bind(serde_json::to_string(&document).unwrap())
            .bind(document["contentHash"].as_str().unwrap())
            .bind(document["createdAt"].as_str().unwrap())
            .bind(document["updatedAt"].as_str().unwrap())
            .execute(&pool)
            .await
            .expect("migration must allow Shadowlords monster documents");
    }

    #[tokio::test]
    async fn migrations_0001_to_0003_preserve_monsters_from_both_systems() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap();

        super::MIGRATOR.run_to(1, &pool).await.unwrap();
        let add2e_library = "10000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'add2e', 'Biblioteca AD&D', 'biblioteca addd', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z')")
            .bind(add2e_library)
            .execute(&pool)
            .await
            .unwrap();
        let mut add2e: serde_json::Value = serde_json::from_str(include_str!(
            "../../systems/add2e/fixtures/valid-monster.json"
        ))
        .unwrap();
        add2e["libraryId"] = serde_json::json!(add2e_library);
        add2e["rowVersion"] = serde_json::json!(1);
        sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'add2e.monster', 1, ?, ?, ?, ?, 1)")
            .bind(add2e["id"].as_str().unwrap())
            .bind(add2e_library)
            .bind(add2e["name"].as_str().unwrap())
            .bind("bugbear")
            .bind(serde_json::to_string(&add2e).unwrap())
            .bind(add2e["contentHash"].as_str().unwrap())
            .bind(add2e["createdAt"].as_str().unwrap())
            .bind(add2e["updatedAt"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();

        super::MIGRATOR.run_to(2, &pool).await.unwrap();
        let shadowlords_library = "20000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'shadowlords3e', 'Biblioteca Shadowlords', 'biblioteca shadowlords', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z')")
            .bind(shadowlords_library)
            .execute(&pool)
            .await
            .unwrap();
        let mut shadowlords: serde_json::Value = serde_json::from_str(include_str!(
            "../../systems/shadowlords3e/fixtures/valid-monster.json"
        ))
        .unwrap();
        shadowlords["libraryId"] = serde_json::json!(shadowlords_library);
        shadowlords["rowVersion"] = serde_json::json!(1);
        sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'shadowlords3e.monster', 1, ?, ?, ?, ?, 1)")
            .bind(shadowlords["id"].as_str().unwrap())
            .bind(shadowlords_library)
            .bind(shadowlords["name"].as_str().unwrap())
            .bind("bugbear")
            .bind(serde_json::to_string(&shadowlords).unwrap())
            .bind(shadowlords["contentHash"].as_str().unwrap())
            .bind(shadowlords["createdAt"].as_str().unwrap())
            .bind(shadowlords["updatedAt"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();

        super::MIGRATOR.run_to(3, &pool).await.unwrap();
        super::MIGRATOR.run_to(4, &pool).await.unwrap();
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT l.system_code, m.name, m.document_json FROM monsters m JOIN libraries l ON l.id = m.library_id ORDER BY l.system_code",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].0, "add2e");
        assert_eq!(rows[1].0, "shadowlords3e");
        assert!(rows.iter().all(|(_, name, document)| {
            serde_json::from_str::<serde_json::Value>(document)
                .is_ok_and(|value| value["name"].as_str() == Some(name.as_str()))
        }));
        let foreign_key_violations: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(foreign_key_violations, 0);
    }

    #[tokio::test]
    async fn sync_system_catalog_preserves_unavailable_systems_and_registers_third_code() {
        let pool = test_pool().await;
        super::MIGRATOR.run(&pool).await.unwrap();
        let registry = SystemRegistry::new(&FIXTURE_MODULES);

        super::sync_system_catalog(&pool, &registry).await.unwrap();

        let rows: Vec<(String, i64, String)> =
            sqlx::query_as("SELECT code, enabled, manifest_hash FROM systems ORDER BY code")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(
            rows.len(),
            3,
            "catalog sync must not delete unavailable systems"
        );
        assert_eq!(rows[0].0, "add2e");
        assert_eq!(rows[0].1, 0);
        assert_eq!(rows[1].0, "fixture_system");
        assert_eq!(rows[1].1, 1);
        assert_eq!(rows[1].2, FIXTURE_DESCRIPTOR.manifest_hash);
        assert_eq!(rows[2].0, "shadowlords3e");
        assert_eq!(rows[2].1, 0);

        let schema_row: (String, i64, i64) = sqlx::query_as(
            "SELECT schema_key, schema_version, is_current FROM system_schema_versions WHERE system_code = 'fixture_system' AND entity_kind = 'monster'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(schema_row, ("fixture_system.monster".into(), 1, 1));

        let library_id = "30000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fixture_system', 'Fixture Library', 'fixture library', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();
        let document = serde_json::json!({
            "id": "30000000-0000-4000-8000-000000000002",
            "libraryId": library_id,
            "systemCode": "fixture_system",
            "schemaKey": "fixture_system.monster",
            "schemaVersion": 1,
            "name": "Fixture Monster",
            "status": "active",
            "rowVersion": 1
        });
        let inserted = sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', 'fixture_system.monster', 1, ?, ?, ?, ?, 1)")
            .bind(document["id"].as_str().unwrap())
            .bind(library_id)
            .bind("Fixture Monster")
            .bind("fixture monster")
            .bind(document.to_string())
            .bind("a".repeat(64))
            .bind("2026-12-04T00:00:00Z")
            .bind("2026-12-04T00:00:00Z")
            .execute(&pool)
            .await;
        assert!(inserted.is_ok(), "generic trigger must accept a third code");
    }

    #[tokio::test]
    async fn migrations_0001_to_0004_preserve_each_single_system_database() {
        for system_code in ["add2e", "shadowlords3e"] {
            let pool = test_pool().await;
            super::MIGRATOR.run_to(3, &pool).await.unwrap();
            insert_legacy_monster(&pool, system_code).await;

            super::MIGRATOR.run_to(4, &pool).await.unwrap();

            let preserved: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM monsters m JOIN libraries l ON l.id = m.library_id WHERE l.system_code = ?",
            )
            .bind(system_code)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(preserved, 1, "{system_code} data must survive migration");
            let violations = sqlx::query("PRAGMA foreign_key_check")
                .fetch_all(&pool)
                .await
                .unwrap();
            assert!(
                violations.is_empty(),
                "{system_code} migration must preserve foreign keys"
            );
        }
    }

    #[tokio::test]
    async fn generic_document_trigger_rejects_system_schema_and_common_field_mismatches() {
        let pool = test_pool().await;
        super::MIGRATOR.run(&pool).await.unwrap();
        super::sync_system_catalog(&pool, &SystemRegistry::new(&FIXTURE_MODULES))
            .await
            .unwrap();
        let library_id = "50000000-0000-4000-8000-000000000001";
        sqlx::query("INSERT INTO libraries (id, system_code, name, sort_name, created_at, updated_at) VALUES (?, 'fixture_system', 'Fixture Library', 'fixture library', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')")
            .bind(library_id)
            .execute(&pool)
            .await
            .unwrap();

        let mismatches = [
            ("systemCode", serde_json::json!("add2e")),
            ("schemaKey", serde_json::json!("fixture_system.unknown")),
            ("schemaVersion", serde_json::json!(2)),
            (
                "libraryId",
                serde_json::json!("50000000-0000-4000-8000-000000000099"),
            ),
            ("rowVersion", serde_json::json!(2)),
            ("status", serde_json::json!("archived")),
        ];

        for (index, (field, value)) in mismatches.into_iter().enumerate() {
            let mut document = serde_json::json!({
                "id": format!("50000000-0000-4000-8000-{:012}", index + 2),
                "libraryId": library_id,
                "systemCode": "fixture_system",
                "schemaKey": "fixture_system.monster",
                "schemaVersion": 1,
                "name": format!("Fixture Monster {index}"),
                "status": "active",
                "rowVersion": 1
            });
            document[field] = value;
            let schema_key = document["schemaKey"].as_str().unwrap();
            let schema_version = document["schemaVersion"].as_i64().unwrap();
            let result = sqlx::query("INSERT INTO monsters (id, library_id, name, sort_name, status, schema_key, schema_version, document_json, content_hash, created_at, updated_at, row_version) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, 1)")
                .bind(document["id"].as_str().unwrap())
                .bind(library_id)
                .bind(document["name"].as_str().unwrap())
                .bind("fixture monster")
                .bind(schema_key)
                .bind(schema_version)
                .bind(document.to_string())
                .bind("b".repeat(64))
                .bind("2026-12-04T00:00:00Z")
                .bind("2026-12-04T00:00:00Z")
                .execute(&pool)
                .await;
            assert!(result.is_err(), "trigger must reject {field} mismatch");
        }
    }

    #[tokio::test]
    async fn projection_backfill_completes_empty_and_mixed_system_databases_without_rewriting_documents()
     {
        let empty = test_pool().await;
        super::MIGRATOR.run(&empty).await.unwrap();
        assert!(
            crate::monster_projection::run_backfill(&empty, system_registry::registry())
                .await
                .unwrap()
        );
        assert_eq!(
            crate::monster_projection::status(&empty)
                .await
                .unwrap()
                .state,
            "complete"
        );

        let mixed = test_pool().await;
        super::MIGRATOR.run(&mixed).await.unwrap();
        insert_legacy_monster(&mixed, "add2e").await;
        insert_legacy_monster(&mixed, "shadowlords3e").await;
        let documents_before: Vec<String> =
            sqlx::query_scalar("SELECT document_json FROM monsters ORDER BY id")
                .fetch_all(&mixed)
                .await
                .unwrap();

        assert!(
            crate::monster_projection::run_backfill(&mixed, system_registry::registry())
                .await
                .unwrap()
        );
        let indexed: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM monster_index")
            .fetch_one(&mixed)
            .await
            .unwrap();
        assert_eq!(indexed, 2);
        let facets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM monster_facets")
            .fetch_one(&mixed)
            .await
            .unwrap();
        assert!(facets > 0);
        let documents_after: Vec<String> =
            sqlx::query_scalar("SELECT document_json FROM monsters ORDER BY id")
                .fetch_all(&mixed)
                .await
                .unwrap();
        assert_eq!(documents_after, documents_before);
    }

    #[tokio::test]
    async fn unavailable_system_does_not_block_backfill_and_returning_module_rebuilds_projections()
    {
        let pool = test_pool().await;
        super::MIGRATOR.run(&pool).await.unwrap();

        // Seed the unavailable module in the catalog, then simulate a build without it.
        let fixture_registry = SystemRegistry::new(&FIXTURE_MODULES);
        super::sync_system_catalog(&pool, &fixture_registry)
            .await
            .unwrap();
        super::sync_system_catalog(&pool, system_registry::registry())
            .await
            .unwrap();

        // More unavailable rows than one batch sort before an installed system. This guards
        // against a skipped first page starving records later in the collection.
        let fixture_records = insert_fixture_system_monsters(&pool, 205).await;
        insert_legacy_monster(&pool, "add2e").await;
        let documents_before: Vec<(String, String)> =
            sqlx::query_as("SELECT id, document_json FROM monsters ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();

        // Recover databases where an earlier build incorrectly made a missing module a
        // global deterministic backfill failure.
        let legacy_failure = serde_json::json!({
            "monsterId": fixture_records[0].0,
            "systemCode": "fixture_system",
            "errorCode": "SYSTEM_NOT_INSTALLED",
            "message": "The module is not installed.",
            "failedAt": "2026-12-04T00:00:00Z",
            "correlationId": "legacy-missing-module"
        });
        sqlx::query("INSERT INTO app_meta (key, value) VALUES ('projection_backfill_v1_state', 'failed') ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO app_meta (key, value) VALUES ('projection_backfill_v1_failure', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(legacy_failure.to_string())
            .execute(&pool)
            .await
            .unwrap();

        assert!(
            crate::monster_projection::run_backfill(&pool, system_registry::registry())
                .await
                .unwrap()
        );
        assert_eq!(
            crate::monster_projection::status(&pool)
                .await
                .unwrap()
                .state,
            "complete",
            "the installed portion of the collection is ready"
        );
        crate::monster_projection::ensure_ready(&pool)
            .await
            .expect("an unavailable module must not put other libraries in read-only mode");

        let available_indexed: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM monster_index mi JOIN monsters m ON m.id = mi.monster_id JOIN libraries l ON l.id = m.library_id WHERE l.system_code = 'add2e'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(available_indexed, 1, "later installed rows are not starved");
        let unavailable_indexed: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM monster_index mi JOIN monsters m ON m.id = mi.monster_id JOIN libraries l ON l.id = m.library_id WHERE l.system_code = 'fixture_system'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(
            unavailable_indexed, 0,
            "unavailable records remain unprojected"
        );
        let unavailable_system_enabled: i64 =
            sqlx::query_scalar("SELECT enabled FROM systems WHERE code = 'fixture_system'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            unavailable_system_enabled, 0,
            "catalog marks the module unavailable"
        );
        let docs_after_unavailable: Vec<(String, String)> =
            sqlx::query_as("SELECT id, document_json FROM monsters ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(docs_after_unavailable, documents_before);

        // On the next run with the module present, the complete state is re-scanned for
        // unprojected rows and both the text index and facets are reconstructed.
        super::sync_system_catalog(&pool, &fixture_registry)
            .await
            .unwrap();
        assert!(
            crate::monster_projection::run_backfill(&pool, &fixture_registry)
                .await
                .unwrap()
        );
        let returning_indexed: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM monster_index mi JOIN monsters m ON m.id = mi.monster_id JOIN libraries l ON l.id = m.library_id WHERE l.system_code = 'fixture_system'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(returning_indexed, fixture_records.len() as i64);
        let returning_facets: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM monster_facets mf JOIN monsters m ON m.id = mf.monster_id JOIN libraries l ON l.id = m.library_id WHERE l.system_code = 'fixture_system' AND mf.facet_key = 'tag' AND mf.facet_value = 'fixture'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(returning_facets, fixture_records.len() as i64);
        let docs_after_return: Vec<(String, String)> =
            sqlx::query_as("SELECT id, document_json FROM monsters ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(docs_after_return, documents_before);
    }

    #[tokio::test]
    async fn failed_projection_backfill_stays_read_only_until_explicit_retry_after_repair() {
        let pool = test_pool().await;
        super::MIGRATOR.run(&pool).await.unwrap();
        insert_legacy_monster(&pool, "add2e").await;
        let id: String = sqlx::query_scalar("SELECT id FROM monsters LIMIT 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        let saved_document: String =
            sqlx::query_scalar("SELECT document_json FROM monsters WHERE id = ?")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap();
        let mut invalid: Value = serde_json::from_str(&saved_document).unwrap();
        invalid["unexpectedProjectionTestField"] = serde_json::json!(true);
        sqlx::query("UPDATE monsters SET document_json = ? WHERE id = ?")
            .bind(invalid.to_string())
            .bind(&id)
            .execute(&pool)
            .await
            .unwrap();

        assert!(
            !crate::monster_projection::run_backfill(&pool, system_registry::registry())
                .await
                .unwrap()
        );
        let failed = crate::monster_projection::status(&pool).await.unwrap();
        assert_eq!(failed.state, "failed");
        assert_eq!(failed.failure.unwrap().monster_id, id);
        assert!(
            crate::monster_projection::ensure_ready(&pool)
                .await
                .is_err()
        );

        sqlx::query("UPDATE monsters SET document_json = ? WHERE id = ?")
            .bind(saved_document)
            .bind(&id)
            .execute(&pool)
            .await
            .unwrap();
        assert!(
            crate::monster_projection::retry(&pool, system_registry::registry())
                .await
                .unwrap()
        );
        assert_eq!(
            crate::monster_projection::status(&pool)
                .await
                .unwrap()
                .state,
            "complete"
        );
        let indexed: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM monster_index WHERE monster_id = ?")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(indexed, 1);
    }
}
