use std::sync::Arc;
use std::time::Duration;

use tauri::Manager;

use super::startup_tests::TestHome;
use crate::app_config::AppType;
use crate::database::Database;
use crate::provider::Provider;
use crate::store::AppState;

#[test]
#[serial_test::serial]
fn claude_and_codex_provider_commands_handle_concurrent_access() {
    let _home = TestHome::new();
    let db = Arc::new(Database::memory().unwrap());
    let app = tauri::test::mock_builder()
        .manage(AppState::new(db.clone()))
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();

    for app_type in ["claude", "codex"] {
        let provider = Provider::with_id(
            "temp-provider".into(),
            "Temp".into(),
            serde_json::json!({}),
            None,
        );
        let app_enum = app_type.parse::<AppType>().unwrap();
        db.save_provider(&app_enum, &provider).unwrap();

        let listed = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                Duration::from_secs(5),
                super::get_providers(app.state(), app_type.into()),
            )
            .await
            .unwrap()
            .unwrap()
        });
        assert!(listed.contains_key(&provider.id));

        let deleted = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                Duration::from_secs(5),
                super::delete_provider(app.state(), app_type.into(), provider.id.clone()),
            )
            .await
            .unwrap()
            .unwrap()
        });
        assert!(deleted);
        assert!(db
            .get_provider_by_id(&provider.id, &app_enum)
            .unwrap()
            .is_none());
    }
}
