use super::*;
use crate::app_config::{AppType, CommonConfigSnippets, MultiAppConfig};
use crate::provider::{Provider, ProviderManager, ProviderMeta};
use crate::settings::CustomEndpoint;
use rusqlite::Connection;
use serde_json::json;
use std::collections::HashMap;

#[test]
fn schema_creates_all_eleven_tables() -> Result<(), AppError> {
    let db = Database::memory().expect("memory db");
    let conn = lock_conn!(db.conn);

    let mut stmt = conn
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .unwrap();
    let tables: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();

    assert_eq!(
        tables,
        vec![
            "model_pricing",
            "provider_endpoints",
            "provider_health",
            "providers",
            "proxy_config",
            "proxy_live_backup",
            "proxy_request_logs",
            "session_log_sync",
            "session_usage_dedup",
            "settings",
            "usage_daily_rollups",
        ]
    );

    let proxy_apps: Vec<String> = conn
        .prepare("SELECT app_type FROM proxy_config ORDER BY app_type")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(proxy_apps, vec!["claude", "codex"]);

    let pricing_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM model_pricing", [], |row| row.get(0))
        .unwrap();
    assert!(pricing_count > 0, "model_pricing must be seeded");
    Ok(())
}

#[test]
fn schema_migration_upgrades_v1_to_v2() -> Result<(), AppError> {
    let conn = Connection::open_in_memory().expect("open memory db");
    // 模拟 v1（v0.1.0 / v0.1.1）数据库：仅含 6 张核心表且 proxy_config 无计费列
    conn.execute_batch(
        "CREATE TABLE providers (
            id TEXT NOT NULL,
            app_type TEXT NOT NULL,
            name TEXT NOT NULL,
            settings_config TEXT NOT NULL,
            website_url TEXT,
            category TEXT,
            created_at INTEGER,
            sort_index INTEGER,
            notes TEXT,
            icon TEXT,
            icon_color TEXT,
            meta TEXT NOT NULL DEFAULT '{}',
            is_current BOOLEAN NOT NULL DEFAULT 0,
            in_failover_queue BOOLEAN NOT NULL DEFAULT 0,
            PRIMARY KEY (id, app_type)
        );
        CREATE TABLE provider_endpoints (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider_id TEXT NOT NULL,
            app_type TEXT NOT NULL,
            url TEXT NOT NULL,
            added_at INTEGER
        );
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE proxy_config (
            app_type TEXT PRIMARY KEY CHECK (app_type IN ('claude','codex')),
            proxy_enabled INTEGER NOT NULL DEFAULT 0,
            listen_address TEXT NOT NULL DEFAULT '127.0.0.1',
            listen_port INTEGER NOT NULL DEFAULT 15721,
            enable_logging INTEGER NOT NULL DEFAULT 1,
            enabled INTEGER NOT NULL DEFAULT 0,
            auto_failover_enabled INTEGER NOT NULL DEFAULT 0,
            max_retries INTEGER NOT NULL DEFAULT 3,
            streaming_first_byte_timeout INTEGER NOT NULL DEFAULT 60,
            streaming_idle_timeout INTEGER NOT NULL DEFAULT 120,
            non_streaming_timeout INTEGER NOT NULL DEFAULT 600,
            circuit_failure_threshold INTEGER NOT NULL DEFAULT 4,
            circuit_success_threshold INTEGER NOT NULL DEFAULT 2,
            circuit_timeout_seconds INTEGER NOT NULL DEFAULT 60,
            circuit_error_rate_threshold REAL NOT NULL DEFAULT 0.6,
            circuit_min_requests INTEGER NOT NULL DEFAULT 10,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO proxy_config (app_type) VALUES ('claude'), ('codex');
        CREATE TABLE provider_health (
            provider_id TEXT NOT NULL,
            app_type TEXT NOT NULL,
            is_healthy INTEGER NOT NULL DEFAULT 1,
            consecutive_failures INTEGER NOT NULL DEFAULT 0,
            last_success_at TEXT,
            last_failure_at TEXT,
            last_error TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (provider_id, app_type)
        );
        CREATE TABLE proxy_live_backup (
            app_type TEXT PRIMARY KEY,
            original_config TEXT NOT NULL,
            backed_up_at TEXT NOT NULL
        );
        PRAGMA user_version = 1;",
    )
    .expect("create v1 schema");

    Database::apply_schema_migrations_on_conn(&conn)?;
    assert_eq!(Database::get_user_version(&conn)?, SCHEMA_VERSION);

    for table in [
        "proxy_request_logs",
        "model_pricing",
        "usage_daily_rollups",
        "session_log_sync",
        "session_usage_dedup",
    ] {
        assert!(
            Database::table_exists(&conn, table)?,
            "missing v2 usage table {table}"
        );
    }

    assert!(Database::has_column(
        &conn,
        "proxy_config",
        "default_cost_multiplier"
    )?);
    assert!(Database::has_column(
        &conn,
        "proxy_config",
        "pricing_model_source"
    )?);

    let (multiplier, source): (String, String) = conn.query_row(
        "SELECT default_cost_multiplier, pricing_model_source FROM proxy_config WHERE app_type = 'claude'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    assert_eq!(multiplier, "1");
    assert_eq!(source, "response");

    let pricing_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM model_pricing", [], |row| row.get(0))?;
    assert!(pricing_count > 0, "v1 -> v2 migration must seed model_pricing");
    Ok(())
}

#[test]
fn schema_migration_sets_user_version_when_missing() {
    let conn = Connection::open_in_memory().expect("open memory db");
    Database::create_tables_on_conn(&conn).expect("create tables");
    assert_eq!(Database::get_user_version(&conn).unwrap(), 0);

    Database::apply_schema_migrations_on_conn(&conn).expect("migrate");
    assert_eq!(Database::get_user_version(&conn).unwrap(), SCHEMA_VERSION);
}

#[test]
fn schema_migration_rejects_future_version() {
    let conn = Connection::open_in_memory().expect("open memory db");
    Database::create_tables_on_conn(&conn).expect("create tables");
    Database::set_user_version(&conn, SCHEMA_VERSION + 1).expect("set future version");

    let err = Database::apply_schema_migrations_on_conn(&conn)
        .expect_err("future version must be rejected");
    assert!(err.to_string().contains("版本过新"));
}

#[test]
fn schema_migration_adds_missing_columns_for_providers() {
    let conn = Connection::open_in_memory().expect("open memory db");
    conn.execute_batch(
        "CREATE TABLE providers (
            id TEXT NOT NULL,
            app_type TEXT NOT NULL,
            name TEXT NOT NULL,
            settings_config TEXT NOT NULL,
            website_url TEXT,
            PRIMARY KEY (id, app_type)
        );",
    )
    .expect("create minimal providers table");

    Database::apply_schema_migrations_on_conn(&conn).expect("migrate");
    for col in [
        "category",
        "created_at",
        "sort_index",
        "notes",
        "icon",
        "icon_color",
        "meta",
        "is_current",
        "in_failover_queue",
    ] {
        assert!(
            Database::has_column(&conn, "providers", col).unwrap(),
            "missing column providers.{col}"
        );
    }
    assert_eq!(Database::get_user_version(&conn).unwrap(), SCHEMA_VERSION);
}

#[test]
fn json_migration_accepts_minimal_config() {
    let db = Database::memory().expect("memory db");
    let config = MultiAppConfig::default();
    db.migrate_from_json(&config).expect("migrate empty config");
    assert!(db.get_all_providers(&AppType::Claude).unwrap().is_empty());
    assert!(db.get_all_providers(&AppType::Codex).unwrap().is_empty());
}

#[test]
fn json_migration_imports_provider_data_and_common_snippets() {
    let db = Database::memory().expect("memory db");

    let mut provider = Provider::with_id(
        "p1".to_string(),
        "Test Claude".to_string(),
        json!({"env": {"ANTHROPIC_BASE_URL": "https://api.example.com"}}),
        Some("https://example.com".to_string()),
    );
    provider.meta = Some(ProviderMeta {
        custom_endpoints: HashMap::from([(
            "https://backup.example.com".to_string(),
            CustomEndpoint {
                url: "https://backup.example.com".to_string(),
                added_at: 123,
                last_used: None,
            },
        )]),
        ..Default::default()
    });

    let mut claude_mgr = ProviderManager::default();
    claude_mgr.providers.insert("p1".to_string(), provider);
    claude_mgr.current = "p1".to_string();

    let mut apps = HashMap::new();
    apps.insert("claude".to_string(), claude_mgr);
    apps.insert("codex".to_string(), ProviderManager::default());

    let config = MultiAppConfig {
        version: 2,
        apps,
        common_config_snippets: CommonConfigSnippets {
            claude: Some("{\"env\":{}}".to_string()),
            codex: Some("model = \"gpt-5\"".to_string()),
        },
        claude_common_config_snippet: None,
    };

    db.migrate_from_json(&config).expect("migrate");

    let loaded = db
        .get_provider_by_id("p1", &AppType::Claude)
        .unwrap()
        .expect("migrated provider");
    assert_eq!(loaded.name, "Test Claude");
    let current_id: Option<String> = {
        let conn = db.conn.lock().unwrap();
        conn.query_row(
            "SELECT id FROM providers WHERE app_type = 'claude' AND is_current = 1 LIMIT 1",
            [],
            |row| row.get(0),
        )
        .ok()
    };
    assert_eq!(current_id.as_deref(), Some("p1"));
    let all_claude = db.get_all_providers(&AppType::Claude).unwrap();
    assert_eq!(
        all_claude
            .get("p1")
            .unwrap()
            .meta
            .as_ref()
            .unwrap()
            .custom_endpoints
            .len(),
        1
    );
    assert_eq!(
        db.get_config_snippet(&AppType::Claude).unwrap().as_deref(),
        Some("{\"env\":{}}")
    );
    assert_eq!(
        db.get_config_snippet(&AppType::Codex).unwrap().as_deref(),
        Some("model = \"gpt-5\"")
    );
}

#[test]
fn ensure_incremental_auto_vacuum_rebuilds_existing_file_db() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("legacy.db");
    let conn = Connection::open(&db_path).expect("open db");
    Database::create_tables_on_conn(&conn).expect("create tables");
    assert_eq!(Database::get_auto_vacuum_mode(&conn).unwrap(), 0);

    let rebuilt = Database::ensure_incremental_auto_vacuum_on_conn(&conn).expect("rebuild");
    assert!(rebuilt);
    assert_eq!(Database::get_auto_vacuum_mode(&conn).unwrap(), 2);

    let rebuilt_again =
        Database::ensure_incremental_auto_vacuum_on_conn(&conn).expect("second call");
    assert!(!rebuilt_again);
}

#[test]
fn incremental_vacuum_reclaims_entire_freelist() -> Result<(), AppError> {
    let db = Database::memory().expect("memory db");
    let conn = lock_conn!(db.conn);
    let payload = "x".repeat(64 * 1024);
    for i in 0..10 {
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)",
            rusqlite::params![format!("k{i}"), &payload],
        )
        .unwrap();
    }
    conn.execute("DELETE FROM settings", []).unwrap();
    Database::incremental_vacuum_on_conn(&conn).expect("vacuum");
    let freelist: i64 = conn
        .query_row("PRAGMA freelist_count;", [], |row| row.get(0))
        .unwrap();
    assert_eq!(freelist, 0);
    Ok(())
}

#[test]
fn recovers_after_a_panic_poisons_the_connection_lock() {
    let db = Database::memory().expect("memory db");
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let conn = db.conn.lock().unwrap();
        conn.execute_batch("BEGIN; INSERT INTO settings (key, value) VALUES ('aborted', '1');")
            .unwrap();
        panic!("simulated panic while holding lock");
    }));

    assert!(db.conn.is_poisoned());
    assert_eq!(db.get_setting("aborted").unwrap(), None);
    assert!(!db.conn.is_poisoned());
    db.set_setting("after", "ok").unwrap();
    assert_eq!(db.get_setting("after").unwrap().as_deref(), Some("ok"));
}

#[tokio::test]
async fn proxy_dao_calls_survive_a_poisoned_lock() {
    let db = Database::memory().expect("memory db");
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = db.conn.lock().unwrap();
        panic!("poison lock");
    }));

    let cfg = db.get_proxy_config_for_app(&AppType::Claude).await.unwrap();
    assert_eq!(cfg.app_type, "claude");
    assert!(!db.conn.is_poisoned());
}
