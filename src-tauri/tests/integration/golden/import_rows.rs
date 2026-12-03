//! ① 首启导入写出的 DB 原始行（Claude Code + Codex）。

use cc_switch_pure_lib::{import_default_config_test_hook, AppType};

use crate::golden::util::{assert_golden, dump_provider_rows, write_home_file};
use crate::support::{create_test_state, reset_test_fs, test_mutex};

/// 首启：先把 live 导入成 `default`，再 seed 官方预设（顺序同 `lib.rs` 的启动流程）。
fn first_run_import(app: AppType, snapshot: &str, settings_sort: &[&str]) {
    let state = create_test_state().expect("create test state");
    import_default_config_test_hook(&state, app.clone()).expect("import live config");
    state
        .db
        .init_default_official_providers()
        .expect("seed official providers");
    let snippet = state
        .db
        .get_config_snippet(&app)
        .expect("read common config snippet");
    let dump = format!(
        "{}\ncommon config snippet: {}\n",
        dump_provider_rows(&app, str::to_string, settings_sort),
        snippet.as_deref().unwrap_or("NULL"),
    );
    assert_golden(snapshot, &dump);
}

#[test]
fn first_run_claude_rows() {
    let _guard = test_mutex().lock().unwrap_or_else(|e| e.into_inner());
    reset_test_fs();
    write_home_file(
        ".claude/settings.json",
        r#"{
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "sk-live",
    "ANTHROPIC_BASE_URL": "https://relay.example",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"
  },
  "permissions": {
    "allow": ["Bash(git status)"]
  },
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "say done" }] }]
  },
  "enabledPlugins": {
    "example@marketplace": true
  },
  "model": "opus",
  "statusLine": { "type": "command", "command": "~/.claude/statusline.sh" }
}"#,
    );
    first_run_import(AppType::Claude, "rows/first-run-claude.txt", &[]);
}

#[test]
fn first_run_codex_rows() {
    let _guard = test_mutex().lock().unwrap_or_else(|e| e.into_inner());
    reset_test_fs();
    write_home_file(".codex/auth.json", r#"{"OPENAI_API_KEY":"sk-live"}"#);
    write_home_file(
        ".codex/config.toml",
        r#"model_provider = "relay"
model = "gpt-5-codex"
model_reasoning_effort = "high"

[model_providers.relay]
name = "relay"
base_url = "https://relay.example/v1"
wire_api = "responses"

[projects."/Users/me/repo"]
trust_level = "trusted"

[mcp_servers.external]
command = "external"
"#,
    );
    first_run_import(AppType::Codex, "rows/first-run-codex.txt", &[]);
}
