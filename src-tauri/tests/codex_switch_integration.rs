use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CodexProviderSettings, CoreError,
    CreateProviderInput, EnvironmentPaths, ProviderSpec, SwitchService, TargetAgent,
    UpdateProviderInput,
};
use serde_json::Value;
use tempfile::TempDir;
use toml_edit::DocumentMut;

fn test_paths(tmp: &TempDir) -> EnvironmentPaths {
    EnvironmentPaths::new(
        tmp.path().join("app-data"),
        tmp.path().join("claude-config"),
        tmp.path().join("codex-config"),
    )
}

fn codex_relay_input(
    name: &str,
    base_url: &str,
    api_key: &str,
    wire_api: &str,
    model: Option<&str>,
    model_reasoning_effort: Option<&str>,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
            base_url: base_url.to_string(),
            api_key: api_key.to_string(),
            wire_api: wire_api.to_string(),
            model: model.map(str::to_string),
            model_reasoning_effort: model_reasoning_effort.map(str::to_string),
        }),
    }
}

fn codex_official_input(
    name: &str,
    api_key: &str,
    model: Option<&str>,
    model_reasoning_effort: Option<&str>,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
            api_key: api_key.to_string(),
            model: model.map(str::to_string),
            model_reasoning_effort: model_reasoning_effort.map(str::to_string),
        }),
    }
}

fn claude_relay_input(name: &str, base_url: &str, api_key: &str) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
            base_url: base_url.to_string(),
            api_key: api_key.to_string(),
            auth_field: ClaudeAuthField::AnthropicAuthToken,
            models: ClaudeModelConfig::default(),
        }),
    }
}

fn parse_toml(path: &Path) -> DocumentMut {
    let raw = fs::read_to_string(path).expect("read toml");
    raw.parse::<DocumentMut>().expect("valid toml")
}

fn has_temp_files(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries
        .flatten()
        .any(|entry| entry.file_name().to_string_lossy().contains(".tmp."))
}

#[cfg(unix)]
fn file_mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    let meta = fs::metadata(path).expect("read metadata");
    meta.permissions().mode() & 0o777
}

#[test]
fn environment_paths_honors_codex_home_and_falls_back_to_home() {
    let tmp = TempDir::new().expect("tempdir");
    let home = tmp.path().join("home");
    let custom_codex = tmp.path().join("custom-codex");

    let custom_str = format!("  {}  ", custom_codex.display());
    let with_env = EnvironmentPaths::resolve_from_env(home.clone(), |key| match key {
        "CODEX_HOME" => Some(custom_str.clone()),
        _ => None,
    });
    assert_eq!(
        with_env.codex_live_config_path(),
        custom_codex.join("config.toml")
    );
    assert_eq!(
        with_env.codex_auth_config_path(),
        custom_codex.join("auth.json")
    );

    let blank_env = EnvironmentPaths::resolve_from_env(home.clone(), |key| match key {
        "CODEX_HOME" => Some("   ".to_string()),
        _ => None,
    });
    assert_eq!(
        blank_env.codex_live_config_path(),
        home.join(".codex").join("config.toml")
    );
    assert_eq!(
        blank_env.codex_auth_config_path(),
        home.join(".codex").join("auth.json")
    );

    // End-to-end Codex Switch writes to CODEX_HOME, not ~/.codex.
    let service = SwitchService::new(with_env);
    let added = service
        .add_provider(codex_relay_input(
            "自定义目录 Codex",
            "https://codex-custom.example.com/v1",
            "sk-codex-custom",
            "responses",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add codex provider");
    service
        .switch_provider(TargetAgent::Codex, &added.providers[0].id)
        .expect("switch codex provider");

    assert!(custom_codex.join("config.toml").exists());
    assert!(!home.join(".codex").join("config.toml").exists());
}

#[test]
fn add_codex_providers_persists_independently_from_claude_without_touching_live_configs() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    // Validation rejects invalid Codex inputs without creating store file.
    let invalid_url = codex_relay_input("中转", "ftp://bad.example.com", "sk-key", "", None, None);
    assert!(matches!(
        service.add_provider(invalid_url),
        Err(CoreError::Validation(_))
    ));

    let empty_key = codex_official_input("官方", "   ", Some("gpt-5.4"), None);
    assert!(matches!(
        service.add_provider(empty_key),
        Err(CoreError::Validation(_))
    ));

    let invalid_wire = codex_relay_input(
        "中转",
        "https://relay.example.com/v1",
        "sk-key",
        "bad wire",
        None,
        None,
    );
    assert!(matches!(
        service.add_provider(invalid_wire),
        Err(CoreError::Validation(_))
    ));
    assert!(!paths.store_file().exists());

    // Add both Claude Code and Codex Providers; verify strict isolation.
    let claude_snap = service
        .add_provider(claude_relay_input(
            "Claude 主力",
            "https://claude.example.com",
            "sk-ant-111",
        ))
        .expect("add claude");
    service
        .switch_provider(TargetAgent::ClaudeCode, &claude_snap.providers[0].id)
        .expect("switch claude");

    let codex_relay = service
        .add_provider(codex_relay_input(
            "  Codex 中转  ",
            "  https://codex.relay.example.com/v1  ",
            "  sk-codex-relay-123  ",
            "   ",
            Some("  gpt-5.4  "),
            Some("  high  "),
        ))
        .expect("add codex relay");
    assert_eq!(codex_relay.target_agent, TargetAgent::Codex);
    assert_eq!(codex_relay.active_provider_id, None);
    assert_eq!(codex_relay.providers.len(), 1);
    assert_eq!(codex_relay.providers[0].name, "Codex 中转");
    assert_eq!(
        codex_relay.providers[0].spec,
        ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
            base_url: "https://codex.relay.example.com/v1".to_string(),
            api_key: "sk-codex-relay-123".to_string(),
            wire_api: "responses".to_string(),
            model: Some("gpt-5.4".to_string()),
            model_reasoning_effort: Some("high".to_string()),
        })
    );

    let codex_both = service
        .add_provider(codex_official_input(
            "OpenAI 官方",
            "sk-openai-official-456",
            Some("gpt-5.4"),
            Some("   "),
        ))
        .expect("add codex official");
    assert_eq!(codex_both.providers.len(), 2);
    assert_eq!(
        codex_both.providers[1].spec,
        ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
            api_key: "sk-openai-official-456".to_string(),
            model: Some("gpt-5.4".to_string()),
            model_reasoning_effort: None,
        })
    );

    // Codex Live Configs untouched until an explicit Switch.
    assert!(!paths.codex_live_config_path().exists());
    assert!(!paths.codex_auth_config_path().exists());

    // Claude snapshot remains isolated with its own Active Provider.
    let claude_after = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude snapshot");
    assert_eq!(claude_after.providers.len(), 1);
    assert_eq!(
        claude_after.active_provider_id.as_deref(),
        Some(claude_snap.providers[0].id.as_str())
    );

    #[cfg(unix)]
    assert_eq!(file_mode(&paths.store_file()), 0o600);

    // Reload from a fresh SwitchService confirms persistence.
    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::Codex)
        .expect("reload codex");
    assert_eq!(reloaded.providers, codex_both.providers);
    assert_eq!(reloaded.active_provider_id, None);
}

#[test]
fn switch_codex_relay_creates_missing_dirs_normalizes_custom_table_and_leaves_auth_untouched() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let added = service
        .add_provider(codex_relay_input(
            "高速 Codex 中转",
            "https://codex-fast.example.com/v1",
            "sk-codex-fast-9988",
            "responses",
            Some("gpt-5.4"),
            Some("medium"),
        ))
        .expect("add codex relay");
    let provider_id = added.providers[0].id.clone();

    let switched = service
        .switch_provider(TargetAgent::Codex, &provider_id)
        .expect("switch codex relay");
    assert_eq!(
        switched.active_provider_id.as_deref(),
        Some(provider_id.as_str())
    );

    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();
    assert!(config_path.exists());
    assert!(
        !auth_path.exists(),
        "relay switch must never create auth.json"
    );
    assert!(!has_temp_files(&paths.codex_config_dir));

    #[cfg(unix)]
    assert_eq!(file_mode(&config_path), 0o600);

    let raw = fs::read_to_string(&config_path).expect("read config.toml");
    assert!(
        !raw.contains("\n[model_providers]\n") && !raw.starts_with("[model_providers]\n"),
        "implicit parent table must not emit a bare [model_providers] header: {raw}"
    );

    let doc = raw.parse::<DocumentMut>().expect("valid toml");
    assert_eq!(doc["model_provider"].as_str(), Some("custom"));
    assert_eq!(doc["model"].as_str(), Some("gpt-5.4"));
    assert_eq!(doc["model_reasoning_effort"].as_str(), Some("medium"));

    let custom = doc["model_providers"]["custom"]
        .as_table()
        .expect("custom provider table");
    assert_eq!(custom["name"].as_str(), Some("高速 Codex 中转"));
    assert_eq!(
        custom["base_url"].as_str(),
        Some("https://codex-fast.example.com/v1")
    );
    assert_eq!(custom["wire_api"].as_str(), Some("responses"));
    assert_eq!(
        custom["experimental_bearer_token"].as_str(),
        Some("sk-codex-fast-9988")
    );
    assert_eq!(custom["requires_openai_auth"].as_bool(), Some(false));

    // Only one First-Write Backup marker exists (for config.toml, never auth.json).
    let backup_entries: Vec<PathBuf> = fs::read_dir(paths.first_write_backup_dir())
        .expect("read backup dir")
        .flatten()
        .map(|e| e.path())
        .collect();
    assert_eq!(backup_entries.len(), 1);
    let marker_name = backup_entries[0].to_string_lossy();
    assert!(marker_name.ends_with("config.toml.source"));
}

#[test]
fn switch_codex_relay_preserves_toml_comments_non_owned_tables_and_cleans_legacy_keys() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    let original = r#"# User top-level Codex settings
approval_policy = "on-request" # preserve inline comment
sandbox_mode = "workspace-write"
model = "old-model" # preserve model comment
disable_response_storage = true
openai_base_url = "https://legacy-openai.example.com"
base_url = "https://legacy-top.example.com"
wire_api = "chat"
experimental_bearer_token = "sk-legacy-top"

# Keep custom section header comment
[model_providers.custom]
name = "Old Relay"
base_url = "https://old-relay.example.com/v1"
wire_api = "responses"
env_key = "STALE_ENV_KEY"

[model_providers.user_local]
name = "My Local Proxy"
base_url = "http://127.0.0.1:11434/v1"

[features]
shell_snapshot = true

[mcp_servers.filesystem]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-filesystem"]
"#;
    let config_path = paths.codex_live_config_path();
    fs::write(&config_path, original).expect("write initial config.toml");

    let service = SwitchService::new(paths);

    // Even when a relay Provider is named after reserved built-in IDs, never create those tables.
    for reserved_name in ["openai", "ollama", "lmstudio"] {
        let added = service
            .add_provider(codex_relay_input(
                reserved_name,
                "https://relay.example.com/v1",
                "sk-codex-reserved-test",
                "chat",
                Some("gpt-5.4"),
                None,
            ))
            .expect("add reserved-named relay");
        let id = added.providers.last().expect("new provider").id.clone();
        service
            .switch_provider(TargetAgent::Codex, &id)
            .expect("switch reserved-named relay");
    }

    let updated_raw = fs::read_to_string(&config_path).expect("read updated config.toml");
    let inline_line = "approval_policy = \"on-request\" # preserve inline comment";
    let model_line = "model = \"gpt-5.4\" # preserve model comment";
    let custom_header = "# Keep custom section header comment";
    assert!(updated_raw.contains("# User top-level Codex settings"));
    assert!(updated_raw.contains(inline_line));
    assert!(updated_raw.contains(model_line));
    assert!(updated_raw.contains(custom_header));

    // [model_providers.custom] stayed in its original position before [mcp_servers.filesystem].
    let custom_pos = updated_raw
        .find("[model_providers.custom]")
        .expect("custom section");
    let mcp_pos = updated_raw
        .find("[mcp_servers.filesystem]")
        .expect("mcp section");
    assert!(
        custom_pos < mcp_pos,
        "existing [model_providers.custom] must keep its position in config.toml"
    );

    let doc = updated_raw.parse::<DocumentMut>().expect("valid toml");
    assert_eq!(doc["model_provider"].as_str(), Some("custom"));
    assert_eq!(doc["model"].as_str(), Some("gpt-5.4"));
    assert!(doc.get("model_reasoning_effort").is_none());

    // All deprecated and conflicting top-level keys are cleaned up.
    for legacy_key in [
        "disable_response_storage",
        "openai_base_url",
        "base_url",
        "wire_api",
        "experimental_bearer_token",
    ] {
        assert!(
            doc.get(legacy_key).is_none(),
            "legacy key must be removed: {legacy_key}"
        );
    }

    // Non-owned settings and tables survive completely intact.
    assert_eq!(doc["approval_policy"].as_str(), Some("on-request"));
    assert_eq!(doc["sandbox_mode"].as_str(), Some("workspace-write"));
    assert_eq!(doc["features"]["shell_snapshot"].as_bool(), Some(true));
    assert_eq!(
        doc["mcp_servers"]["filesystem"]["command"].as_str(),
        Some("npx")
    );

    let providers_table = doc["model_providers"]
        .as_table()
        .expect("model_providers table");
    assert!(providers_table.get("openai").is_none());
    assert!(providers_table.get("ollama").is_none());
    assert!(providers_table.get("lmstudio").is_none());
    assert_eq!(
        providers_table["user_local"]["base_url"].as_str(),
        Some("http://127.0.0.1:11434/v1")
    );

    let custom = providers_table["custom"].as_table().expect("custom table");
    assert_eq!(custom["name"].as_str(), Some("lmstudio"));
    assert_eq!(
        custom["base_url"].as_str(),
        Some("https://relay.example.com/v1")
    );
    assert_eq!(custom["wire_api"].as_str(), Some("chat"));
    assert_eq!(
        custom["experimental_bearer_token"].as_str(),
        Some("sk-codex-reserved-test")
    );
    assert_eq!(custom["requires_openai_auth"].as_bool(), Some(false));
    assert!(custom.get("env_key").is_none());
}

#[test]
fn switch_codex_relay_adapts_requires_openai_auth_without_modifying_auth_json() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(codex_relay_input(
            "Relay Auth Probe",
            "https://relay.example.com/v1",
            "sk-relay-token",
            "responses",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add relay");
    let relay_id = added.providers[0].id.clone();

    const AUTH_META_ONLY: &str =
        r#"{"last_refresh":"2026-01-01T00:00:00Z","tokens":{"account_id":"acct_1"}}"#;
    const AUTH_CHATGPT: &str =
        r#"{"auth_mode":"chatgpt","tokens":{"access_token":"eyJ-access","refresh_token":"rt-1"}}"#;
    const AUTH_API_KEY: &str = r#"{"OPENAI_API_KEY":"sk-official-on-disk"}"#;
    const AUTH_PAT: &str =
        r#"{"auth_mode":"personalAccessToken","personal_access_token":"pat-123"}"#;
    const AUTH_HEADERS: &str = r#"{"auth_mode":"headers","OPENAI_API_KEY":"sk-ignored"}"#;
    const AUTH_UNKNOWN: &str =
        r#"{"auth_mode":"unknownFutureMode","tokens":{"access_token":"eyJ-access"}}"#;
    const AUTH_CHATGPT_SIMPLE: &str =
        r#"{"auth_mode":"chatgpt","tokens":{"access_token":"eyJ-access"}}"#;

    let cases: [(&str, Option<&str>, Option<&str>, bool); 8] = [
        (
            "metadata-only auth.json does not count as login",
            None,
            Some(AUTH_META_ONLY),
            false,
        ),
        (
            "chatgpt oauth tokens set requires_openai_auth = true",
            None,
            Some(AUTH_CHATGPT),
            true,
        ),
        (
            "implicit OPENAI_API_KEY sets requires_openai_auth = true",
            None,
            Some(AUTH_API_KEY),
            true,
        ),
        (
            "personalAccessToken with material sets requires_openai_auth = true",
            None,
            Some(AUTH_PAT),
            true,
        ),
        (
            "headers auth mode sets requires_openai_auth = false",
            None,
            Some(AUTH_HEADERS),
            false,
        ),
        (
            "unrecognized auth mode sets requires_openai_auth = false",
            None,
            Some(AUTH_UNKNOWN),
            false,
        ),
        (
            "malformed auth.json resolves to false without aborting relay switch",
            None,
            Some("{broken json"),
            false,
        ),
        (
            "ephemeral credentials store ignores auth.json on disk",
            Some("cli_auth_credentials_store = \"ephemeral\"\n"),
            Some(AUTH_CHATGPT_SIMPLE),
            false,
        ),
    ];

    for (label, seed_toml, seed_auth, expected_requires) in cases {
        if let Some(toml_text) = seed_toml {
            fs::write(&config_path, toml_text).expect("seed config.toml");
        } else if config_path.exists() {
            fs::write(&config_path, "").expect("reset config.toml");
        }

        if let Some(auth_text) = seed_auth {
            fs::write(&auth_path, auth_text).expect("seed auth.json");
        } else if auth_path.exists() {
            fs::remove_file(&auth_path).expect("remove auth.json");
        }

        service
            .switch_provider(TargetAgent::Codex, &relay_id)
            .expect(label);

        let doc = parse_toml(&config_path);
        assert_eq!(
            doc["model_providers"]["custom"]["requires_openai_auth"].as_bool(),
            Some(expected_requires),
            "case failed: {label}"
        );

        // auth.json must remain byte-for-byte untouched in every relay switch.
        if let Some(auth_text) = seed_auth {
            let after_auth = fs::read_to_string(&auth_path).expect("read auth.json");
            assert_eq!(after_auth, auth_text, "auth.json changed: {label}");
        }
    }

    // No First-Write Backup was ever created for auth.json during relay switches.
    let auth_backups = fs::read_dir(paths.first_write_backup_dir())
        .expect("read backup dir")
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().contains("auth.json"))
        .count();
    assert_eq!(auth_backups, 0);
}

#[test]
fn switch_codex_official_api_key_clears_custom_route_and_patches_auth_json_non_destructively() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    let initial_toml = r#"# Codex user comments stay intact
approval_policy = "never"
model_provider = "custom"
model = "stale-relay-model"
model_reasoning_effort = "high"
disable_response_storage = true
openai_base_url = "https://stale.example.com"

[model_providers.custom]
name = "Stale Relay"
base_url = "https://stale.example.com/v1"
wire_api = "responses"
experimental_bearer_token = "sk-stale"
requires_openai_auth = true

[model_providers.user_local]
name = "User Local"
base_url = "http://127.0.0.1:8080/v1"

[mcp_servers.docs]
command = "mcp-docs"
"#;
    let initial_auth = "{\n    \"auth_mode\": \"chatgpt\",\n    \"tokens\": {\n        \"id_token\": \"id-tok-1\",\n        \"access_token\": \"acc-tok-1\",\n        \"refresh_token\": \"ref-tok-1\",\n        \"account_id\": \"acct-1\"\n    },\n    \"last_refresh\": \"2026-01-01T00:00:00Z\",\n    \"custom_note\": \"keep-me\"\n}\n";

    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();
    fs::write(&config_path, initial_toml).expect("write initial toml");
    fs::write(&auth_path, initial_auth).expect("write initial auth");

    let service = SwitchService::new(paths);
    let added = service
        .add_provider(codex_official_input(
            "OpenAI 官方",
            "sk-openai-official-7777",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add official");
    let official_id = added.providers[0].id.clone();

    let switched = service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect("switch to official");
    assert_eq!(
        switched.active_provider_id.as_deref(),
        Some(official_id.as_str())
    );

    #[cfg(unix)]
    {
        assert_eq!(file_mode(&config_path), 0o600);
        assert_eq!(file_mode(&auth_path), 0o600);
    }

    let updated_toml_raw = fs::read_to_string(&config_path).expect("read config.toml");
    let header_comment = "# Codex user comments stay intact";
    assert!(updated_toml_raw.contains(header_comment));
    let doc = updated_toml_raw.parse::<DocumentMut>().expect("valid toml");
    assert!(doc.get("model_provider").is_none());
    assert!(doc.get("model_reasoning_effort").is_none());
    assert!(doc.get("disable_response_storage").is_none());
    assert!(doc.get("openai_base_url").is_none());
    assert_eq!(doc["model"].as_str(), Some("gpt-5.4"));
    assert_eq!(doc["approval_policy"].as_str(), Some("never"));
    assert_eq!(
        doc["mcp_servers"]["docs"]["command"].as_str(),
        Some("mcp-docs")
    );
    assert!(doc["model_providers"].get("custom").is_none());
    assert_eq!(
        doc["model_providers"]["user_local"]["name"].as_str(),
        Some("User Local")
    );

    let updated_auth_raw = fs::read_to_string(&auth_path).expect("read auth.json");
    assert!(
        updated_auth_raw.contains("\n    \"auth_mode\":"),
        "should preserve 4-space indentation in auth.json"
    );
    let auth_json: Value = serde_json::from_str(&updated_auth_raw).expect("valid auth json");
    assert_eq!(auth_json["OPENAI_API_KEY"], "sk-openai-official-7777");
    assert_eq!(auth_json["auth_mode"], "chatgpt");
    assert_eq!(auth_json["tokens"]["id_token"], "id-tok-1");
    assert_eq!(auth_json["tokens"]["access_token"], "acc-tok-1");
    assert_eq!(auth_json["tokens"]["refresh_token"], "ref-tok-1");
    assert_eq!(auth_json["tokens"]["account_id"], "acct-1");
    assert_eq!(auth_json["last_refresh"], "2026-01-01T00:00:00Z");
    assert_eq!(auth_json["custom_note"], "keep-me");
}

#[test]
fn switch_codex_official_initializes_missing_dirs_and_cleans_empty_model_providers_table() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let official_in = codex_official_input("OpenAI 官方", "sk-openai-fresh-1234", None, None);
    let s1 = service.add_provider(official_in).expect("add official");
    let official_id = s1.providers[0].id.clone();

    // First switch on a clean machine creates missing directories and both Live Config files.
    service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect("switch official on fresh machine");

    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();
    assert!(config_path.exists());
    assert!(auth_path.exists());

    #[cfg(unix)]
    {
        assert_eq!(file_mode(&config_path), 0o600);
        assert_eq!(file_mode(&auth_path), 0o600);
    }

    let auth_raw = fs::read_to_string(&auth_path).expect("read auth");
    let auth_json: Value = serde_json::from_str(&auth_raw).expect("valid auth json");
    assert_eq!(auth_json["OPENAI_API_KEY"], "sk-openai-fresh-1234");

    // Relay -> Official removes [model_providers] when no other subtables exist.
    let s2 = service
        .add_provider(codex_relay_input(
            "中转",
            "https://relay.example.com/v1",
            "sk-relay",
            "responses",
            Some("gpt-5.4"),
            Some("high"),
        ))
        .expect("add relay");
    let relay_id = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::Codex, &relay_id)
        .expect("switch to relay");
    let relay_doc = parse_toml(&config_path);
    assert_eq!(
        relay_doc["model_providers"]["custom"]["requires_openai_auth"].as_bool(),
        Some(true),
        "OPENAI_API_KEY in auth.json counts as disk login"
    );

    service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect("switch back to official");
    let official_raw = fs::read_to_string(&config_path).expect("read config after official");
    assert!(
        !official_raw.contains("[model_providers"),
        "empty [model_providers] header must be removed: {official_raw}"
    );
    let official_doc = official_raw.parse::<DocumentMut>().expect("valid toml");
    assert!(official_doc.get("model_provider").is_none());
    assert!(official_doc.get("model").is_none());
    assert!(official_doc.get("model_reasoning_effort").is_none());
    assert!(official_doc.get("model_providers").is_none());
}

#[test]
fn first_write_backup_captures_codex_config_and_auth_once_per_file() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    let original_toml = b"# original codex config\napproval_policy = \"on-request\"\n";
    let original_auth = b"{\"custom_original\": true}\n";
    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();
    fs::write(&config_path, original_toml).expect("write original toml");
    fs::write(&auth_path, original_auth).expect("write original auth");

    let service = SwitchService::new(paths.clone());
    let s1 = service
        .add_provider(codex_relay_input(
            "Relay 1",
            "https://one.example.com/v1",
            "sk-1",
            "responses",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add relay 1");
    let official_1 = codex_official_input("Official 1", "sk-official-1", Some("gpt-5.4"), None);
    let s2 = service.add_provider(official_1).expect("add official 1");
    let official_2 = codex_official_input("Official 2", "sk-official-2", Some("o3"), None);
    let s3 = service.add_provider(official_2).expect("add official 2");

    service
        .switch_provider(TargetAgent::Codex, &s1.providers[0].id)
        .expect("switch relay");
    service
        .switch_provider(TargetAgent::Codex, &s2.providers[1].id)
        .expect("switch official 1");
    service
        .switch_provider(TargetAgent::Codex, &s3.providers[2].id)
        .expect("switch official 2");

    let backup_dir = paths.first_write_backup_dir();
    let mut toml_snapshots = Vec::new();
    let mut auth_snapshots = Vec::new();
    let mut markers = Vec::new();

    let backup_entries = fs::read_dir(&backup_dir).expect("read backup dir");
    for entry in backup_entries.flatten() {
        let path = entry.path();
        let name = path.file_name().expect("file name").to_string_lossy();
        if name.ends_with(".source") {
            markers.push(path);
        } else if name.ends_with("config.toml") {
            toml_snapshots.push(path);
        } else if name.ends_with("auth.json") {
            auth_snapshots.push(path);
        }
    }

    assert_eq!(markers.len(), 2);
    assert_eq!(toml_snapshots.len(), 1);
    assert_eq!(auth_snapshots.len(), 1);
    assert_eq!(
        fs::read(&toml_snapshots[0]).expect("read toml backup"),
        original_toml
    );
    assert_eq!(
        fs::read(&auth_snapshots[0]).expect("read auth backup"),
        original_auth
    );

    #[cfg(unix)]
    {
        assert_eq!(file_mode(&toml_snapshots[0]), 0o600);
        assert_eq!(file_mode(&auth_snapshots[0]), 0o600);
    }
}

#[test]
fn codex_switch_aborts_cleanly_on_malformed_toml_or_auth_json_without_partial_writes() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();

    let service = SwitchService::new(paths.clone());
    let s1 = service
        .add_provider(codex_relay_input(
            "Relay",
            "https://relay.example.com/v1",
            "sk-relay",
            "responses",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add relay");
    let relay_id = s1.providers[0].id.clone();

    let official_in = codex_official_input("Official", "sk-official", Some("gpt-5.4"), None);
    let s2 = service.add_provider(official_in).expect("add official");
    let official_id = s2.providers[1].id.clone();

    // Case 1: Malformed TOML aborts Relay Switch without overwriting or creating backup.
    let broken_toml = b"[model_providers.custom\nbase_url = \"broken\"\n";
    let valid_auth = b"{\"auth_mode\": \"chatgpt\"}\n";
    fs::write(&config_path, broken_toml).expect("write broken toml");
    fs::write(&auth_path, valid_auth).expect("write valid auth");

    let err_relay = service
        .switch_provider(TargetAgent::Codex, &relay_id)
        .expect_err("malformed toml must abort relay switch");
    assert!(matches!(err_relay, CoreError::LiveConfigParse { .. }));
    assert_eq!(fs::read(&config_path).expect("read toml"), broken_toml);
    assert!(!paths.first_write_backup_dir().exists());

    // Case 2: Malformed TOML aborts Official Switch before touching valid auth.json.
    let err_off_toml = service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect_err("malformed toml must abort official switch");
    assert!(matches!(err_off_toml, CoreError::LiveConfigParse { .. }));
    assert_eq!(fs::read(&config_path).expect("read toml"), broken_toml);
    assert_eq!(fs::read(&auth_path).expect("read auth"), valid_auth);
    assert!(!paths.first_write_backup_dir().exists());

    // Case 3: Invalid TOML shape (`model_providers = "bad"`) aborts cleanly.
    let bad_shape_toml = b"model_providers = \"not-a-table\"\n";
    fs::write(&config_path, bad_shape_toml).expect("write bad shape toml");
    let err_shape = service
        .switch_provider(TargetAgent::Codex, &relay_id)
        .expect_err("invalid model_providers shape must abort");
    assert!(matches!(err_shape, CoreError::LiveConfigShape { .. }));
    let current_toml = fs::read(&config_path).expect("read toml");
    assert_eq!(current_toml, bad_shape_toml);

    // Case 4: Valid TOML + malformed auth.json aborts Official Switch before touching config.toml.
    let valid_toml = b"model_provider = \"custom\"\n\n[model_providers.custom]\nname = \"Keep\"\n";
    let broken_auth = b"{\"tokens\": [broken\n";
    fs::write(&config_path, valid_toml).expect("write valid toml");
    fs::write(&auth_path, broken_auth).expect("write broken auth");

    let err_off_auth = service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect_err("malformed auth.json must abort official switch");
    assert!(matches!(err_off_auth, CoreError::LiveConfigParse { .. }));
    assert_eq!(fs::read(&config_path).expect("read toml"), valid_toml);
    assert_eq!(fs::read(&auth_path).expect("read auth"), broken_auth);
    assert!(!paths.first_write_backup_dir().exists());

    // Case 5: Non-object root in auth.json also aborts Official Switch before touching config.toml.
    let array_auth = b"[\"bad\"]\n";
    fs::write(&auth_path, array_auth).expect("write array auth");
    let err_shape = service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect_err("non-object auth.json must abort official switch");
    assert!(matches!(err_shape, CoreError::LiveConfigShape { .. }));
    assert_eq!(fs::read(&config_path).expect("read toml"), valid_toml);
    assert_eq!(fs::read(&auth_path).expect("read auth"), array_auth);

    let snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("codex snapshot");
    assert_eq!(snap.active_provider_id, None);
    assert!(!has_temp_files(&paths.codex_config_dir));
}

#[test]
fn codex_provider_lifecycle_edit_active_atomicity_duplicate_and_delete_guard() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let s1 = service
        .add_provider(codex_relay_input(
            "主力 Codex",
            "https://old.codex.example.com/v1",
            "sk-old-codex",
            "responses",
            Some("gpt-5.4"),
            Some("medium"),
        ))
        .expect("add relay");
    let id_a = s1.providers[0].id.clone();

    service
        .switch_provider(TargetAgent::Codex, &id_a)
        .expect("switch active");

    // Active Provider cannot be deleted until switched to another Provider.
    let del_err = service
        .delete_provider(TargetAgent::Codex, &id_a)
        .expect_err("deleting active codex provider must fail");
    assert!(matches!(del_err, CoreError::CannotDeleteActiveProvider));

    // Duplicate creates an inactive copy without touching Live Config.
    let config_path = paths.codex_live_config_path();
    let before_dup = fs::read(&config_path).expect("read config before dup");
    let dup = service
        .duplicate_provider(TargetAgent::Codex, &id_a)
        .expect("duplicate codex provider");
    assert_eq!(dup.providers.len(), 2);
    assert_eq!(dup.active_provider_id.as_deref(), Some(id_a.as_str()));
    let copy_b = dup
        .providers
        .iter()
        .find(|p| p.id != id_a)
        .expect("copy exists");
    assert_eq!(copy_b.name, "主力 Codex (副本)");
    let after_dup = fs::read(&config_path).expect("read config after dup");
    assert_eq!(after_dup, before_dup);

    // Reject changing a Codex Provider's Target Agent on edit.
    let cross_agent_err = service.update_provider(UpdateProviderInput {
        id: id_a.clone(),
        name: "非法切换代理".to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: "sk-ant".to_string(),
            models: ClaudeModelConfig::default(),
        }),
    });
    assert!(matches!(cross_agent_err, Err(CoreError::Validation(_))));

    // Edit Active Codex Relay Provider -> immediately re-applies to config.toml.
    service
        .update_provider(UpdateProviderInput {
            id: id_a.clone(),
            name: "主力 Codex v2".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                base_url: "https://new.codex.example.com/v1".to_string(),
                api_key: "sk-new-codex".to_string(),
                wire_api: "chat".to_string(),
                model: Some("o3".to_string()),
                model_reasoning_effort: Some("high".to_string()),
            }),
        })
        .expect("edit active codex relay");

    let doc_v2 = parse_toml(&config_path);
    assert_eq!(doc_v2["model"].as_str(), Some("o3"));
    assert_eq!(doc_v2["model_reasoning_effort"].as_str(), Some("high"));
    assert_eq!(
        doc_v2["model_providers"]["custom"]["name"].as_str(),
        Some("主力 Codex v2")
    );
    assert_eq!(
        doc_v2["model_providers"]["custom"]["base_url"].as_str(),
        Some("https://new.codex.example.com/v1")
    );
    assert_eq!(
        doc_v2["model_providers"]["custom"]["wire_api"].as_str(),
        Some("chat")
    );
    assert_eq!(
        doc_v2["model_providers"]["custom"]["experimental_bearer_token"].as_str(),
        Some("sk-new-codex")
    );

    // Edit Active Codex Provider switching mode from Relay to Official API Key.
    service
        .update_provider(UpdateProviderInput {
            id: id_a.clone(),
            name: "转为 OpenAI 官方".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-switched".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: None,
            }),
        })
        .expect("edit active codex to official mode");

    let doc_v3 = parse_toml(&config_path);
    assert!(doc_v3.get("model_provider").is_none());
    assert!(doc_v3.get("model_providers").is_none());
    assert!(doc_v3.get("model_reasoning_effort").is_none());
    assert_eq!(doc_v3["model"].as_str(), Some("gpt-5.4"));
    let auth_raw = fs::read_to_string(paths.codex_auth_config_path()).expect("read auth");
    let auth_json: Value = serde_json::from_str(&auth_raw).expect("parse auth");
    assert_eq!(auth_json["OPENAI_API_KEY"], "sk-openai-switched");

    // Corrupt auth.json -> editing Active Official Provider aborts atomically (store untouched).
    let broken_auth = b"{broken auth";
    fs::write(paths.codex_auth_config_path(), broken_auth).expect("corrupt auth.json");
    let fail_edit = service
        .update_provider(UpdateProviderInput {
            id: id_a.clone(),
            name: "不应保存的名称".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-should-not-save".to_string(),
                model: Some("o4-mini".to_string()),
                model_reasoning_effort: None,
            }),
        })
        .expect_err("corrupted auth.json must abort active edit");
    assert!(matches!(fail_edit, CoreError::LiveConfigParse { .. }));

    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::Codex)
        .expect("reload after aborted edit");
    let active_after = reloaded
        .providers
        .iter()
        .find(|p| p.id == id_a)
        .expect("active provider");
    assert_eq!(active_after.name, "转为 OpenAI 官方");

    // Switch to the inactive copy, then delete the former Active Provider.
    let copy_id = copy_b.id.clone();
    service
        .switch_provider(TargetAgent::Codex, &copy_id)
        .expect("switch to copy");
    let after_delete = service
        .delete_provider(TargetAgent::Codex, &id_a)
        .expect("delete former active");
    assert_eq!(after_delete.providers.len(), 1);
    assert_eq!(after_delete.providers[0].id, copy_id);
    assert_eq!(
        after_delete.active_provider_id.as_deref(),
        Some(copy_id.as_str())
    );
}

#[test]
fn codex_concurrent_switches_serialize_without_corruption() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = Arc::new(SwitchService::new(paths.clone()));

    let s1 = service
        .add_provider(codex_relay_input(
            "并发中转",
            "https://concurrent-relay.example.com/v1",
            "sk-concurrent-relay",
            "responses",
            Some("gpt-5.4"),
            Some("high"),
        ))
        .expect("add relay");
    let official_in = codex_official_input("并发官方", "sk-concurrent-official", Some("o3"), None);
    let s2 = service.add_provider(official_in).expect("add official");

    let id_relay = s1.providers[0].id.clone();
    let id_official = s2.providers[1].id.clone();

    let mut handles = Vec::new();
    for i in 0..8 {
        let svc = Arc::clone(&service);
        let target_id = if i % 2 == 0 {
            id_relay.clone()
        } else {
            id_official.clone()
        };
        handles.push(thread::spawn(move || {
            svc.switch_provider(TargetAgent::Codex, &target_id)
                .expect("concurrent codex switch");
        }));
    }

    for handle in handles {
        handle.join().expect("thread join");
    }

    let final_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("final codex snapshot");
    let active_id = final_snap.active_provider_id.expect("active set");
    let doc = parse_toml(&paths.codex_live_config_path());

    if active_id == id_relay {
        assert_eq!(doc["model_provider"].as_str(), Some("custom"));
        assert_eq!(
            doc["model_providers"]["custom"]["experimental_bearer_token"].as_str(),
            Some("sk-concurrent-relay")
        );
    } else {
        assert_eq!(active_id, id_official);
        assert!(doc.get("model_provider").is_none());
        assert_eq!(doc["model"].as_str(), Some("o3"));
        let auth_raw = fs::read_to_string(paths.codex_auth_config_path()).expect("read auth");
        let auth_json: Value = serde_json::from_str(&auth_raw).expect("valid auth json");
        assert_eq!(auth_json["OPENAI_API_KEY"], "sk-concurrent-official");
    }

    assert!(!has_temp_files(&paths.codex_config_dir));
    assert!(!has_temp_files(&paths.app_data_dir));
}

#[test]
fn codex_switch_preserves_utf8_bom_and_handles_inline_model_providers_table() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
    let config_path = paths.codex_live_config_path();

    let body = r#"# BOM header
model_providers = { custom = { name = "Old" }, keep = { name = "Keep" } }
"#;
    let bom_toml = format!("\u{feff}{body}");
    fs::write(&config_path, bom_toml).expect("write bom toml");

    let service = SwitchService::new(paths);
    let s1 = service
        .add_provider(codex_relay_input(
            "Inline Relay",
            "https://inline.example.com/v1",
            "sk-inline-key",
            "responses",
            Some("gpt-5.4"),
            None,
        ))
        .expect("add relay");
    let relay_id = s1.providers[0].id.clone();
    let off_in = codex_official_input("Inline Official", "sk-inline-off", None, None);
    let s2 = service.add_provider(off_in).expect("add official");
    let official_id = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::Codex, &relay_id)
        .expect("switch inline relay");
    let after_relay = fs::read_to_string(&config_path).expect("read relay toml");
    assert!(after_relay.starts_with('\u{feff}'), "UTF-8 BOM preserved");
    assert!(after_relay.contains("# BOM header"));
    let relay_body = after_relay.strip_prefix('\u{feff}').expect("strip bom");
    let relay_doc = relay_body.parse::<DocumentMut>().expect("valid toml");
    assert_eq!(
        relay_doc["model_providers"]["custom"]["base_url"].as_str(),
        Some("https://inline.example.com/v1")
    );
    assert_eq!(
        relay_doc["model_providers"]["keep"]["name"].as_str(),
        Some("Keep")
    );

    service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect("switch inline official");
    let after_off = fs::read_to_string(&config_path).expect("read official toml");
    assert!(after_off.starts_with('\u{feff}'), "UTF-8 BOM preserved");
    let off_body = after_off.strip_prefix('\u{feff}').expect("strip bom");
    let off_doc = off_body.parse::<DocumentMut>().expect("valid toml");
    assert!(off_doc["model_providers"].get("custom").is_none());
    assert_eq!(
        off_doc["model_providers"]["keep"]["name"].as_str(),
        Some("Keep")
    );
}
