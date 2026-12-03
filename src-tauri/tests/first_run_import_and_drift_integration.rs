use std::fs;
#[cfg(unix)]
use std::path::Path;

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CodexProviderSettings,
    ConfigDriftKind, CoreError, CreateProviderInput, EnvironmentPaths, ProviderSpec, SwitchService,
    TargetAgent,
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

fn has_field(fields: &[String], target: &str) -> bool {
    fields.iter().any(|field| field == target)
}

#[cfg(unix)]
fn file_mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    let meta = fs::metadata(path).expect("read metadata");
    meta.permissions().mode() & 0o777
}

#[test]
fn first_run_imports_claude_relay_read_only_without_modifying_bytes_or_creating_backup() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let original = "\u{feff}{\r\n    \"hooks\": {\r\n        \"PreToolUse\": [\r\n            \"echo ok\"\r\n        ]\r\n    },\r\n    \"env\": {\r\n        \"DISABLE_TELEMETRY\": \"1\",\r\n        \"ANTHROPIC_BASE_URL\": \"https://existing-relay.example.com/v1\",\r\n        \"ANTHROPIC_AUTH_TOKEN\": \"sk-ant-existing-token\",\r\n        \"ANTHROPIC_MODEL\": \"claude-sonnet-4-5\",\r\n        \"ANTHROPIC_DEFAULT_SONNET_MODEL\": \"claude-sonnet-tier\",\r\n        \"ANTHROPIC_DEFAULT_OPUS_MODEL\": \"claude-opus-tier\",\r\n        \"ANTHROPIC_DEFAULT_HAIKU_MODEL\": \"claude-haiku-tier\",\r\n        \"ANTHROPIC_SMALL_FAST_MODEL\": \"claude-fast-tier\"\r\n    }\r\n}\r\n";
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, original.as_bytes()).expect("write claude settings");

    let service = SwitchService::new(paths.clone());
    let first = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("first-run claude snapshot");

    assert_eq!(first.providers.len(), 1);
    assert_eq!(
        first.active_provider_id.as_deref(),
        Some(first.providers[0].id.as_str())
    );
    assert_eq!(first.providers[0].name, "当前配置 (已导入)");
    assert_eq!(
        first.providers[0].spec,
        ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
            base_url: "https://existing-relay.example.com/v1".to_string(),
            api_key: "sk-ant-existing-token".to_string(),
            auth_field: ClaudeAuthField::AnthropicAuthToken,
            models: ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                sonnet_model: Some("claude-sonnet-tier".to_string()),
                opus_model: Some("claude-opus-tier".to_string()),
                haiku_model: Some("claude-haiku-tier".to_string()),
                small_fast_model: Some("claude-fast-tier".to_string()),
            },
        })
    );
    assert_eq!(first.config_drift, None);

    // Strictly read-only: Live Config bytes are untouched and no First-Write Backup exists.
    assert_eq!(
        fs::read(&live_path).expect("read claude settings"),
        original.as_bytes()
    );
    assert!(!paths.first_write_backup_dir().exists());
    assert!(paths.store_file().exists());

    #[cfg(unix)]
    assert_eq!(file_mode(&paths.store_file()), 0o600);

    // Idempotent across repeated calls and fresh SwitchService instances.
    let second = SwitchService::new(paths)
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("second claude snapshot");
    assert_eq!(second.providers, first.providers);
    assert_eq!(second.active_provider_id, first.active_provider_id);
    assert_eq!(second.config_drift, None);

    // Codex remains completely isolated and empty.
    let codex = service
        .get_snapshot(TargetAgent::Codex)
        .expect("empty codex snapshot");
    assert!(codex.providers.is_empty());
    assert_eq!(codex.active_provider_id, None);
    assert_eq!(codex.config_drift, None);
}

#[test]
fn first_run_imports_claude_relay_api_key_and_official_api_key_modes_read_only() {
    // Case A: Third-party relay authenticating via ANTHROPIC_API_KEY.
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
        let raw = r#"{
  "env": {
    "ANTHROPIC_BASE_URL": "https://apikey-relay.example.com",
    "ANTHROPIC_API_KEY": "sk-relay-apikey-123"
  }
}
"#;
        let live_path = paths.claude_live_config_path();
        fs::write(&live_path, raw).expect("write claude settings");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::ClaudeCode)
            .expect("import relay with api key");
        assert_eq!(snap.providers.len(), 1);
        assert_eq!(
            snap.active_provider_id.as_deref(),
            Some(snap.providers[0].id.as_str())
        );
        assert_eq!(
            snap.providers[0].spec,
            ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: "https://apikey-relay.example.com".to_string(),
                api_key: "sk-relay-apikey-123".to_string(),
                auth_field: ClaudeAuthField::AnthropicApiKey,
                models: ClaudeModelConfig::default(),
            })
        );
        assert_eq!(snap.config_drift, None);
        let on_disk = fs::read_to_string(&live_path).expect("read settings");
        assert_eq!(on_disk, raw);
        assert!(!paths.first_write_backup_dir().exists());
    }

    // Case B: Official API Key mode (ANTHROPIC_API_KEY without ANTHROPIC_BASE_URL).
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
        let raw = r#"{
  "permissions": { "allow": ["Read"] },
  "env": {
    "ANTHROPIC_API_KEY": "sk-ant-api03-official-001",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5"
  }
}
"#;
        let live_path = paths.claude_live_config_path();
        fs::write(&live_path, raw).expect("write official settings");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::ClaudeCode)
            .expect("import official claude");
        assert_eq!(snap.providers.len(), 1);
        assert_eq!(
            snap.active_provider_id.as_deref(),
            Some(snap.providers[0].id.as_str())
        );
        assert_eq!(
            snap.providers[0].spec,
            ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
                api_key: "sk-ant-api03-official-001".to_string(),
                models: ClaudeModelConfig {
                    model: Some("claude-sonnet-4-5".to_string()),
                    ..ClaudeModelConfig::default()
                },
            })
        );
        assert_eq!(snap.config_drift, None);
        let on_disk = fs::read_to_string(&live_path).expect("read official settings");
        assert_eq!(on_disk, raw);
        assert!(!paths.first_write_backup_dir().exists());
    }
}

#[test]
fn first_run_imports_codex_relay_read_only_preserving_toml_and_auth_bytes() {
    // Case A: Normalized [model_providers.custom] with existing ChatGPT auth.json.
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

        let original_toml = r#"# User comment must stay untouched
approval_policy = "on-request"
model_provider = "custom"
model = "gpt-5.4"
model_reasoning_effort = "high"

[model_providers.custom]
name = "My Custom Relay"
base_url = "https://codex-relay.example.com/v1"
wire_api = "responses"
experimental_bearer_token = "sk-codex-relay-999"
requires_openai_auth = true

[mcp_servers.filesystem]
command = "npx"
"#;
        let original_auth = r#"{"auth_mode":"chatgpt","tokens":{"access_token":"eyJ-oauth"}}"#;
        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        fs::write(&config_path, original_toml).expect("write config.toml");
        fs::write(&auth_path, original_auth).expect("write auth.json");

        let service = SwitchService::new(paths.clone());
        let first = service
            .get_snapshot(TargetAgent::Codex)
            .expect("first-run codex snapshot");

        assert_eq!(first.providers.len(), 1);
        assert_eq!(
            first.active_provider_id.as_deref(),
            Some(first.providers[0].id.as_str())
        );
        assert_eq!(first.providers[0].name, "My Custom Relay");
        assert_eq!(
            first.providers[0].spec,
            ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                base_url: "https://codex-relay.example.com/v1".to_string(),
                api_key: "sk-codex-relay-999".to_string(),
                wire_api: "responses".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: Some("high".to_string()),
            })
        );
        assert_eq!(first.config_drift, None);

        // Neither config.toml nor auth.json is modified; no First-Write Backup exists.
        assert_eq!(
            fs::read_to_string(&config_path).expect("read toml"),
            original_toml
        );
        assert_eq!(
            fs::read_to_string(&auth_path).expect("read auth"),
            original_auth
        );
        assert!(!paths.first_write_backup_dir().exists());

        // Idempotent across reloads.
        let second = SwitchService::new(paths)
            .get_snapshot(TargetAgent::Codex)
            .expect("reload codex");
        assert_eq!(second.providers, first.providers);
        assert_eq!(second.active_provider_id, first.active_provider_id);
    }

    // Case B: Non-custom provider table ID imports read-only and reports drift until reapplied.
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

        let legacy_table_toml = r#"model_provider = "packycode"
model = "o3"

[model_providers.packycode]
base_url = "https://packy.example.com/v1"
wire_api = "chat"
experimental_bearer_token = "sk-packy-token"
"#;
        let config_path = paths.codex_live_config_path();
        fs::write(&config_path, legacy_table_toml).expect("write non-custom toml");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::Codex)
            .expect("import non-custom relay");
        assert_eq!(snap.providers.len(), 1);
        assert_eq!(snap.providers[0].name, "当前配置 (已导入)");
        assert_eq!(
            snap.providers[0].spec,
            ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                base_url: "https://packy.example.com/v1".to_string(),
                api_key: "sk-packy-token".to_string(),
                wire_api: "chat".to_string(),
                model: Some("o3".to_string()),
                model_reasoning_effort: None,
            })
        );
        let drift = snap
            .config_drift
            .expect("non-custom route reports drift until normalized");
        assert_eq!(drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
        assert!(has_field(&drift.changed_fields, "model_provider"));

        // Still strictly read-only on first-run import.
        assert_eq!(
            fs::read_to_string(&config_path).expect("read toml"),
            legacy_table_toml
        );
        assert!(!paths.first_write_backup_dir().exists());
    }
}

#[test]
fn first_run_imports_codex_official_api_key_read_only_with_or_without_config_toml() {
    // Case A: config.toml with model/effort + auth.json with OPENAI_API_KEY.
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

        let toml_text = r#"# official setup
model = "gpt-5.4"
model_reasoning_effort = "medium"
"#;
        let auth_text = r#"{
  "OPENAI_API_KEY": "sk-openai-live-1234",
  "custom_note": "keep"
}
"#;
        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        fs::write(&config_path, toml_text).expect("write toml");
        fs::write(&auth_path, auth_text).expect("write auth");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::Codex)
            .expect("import official codex");
        assert_eq!(snap.providers.len(), 1);
        assert_eq!(snap.providers[0].name, "当前配置 (已导入)");
        assert_eq!(
            snap.active_provider_id.as_deref(),
            Some(snap.providers[0].id.as_str())
        );
        assert_eq!(
            snap.providers[0].spec,
            ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-live-1234".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: Some("medium".to_string()),
            })
        );
        assert_eq!(snap.config_drift, None);
        assert_eq!(fs::read_to_string(&config_path).expect("toml"), toml_text);
        assert_eq!(fs::read_to_string(&auth_path).expect("auth"), auth_text);
        assert!(!paths.first_write_backup_dir().exists());
    }

    // Case B: auth.json only (no config.toml yet).
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

        let auth_text = "{\"OPENAI_API_KEY\":\"sk-openai-auth-only\"}\n";
        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        fs::write(&auth_path, auth_text).expect("write auth");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::Codex)
            .expect("import auth-only official codex");
        assert_eq!(snap.providers.len(), 1);
        assert_eq!(
            snap.providers[0].spec,
            ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-auth-only".to_string(),
                model: None,
                model_reasoning_effort: None,
            })
        );
        assert_eq!(snap.config_drift, None);
        assert!(!config_path.exists());
        assert_eq!(fs::read_to_string(&auth_path).expect("auth"), auth_text);
        assert!(!paths.first_write_backup_dir().exists());
    }
}

#[test]
fn first_run_handles_missing_empty_oauth_only_and_unparseable_live_configs_gracefully() {
    // 1. Fresh machine with no config directories at all.
    {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        let service = SwitchService::new(paths.clone());

        let claude = service
            .get_snapshot(TargetAgent::ClaudeCode)
            .expect("empty claude");
        assert!(claude.providers.is_empty());
        assert_eq!(claude.active_provider_id, None);
        assert_eq!(claude.config_drift, None);

        let codex = service
            .get_snapshot(TargetAgent::Codex)
            .expect("empty codex");
        assert!(codex.providers.is_empty());
        assert_eq!(codex.active_provider_id, None);
        assert_eq!(codex.config_drift, None);

        assert!(!paths.store_file().exists());
    }

    // 2. Claude Code malformed JSON, non-owned only, and invalid base URL.
    let claude_invalid_url = r#"{
  "env": {
    "ANTHROPIC_BASE_URL": "ftp://invalid",
    "ANTHROPIC_AUTH_TOKEN": "sk-1"
  }
}
"#;
    let claude_cases: [&[u8]; 4] = [
        b"{broken json\n",
        b"{\"hooks\": {\"PreToolUse\": []}, \"env\": {\"DISABLE_TELEMETRY\": \"1\"}}\n",
        b"{\"env\": \"not-an-object\"}\n",
        claude_invalid_url.as_bytes(),
    ];
    for raw in claude_cases {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
        let live_path = paths.claude_live_config_path();
        fs::write(&live_path, raw).expect("write claude case");

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::ClaudeCode)
            .expect("claude init must never crash");
        assert!(snap.providers.is_empty());
        assert_eq!(snap.active_provider_id, None);
        assert_eq!(snap.config_drift, None);
        assert_eq!(fs::read(&live_path).expect("live untouched"), raw);
        assert!(!paths.store_file().exists());
    }

    // 3. Codex malformed TOML, non-owned only, OAuth-only auth.json, malformed auth.json.
    const BROKEN_TOML: &[u8] = b"[model_providers.custom\nbase_url = \"broken\"\n";
    const IGNORED_AUTH: &[u8] = b"{\"OPENAI_API_KEY\":\"sk-ignored-when-toml-broken\"}";
    const NON_OWNED_TOML: &[u8] = b"approval_policy = \"on-request\"\nmodel = \"gpt-5.4\"\n";
    const PLAIN_TOML: &[u8] = b"approval_policy = \"on-request\"\n";
    const OAUTH_ONLY_AUTH: &[u8] =
        b"{\"auth_mode\":\"chatgpt\",\"tokens\":{\"access_token\":\"eyJ-oauth\"}}";
    const BROKEN_AUTH: &[u8] = b"{broken auth json";
    let codex_cases = [
        (Some(BROKEN_TOML), Some(IGNORED_AUTH)),
        (Some(NON_OWNED_TOML), None),
        (Some(PLAIN_TOML), Some(OAUTH_ONLY_AUTH)),
        (Some(PLAIN_TOML), Some(BROKEN_AUTH)),
    ];
    for (toml_bytes, auth_bytes) in codex_cases {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        if let Some(bytes) = toml_bytes {
            fs::write(&config_path, bytes).expect("write toml case");
        }
        if let Some(bytes) = auth_bytes {
            fs::write(&auth_path, bytes).expect("write auth case");
        }

        let snap = SwitchService::new(paths.clone())
            .get_snapshot(TargetAgent::Codex)
            .expect("codex init must never crash");
        assert!(snap.providers.is_empty());
        assert_eq!(snap.active_provider_id, None);
        assert_eq!(snap.config_drift, None);
        if let Some(bytes) = toml_bytes {
            assert_eq!(fs::read(&config_path).expect("toml untouched"), bytes);
        }
        if let Some(bytes) = auth_bytes {
            assert_eq!(fs::read(&auth_path).expect("auth untouched"), bytes);
        }
        assert!(!paths.store_file().exists());
    }
}

#[test]
fn claude_config_drift_detects_external_edits_without_mutating_provider() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let added = service
        .add_provider(CreateProviderInput {
            name: "主力中转".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: "https://relay.example.com".to_string(),
                api_key: "sk-relay-token-001".to_string(),
                auth_field: ClaudeAuthField::AnthropicAuthToken,
                models: ClaudeModelConfig {
                    model: Some("claude-sonnet-4-5".to_string()),
                    sonnet_model: Some("claude-sonnet-tier".to_string()),
                    opus_model: None,
                    haiku_model: None,
                    small_fast_model: None,
                },
            }),
        })
        .expect("add claude provider");
    let provider_id = added.providers[0].id.clone();
    let saved_spec = added.providers[0].spec.clone();

    let switched = service
        .switch_provider(TargetAgent::ClaudeCode, &provider_id)
        .expect("switch claude provider");
    assert_eq!(switched.config_drift, None);

    let live_path = paths.claude_live_config_path();

    // 1. Editing non-owned fields must NOT report Config Drift.
    let non_owned_only = r#"{
  "hooks": { "PreToolUse": ["echo user-edit"] },
  "env": {
    "DISABLE_TELEMETRY": "1",
    "ANTHROPIC_BASE_URL": "https://relay.example.com",
    "ANTHROPIC_AUTH_TOKEN": "sk-relay-token-001",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "claude-sonnet-tier"
  }
}
"#;
    fs::write(&live_path, non_owned_only).expect("write non-owned edit");
    let after_non_owned = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot after non-owned edit");
    assert_eq!(after_non_owned.config_drift, None);

    // 2. External `/model` override adds top-level `model` -> detected as Config Drift.
    let with_slash_model = r#"{
  "hooks": { "PreToolUse": ["echo user-edit"] },
  "model": "claude-opus-4-1",
  "env": {
    "DISABLE_TELEMETRY": "1",
    "ANTHROPIC_BASE_URL": "https://relay.example.com",
    "ANTHROPIC_AUTH_TOKEN": "sk-relay-token-001",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "claude-sonnet-tier"
  }
}
"#;
    fs::write(&live_path, with_slash_model).expect("write /model override");
    let slash_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot after /model");
    let slash_drift = slash_snap
        .config_drift
        .expect("top-level model must trigger drift");
    assert_eq!(slash_drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
    assert_eq!(slash_drift.changed_fields, vec!["model".to_string()]);
    assert_eq!(slash_snap.providers[0].spec, saved_spec);

    // 3. External edits to owned env fields are detected without mutating stored Provider.
    let with_env_drift = r#"{
  "hooks": { "PreToolUse": ["echo user-edit"] },
  "model": "claude-opus-4-1",
  "env": {
    "DISABLE_TELEMETRY": "1",
    "ANTHROPIC_BASE_URL": "https://tampered.example.com",
    "ANTHROPIC_AUTH_TOKEN": "sk-relay-token-001",
    "ANTHROPIC_API_KEY": "sk-stray-key",
    "ANTHROPIC_MODEL": "claude-sonnet-4-5",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "claude-sonnet-tier"
  }
}
"#;
    fs::write(&live_path, with_env_drift).expect("write env drift");
    let env_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot after env drift");
    let env_drift = env_snap.config_drift.expect("env drift");
    assert_eq!(env_drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
    let env_fields = &env_drift.changed_fields;
    assert!(has_field(env_fields, "model"));
    assert!(has_field(env_fields, "env.ANTHROPIC_BASE_URL"));
    assert!(has_field(env_fields, "env.ANTHROPIC_API_KEY"));
    assert_eq!(env_snap.providers[0].spec, saved_spec);

    // 4. One-click Reapply restores Owned Fields, preserves non-owned edits, and clears drift.
    let reapplied = service
        .reapply_active_provider(TargetAgent::ClaudeCode)
        .expect("reapply claude active provider");
    assert_eq!(reapplied.config_drift, None);
    assert_eq!(reapplied.providers[0].spec, saved_spec);

    let final_raw = fs::read_to_string(&live_path).expect("read reapplied settings");
    let final_json: Value = serde_json::from_str(&final_raw).expect("parse reapplied json");
    assert!(final_json.get("model").is_none());
    assert_eq!(final_json["hooks"]["PreToolUse"][0], "echo user-edit");
    assert_eq!(final_json["env"]["DISABLE_TELEMETRY"], "1");
    assert_eq!(
        final_json["env"]["ANTHROPIC_BASE_URL"],
        "https://relay.example.com"
    );
    assert_eq!(
        final_json["env"]["ANTHROPIC_AUTH_TOKEN"],
        "sk-relay-token-001"
    );
    assert!(final_json["env"].get("ANTHROPIC_API_KEY").is_none());

    #[cfg(unix)]
    assert_eq!(file_mode(&live_path), 0o600);
}

#[test]
fn claude_config_drift_handles_official_mode_missing_and_unreadable_live_config() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let no_active = service.reapply_active_provider(TargetAgent::ClaudeCode);
    assert!(matches!(no_active, Err(CoreError::NoActiveProvider(_))));

    let added = service
        .add_provider(CreateProviderInput {
            name: "Anthropic 官方".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
                api_key: "sk-ant-official-888".to_string(),
                models: ClaudeModelConfig::default(),
            }),
        })
        .expect("add official");
    let id = added.providers[0].id.clone();
    service
        .switch_provider(TargetAgent::ClaudeCode, &id)
        .expect("switch official");

    let live_path = paths.claude_live_config_path();

    // Missing file -> LiveConfigMissing -> Reapply restores file and clears drift.
    fs::remove_file(&live_path).expect("delete settings.json");
    let missing_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot when missing");
    let missing_drift = missing_snap.config_drift.expect("missing drift");
    assert_eq!(missing_drift.kind, ConfigDriftKind::LiveConfigMissing);

    let restored = service
        .reapply_active_provider(TargetAgent::ClaudeCode)
        .expect("reapply recreates missing settings.json");
    assert_eq!(restored.config_drift, None);
    assert!(live_path.exists());

    // Malformed JSON -> LiveConfigUnreadable -> Reapply aborts safely without overwriting.
    let broken = b"{\n  \"env\": [broken\n";
    fs::write(&live_path, broken).expect("corrupt settings.json");
    let broken_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot when unreadable");
    let broken_drift = broken_snap.config_drift.expect("unreadable drift");
    assert_eq!(broken_drift.kind, ConfigDriftKind::LiveConfigUnreadable);

    let reapply_err = service
        .reapply_active_provider(TargetAgent::ClaudeCode)
        .expect_err("reapply must abort on malformed json");
    assert!(matches!(reapply_err, CoreError::LiveConfigParse { .. }));
    assert_eq!(fs::read(&live_path).expect("broken untouched"), broken);
}

#[test]
fn codex_config_drift_detects_toml_and_auth_edits_and_reapply_restores_safely() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
    let config_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();

    let seed_toml = r#"# Keep my comment
approval_policy = "on-request"

[model_providers.user_local]
name = "Local"
base_url = "http://127.0.0.1:11434/v1"

[mcp_servers.docs]
command = "mcp-docs"
"#;
    fs::write(&config_path, seed_toml).expect("seed config.toml");

    let service = SwitchService::new(paths.clone());
    let s1 = service
        .add_provider(CreateProviderInput {
            name: "主力 Codex 中转".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                base_url: "https://codex-a.example.com/v1".to_string(),
                api_key: "sk-codex-a".to_string(),
                wire_api: "responses".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: Some("high".to_string()),
            }),
        })
        .expect("add codex relay");
    let relay_id = s1.providers[0].id.clone();
    let saved_relay_spec = s1.providers[0].spec.clone();

    let switched_relay = service
        .switch_provider(TargetAgent::Codex, &relay_id)
        .expect("switch codex relay");
    assert_eq!(switched_relay.config_drift, None);

    // 1. Non-owned TOML edit must NOT report Config Drift.
    let raw_after_switch = fs::read_to_string(&config_path).expect("read config.toml");
    let non_owned_edit = raw_after_switch.replace("on-request", "never");
    fs::write(&config_path, &non_owned_edit).expect("write non-owned toml edit");
    let non_owned_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("snapshot after non-owned edit");
    assert_eq!(non_owned_snap.config_drift, None);

    // 2. External TOML edit + new ChatGPT login -> detects Owned Fields and auth flag drift.
    let drifted_url = "https://drifted.example.com/v1";
    let drifted_body = non_owned_edit
        .replace("gpt-5.4", "o3")
        .replace("https://codex-a.example.com/v1", drifted_url);
    let drifted_toml = format!("disable_response_storage = true\n{drifted_body}");
    let oauth_auth = r#"{"auth_mode":"chatgpt","tokens":{"access_token":"eyJ-new-login"}}"#;
    fs::write(&config_path, &drifted_toml).expect("write drifted toml");
    fs::write(&auth_path, oauth_auth).expect("write chatgpt auth");

    let drifted_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("snapshot after codex drift");
    let drift = drifted_snap
        .config_drift
        .expect("codex drift must be detected");
    assert_eq!(drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
    let fields = &drift.changed_fields;
    let requires_field = "model_providers.custom.requires_openai_auth";
    assert!(has_field(fields, "model"));
    assert!(has_field(fields, "disable_response_storage"));
    assert!(has_field(fields, "model_providers.custom.base_url"));
    assert!(has_field(fields, requires_field));
    assert_eq!(drifted_snap.providers[0].spec, saved_relay_spec);

    // 3. Reapply restores TOML Owned Fields, preserves comments/non-owned, keeps auth untouched.
    let reapplied_relay = service
        .reapply_active_provider(TargetAgent::Codex)
        .expect("reapply codex relay");
    assert_eq!(reapplied_relay.config_drift, None);

    let restored_raw = fs::read_to_string(&config_path).expect("read restored toml");
    assert!(restored_raw.contains("# Keep my comment"));
    let restored_doc = restored_raw.parse::<DocumentMut>().expect("valid toml");
    assert_eq!(restored_doc["approval_policy"].as_str(), Some("never"));
    assert_eq!(restored_doc["model"].as_str(), Some("gpt-5.4"));
    assert!(restored_doc.get("disable_response_storage").is_none());
    assert_eq!(
        restored_doc["model_providers"]["custom"]["base_url"].as_str(),
        Some("https://codex-a.example.com/v1")
    );
    assert_eq!(
        restored_doc["model_providers"]["custom"]["requires_openai_auth"].as_bool(),
        Some(true)
    );
    assert_eq!(
        restored_doc["model_providers"]["user_local"]["name"].as_str(),
        Some("Local")
    );
    assert_eq!(
        fs::read_to_string(&auth_path).expect("auth untouched"),
        oauth_auth
    );

    // 4. Official API Key mode: detect auth.json edit and stray custom table, then Reapply.
    let s2 = service
        .add_provider(CreateProviderInput {
            name: "OpenAI 官方".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-official-555".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: None,
            }),
        })
        .expect("add official codex");
    let official_id = s2.providers[1].id.clone();
    let saved_official_spec = s2.providers[1].spec.clone();

    let switched_off = service
        .switch_provider(TargetAgent::Codex, &official_id)
        .expect("switch official codex");
    assert_eq!(switched_off.config_drift, None);

    // Tamper with auth.json OPENAI_API_KEY + non-owned field, and inject stray custom route.
    let tampered_auth = r#"{
  "auth_mode": "chatgpt",
  "tokens": { "access_token": "eyJ-new-login" },
  "OPENAI_API_KEY": "sk-tampered",
  "custom_note": "keep-note"
}
"#;
    fs::write(&auth_path, tampered_auth).expect("write tampered auth");
    let current_official_toml = fs::read_to_string(&config_path).expect("read official toml");
    let stray_section = "[model_providers.custom]\nbase_url = \"https://rogue.example.com/v1\"\n";
    let tampered_toml =
        format!("model_provider = \"custom\"\n{current_official_toml}\n{stray_section}");
    fs::write(&config_path, tampered_toml).expect("write tampered official toml");

    let off_drift_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("snapshot official drift");
    let off_drift = off_drift_snap.config_drift.expect("official drift");
    assert_eq!(off_drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
    let off_fields = &off_drift.changed_fields;
    assert!(has_field(off_fields, "model_provider"));
    assert!(has_field(off_fields, "model_providers.custom"));
    assert!(has_field(off_fields, "auth.json: OPENAI_API_KEY"));
    assert_eq!(off_drift_snap.providers[1].spec, saved_official_spec);

    let reapplied_off = service
        .reapply_active_provider(TargetAgent::Codex)
        .expect("reapply official codex");
    assert_eq!(reapplied_off.config_drift, None);

    let final_auth_raw = fs::read_to_string(&auth_path).expect("read final auth");
    let final_auth: Value = serde_json::from_str(&final_auth_raw).expect("parse final auth");
    assert_eq!(final_auth["OPENAI_API_KEY"], "sk-openai-official-555");
    assert_eq!(final_auth["custom_note"], "keep-note");

    // 5. Missing auth.json in Official mode -> LiveConfigMissing -> Reapply recreates it.
    fs::remove_file(&auth_path).expect("delete auth.json");
    let missing_auth_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("snapshot missing auth");
    assert_eq!(
        missing_auth_snap.config_drift.map(|d| d.kind),
        Some(ConfigDriftKind::LiveConfigMissing)
    );
    let recreated_auth = service
        .reapply_active_provider(TargetAgent::Codex)
        .expect("reapply recreates auth.json");
    assert_eq!(recreated_auth.config_drift, None);
    assert!(auth_path.exists());

    // 6. Malformed TOML -> LiveConfigUnreadable -> Reapply aborts safely.
    let broken_toml = b"[broken toml\n";
    fs::write(&config_path, broken_toml).expect("corrupt config.toml");
    let unreadable_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("snapshot broken toml");
    assert_eq!(
        unreadable_snap.config_drift.map(|d| d.kind),
        Some(ConfigDriftKind::LiveConfigUnreadable)
    );
    let err = service
        .reapply_active_provider(TargetAgent::Codex)
        .expect_err("reapply must abort on broken toml");
    assert!(matches!(err, CoreError::LiveConfigParse { .. }));
    let after_broken = fs::read(&config_path).expect("broken toml kept");
    assert_eq!(after_broken, broken_toml);
}

#[test]
fn reapply_after_first_run_import_creates_first_write_backup_once_and_clears_drift() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let original = r#"{
  "model": "claude-opus-4-1",
  "hooks": { "keep": true },
  "env": {
    "ANTHROPIC_BASE_URL": "https://imported.example.com",
    "ANTHROPIC_AUTH_TOKEN": "sk-imported-token"
  }
}
"#;
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, original).expect("write initial settings");

    let service = SwitchService::new(paths.clone());

    // First-run import stays read-only while reporting stale top-level `model` drift.
    let imported = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("first-run import");
    assert_eq!(imported.providers.len(), 1);
    let drift = imported
        .config_drift
        .expect("stale top-level model should surface as drift");
    assert_eq!(drift.kind, ConfigDriftKind::OwnedFieldsMismatch);
    assert_eq!(drift.changed_fields, vec!["model".to_string()]);
    assert_eq!(fs::read_to_string(&live_path).expect("original"), original);
    assert!(!paths.first_write_backup_dir().exists());

    // Reapply writes for the first time -> creates First-Write Backup and clears drift.
    let reapplied = service
        .reapply_active_provider(TargetAgent::ClaudeCode)
        .expect("reapply imported provider");
    assert_eq!(reapplied.config_drift, None);

    let updated_raw = fs::read_to_string(&live_path).expect("read updated");
    let updated_json: Value = serde_json::from_str(&updated_raw).expect("parse updated");
    assert!(updated_json.get("model").is_none());
    assert_eq!(updated_json["hooks"]["keep"], true);
    assert_eq!(
        updated_json["env"]["ANTHROPIC_BASE_URL"],
        "https://imported.example.com"
    );

    let snapshot_backups: Vec<_> = fs::read_dir(paths.first_write_backup_dir())
        .expect("backup dir created on first write")
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| !path.to_string_lossy().ends_with(".source"))
        .collect();
    assert_eq!(snapshot_backups.len(), 1);
    assert_eq!(
        fs::read_to_string(&snapshot_backups[0]).expect("read backup"),
        original
    );
}

#[test]
fn first_run_claude_snapshot_discovers_codex_read_only_for_immediate_export() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    let claude_raw = r#"{
  "hooks": { "keep": true },
  "env": {
    "ANTHROPIC_BASE_URL": "https://claude-startup.example.com",
    "ANTHROPIC_AUTH_TOKEN": "sk-claude-startup-111"
  }
}
"#;
    let codex_toml = r#"# Codex startup comment
model_provider = "custom"
model = "gpt-5.4"

[model_providers.custom]
name = "Startup Codex Relay"
base_url = "https://codex-startup.example.com/v1"
wire_api = "responses"
experimental_bearer_token = "sk-codex-startup-222"
requires_openai_auth = true
"#;
    let codex_auth = r#"{"auth_mode":"chatgpt","tokens":{"access_token":"eyJ-startup"}}"#;

    let claude_path = paths.claude_live_config_path();
    let codex_path = paths.codex_live_config_path();
    let auth_path = paths.codex_auth_config_path();
    fs::write(&claude_path, claude_raw).expect("write claude settings");
    fs::write(&codex_path, codex_toml).expect("write codex config.toml");
    fs::write(&auth_path, codex_auth).expect("write codex auth.json");

    let service = SwitchService::new(paths.clone());

    // Simulate app launch on default Claude Code tab without ever clicking Codex tab.
    let claude_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("startup claude snapshot");
    assert_eq!(claude_snap.providers.len(), 1);
    assert_eq!(claude_snap.config_drift, None);

    // Immediately export without ever requesting a Codex snapshot first.
    let exported_json = service
        .export_providers_json()
        .expect("export immediately after launch");
    let exported: Value = serde_json::from_str(&exported_json).expect("parse export json");
    let exported_providers = exported["providers"].as_array().expect("providers array");
    assert_eq!(exported_providers.len(), 2);
    let first_agent = &exported_providers[0]["spec"]["target_agent"];
    assert_eq!(first_agent, "claude_code");
    assert_eq!(exported_providers[1]["spec"]["target_agent"], "codex");
    assert_eq!(exported_providers[1]["name"], "Startup Codex Relay");

    // All Live Config files remain byte-for-byte untouched and no First-Write Backup exists.
    assert_eq!(
        fs::read_to_string(&claude_path).expect("claude untouched"),
        claude_raw
    );
    assert_eq!(
        fs::read_to_string(&codex_path).expect("codex toml untouched"),
        codex_toml
    );
    assert_eq!(
        fs::read_to_string(&auth_path).expect("codex auth untouched"),
        codex_auth
    );
    assert!(!paths.first_write_backup_dir().exists());

    // Later opening the Codex tab returns the exact same imported provider idempotently.
    let codex_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("subsequent codex snapshot");
    assert_eq!(codex_snap.providers.len(), 1);
    assert_eq!(codex_snap.providers[0].name, "Startup Codex Relay");
    assert_eq!(
        codex_snap.providers[0].id,
        exported_providers[1]["id"].as_str().expect("codex id")
    );
    assert_eq!(
        codex_snap.active_provider_id.as_deref(),
        Some(codex_snap.providers[0].id.as_str())
    );
    assert_eq!(codex_snap.config_drift, None);
}

#[test]
fn export_to_path_on_fresh_store_discovers_existing_codex_live_config_read_only() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    let codex_toml = r#"model_provider = "custom"
model = "gpt-5.4"

[model_providers.custom]
name = "Direct Export Codex"
base_url = "https://direct-export.example.com/v1"
wire_api = "responses"
experimental_bearer_token = "sk-direct-export"
requires_openai_auth = false
"#;
    let codex_path = paths.codex_live_config_path();
    fs::write(&codex_path, codex_toml).expect("write codex config.toml");

    let service = SwitchService::new(paths.clone());
    let export_path = tmp.path().join("direct-export.json");
    let summary = service
        .export_providers_to_path(&export_path)
        .expect("export directly on fresh store");

    assert_eq!(summary.total_count, 1);
    assert_eq!(summary.claude_code_count, 0);
    assert_eq!(summary.codex_count, 1);
    assert_eq!(
        fs::read_to_string(&codex_path).expect("codex toml untouched"),
        codex_toml
    );
    assert!(!paths.first_write_backup_dir().exists());
}
