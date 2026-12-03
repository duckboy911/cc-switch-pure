use cc_switch_pure_lib::AppType;

use crate::support::{create_test_state, ensure_test_home, reset_test_fs, test_mutex};

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn proxy_config_and_takeover_status_support_claude_and_codex() {
    let _guard = test_mutex().lock().unwrap_or_else(|e| e.into_inner());
    reset_test_fs();
    let _home = ensure_test_home();

    let state = create_test_state().expect("create test state");

    let mut global = state
        .db
        .get_global_proxy_config()
        .await
        .expect("read global proxy config");
    global.listen_port = 16789;
    state
        .db
        .update_global_proxy_config(global.clone())
        .await
        .expect("update global proxy config");

    let reloaded = state
        .db
        .get_global_proxy_config()
        .await
        .expect("reload global proxy config");
    assert_eq!(reloaded.listen_port, 16789);

    for app in [AppType::Claude, AppType::Codex] {
        let cfg = state
            .db
            .get_proxy_config_for_app(&app)
            .await
            .expect("read app proxy config");
        assert!(!cfg.enabled);
    }

    let takeover = state
        .proxy_service
        .get_takeover_status()
        .await
        .expect("read proxy takeover status");
    assert!(!takeover.claude);
    assert!(!takeover.codex);
}
