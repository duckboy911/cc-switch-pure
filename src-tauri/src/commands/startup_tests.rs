use std::future::Future;
use std::sync::{mpsc, Arc};
use std::task::Context;
use std::time::Duration;

use tauri::Manager;

use crate::app_config::AppType;
use crate::database::Database;
use crate::provider::Provider;
use crate::store::AppState;
use crate::test_support;

pub(super) struct TestHome {
    _home: test_support::TestHome,
}

impl TestHome {
    pub(super) fn new() -> Self {
        Self {
            _home: test_support::TestHome::new(),
        }
    }
}

/// Hold the database connection mutex, then poll the actual command.
/// It must yield before the lock is released, including on a single-thread runtime.
fn while_connection_locked<F: Future>(db: &Arc<Database>, name: &str, command: F) -> F::Output {
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let db = db.clone();
    let holder = std::thread::spawn(move || {
        let _guard = db.conn.lock().unwrap();
        locked_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).is_ok()
    });
    locked_rx.recv_timeout(Duration::from_secs(5)).unwrap();

    let mut command = std::pin::pin!(command);
    let first_poll = command
        .as_mut()
        .poll(&mut Context::from_waker(futures::task::noop_waker_ref()));
    let _ = release_tx.send(());
    let released_by_caller = holder.join().unwrap();
    assert!(
        released_by_caller,
        "{name} blocked its polling thread on the database lock"
    );
    assert!(
        first_poll.is_pending(),
        "{name} must wait asynchronously for the database"
    );

    tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(5), command)
            .await
            .unwrap_or_else(|_| panic!("{name} did not complete after releasing the database"))
    })
}

#[test]
#[serial_test::serial]
fn startup_database_commands_yield_during_db_contention() {
    let _home = TestHome::new();
    let db = Arc::new(Database::memory().unwrap());
    let claude = Provider::with_id(
        "test-claude".into(),
        "Test Claude".into(),
        serde_json::json!({}),
        None,
    );
    let codex = Provider::with_id(
        "test-codex".into(),
        "Test Codex".into(),
        serde_json::json!({ "auth": {}, "config": "" }),
        None,
    );
    db.save_provider(&AppType::Claude, &claude).unwrap();
    db.set_current_provider(&AppType::Claude, &claude.id)
        .unwrap();
    db.save_provider(&AppType::Codex, &codex).unwrap();

    let app = tauri::test::mock_builder()
        .manage(AppState::new(db.clone()))
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();

    macro_rules! query {
        ($name:ident $(, $arg:expr)*) => {
            while_connection_locked(&db, stringify!($name), super::$name(app.state() $(, $arg)*))
                .unwrap()
        };
    }

    let providers = query!(get_providers, "claude".into());
    assert_eq!(providers[&claude.id].name, claude.name);
    assert_eq!(query!(get_current_provider, "claude".into()), claude.id);
    let mode = query!(get_app_mode, "claude".into());
    assert_eq!(mode.mode, "direct");
    assert_eq!(mode.direct_provider_id, Some(claude.id.clone()));

    assert_eq!(query!(get_global_proxy_url), None);
    assert!(query!(get_custom_endpoints, "claude".into(), claude.id.clone()).is_empty());

    query!(delete_provider, "codex".into(), codex.id.clone());
    assert!(db
        .get_provider_by_id(&codex.id, &AppType::Codex)
        .unwrap()
        .is_none());

    // Validation errors must still reach the caller after moving work off-thread.
    assert!(
        tauri::async_runtime::block_on(super::get_providers(app.state(), "invalid".into()))
            .is_err()
    );
    assert!(tauri::async_runtime::block_on(super::get_custom_endpoints(
        app.state(),
        "invalid".into(),
        claude.id
    ))
    .is_err());
}
