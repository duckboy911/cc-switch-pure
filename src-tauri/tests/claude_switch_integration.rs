use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CoreError, CreateProviderInput,
    EnvironmentPaths, ProviderSpec, SwitchService, TargetAgent,
};
use serde_json::Value;
use tempfile::TempDir;

fn test_paths(tmp: &TempDir) -> EnvironmentPaths {
    EnvironmentPaths::new(
        tmp.path().join("app-data"),
        tmp.path().join("claude-config"),
        tmp.path().join("codex-config"),
    )
}

fn relay_input(
    name: &str,
    base_url: &str,
    api_key: &str,
    auth_field: ClaudeAuthField,
    models: ClaudeModelConfig,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
            base_url: base_url.to_string(),
            api_key: api_key.to_string(),
            auth_field,
            models,
        }),
    }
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

fn assert_invalid_url(service: &SwitchService, bad_url: &str) {
    let bad = relay_input(
        "中转站",
        bad_url,
        "sk-key",
        ClaudeAuthField::AnthropicAuthToken,
        ClaudeModelConfig::default(),
    );
    let result = service.add_provider(bad);
    assert!(
        matches!(result, Err(CoreError::Validation(_))),
        "expected validation error for url: {bad_url}"
    );
}

#[test]
fn add_claude_relay_persists_store_without_touching_live_config() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let input = relay_input(
        "主力中转站",
        "https://relay.example.com",
        "sk-ant-relay-0001",
        ClaudeAuthField::AnthropicAuthToken,
        ClaudeModelConfig {
            model: Some("claude-sonnet-4-5".to_string()),
            sonnet_model: Some("claude-sonnet-4-5".to_string()),
            opus_model: Some("claude-opus-4-1".to_string()),
            haiku_model: Some("claude-haiku-4-5".to_string()),
            small_fast_model: Some("claude-haiku-4-5".to_string()),
        },
    );

    let snapshot = service.add_provider(input).expect("add provider");
    assert_eq!(snapshot.target_agent, TargetAgent::ClaudeCode);
    assert_eq!(snapshot.active_provider_id, None);
    assert_eq!(snapshot.providers.len(), 1);
    assert_eq!(snapshot.providers[0].name, "主力中转站");

    // Adding a Provider must never touch or create the Target Agent's Live Config.
    assert!(!paths.claude_live_config_path().exists());
    assert!(paths.store_file().exists());
    assert!(!has_temp_files(&paths.app_data_dir));

    #[cfg(unix)]
    assert_eq!(file_mode(&paths.store_file()), 0o600);

    // Reloading from a fresh SwitchService instance preserves persisted state.
    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("reload snapshot");
    assert_eq!(reloaded.providers, snapshot.providers);
    assert_eq!(reloaded.active_provider_id, None);
}

#[test]
fn add_provider_rejects_invalid_name_key_or_base_url() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let empty_name = relay_input(
        "   ",
        "https://relay.example.com",
        "sk-key",
        ClaudeAuthField::AnthropicAuthToken,
        ClaudeModelConfig::default(),
    );
    assert!(matches!(
        service.add_provider(empty_name),
        Err(CoreError::Validation(_))
    ));

    let empty_key = relay_input(
        "中转站",
        "https://relay.example.com",
        "  ",
        ClaudeAuthField::AnthropicAuthToken,
        ClaudeModelConfig::default(),
    );
    assert!(matches!(
        service.add_provider(empty_key),
        Err(CoreError::Validation(_))
    ));

    assert_invalid_url(&service, "");
    assert_invalid_url(&service, "relay.example.com");
    assert_invalid_url(&service, "ftp://relay.example.com");
    assert_invalid_url(&service, "https://");
    assert_invalid_url(&service, "https:///path");
    assert_invalid_url(&service, "https://relay.example.com/has space");

    assert!(!paths.store_file().exists());
}

#[test]
fn switch_claude_relay_creates_missing_parent_dirs_and_writes_owned_fields() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let added = service
        .add_provider(relay_input(
            "中转站 A",
            "https://relay-a.example.com/v1",
            "sk-relay-a-secret",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                sonnet_model: Some("claude-sonnet-tier".to_string()),
                opus_model: Some("claude-opus-tier".to_string()),
                haiku_model: Some("claude-haiku-tier".to_string()),
                small_fast_model: Some("claude-fast-tier".to_string()),
            },
        ))
        .expect("add provider");
    let provider_id = added.providers[0].id.clone();

    let switched = service
        .switch_provider(TargetAgent::ClaudeCode, &provider_id)
        .expect("switch provider");
    assert_eq!(
        switched.active_provider_id.as_deref(),
        Some(provider_id.as_str())
    );

    let live_path = paths.claude_live_config_path();
    assert!(live_path.exists());
    assert!(!has_temp_files(&paths.claude_config_dir));

    #[cfg(unix)]
    assert_eq!(file_mode(&live_path), 0o600);

    let raw = fs::read_to_string(&live_path).expect("read live config");
    let json: Value = serde_json::from_str(&raw).expect("valid json");
    let env = json["env"].as_object().expect("env object");

    assert_eq!(env["ANTHROPIC_BASE_URL"], "https://relay-a.example.com/v1");
    assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], "sk-relay-a-secret");
    assert!(!env.contains_key("ANTHROPIC_API_KEY"));
    assert_eq!(env["ANTHROPIC_MODEL"], "claude-sonnet-4-5");
    assert_eq!(env["ANTHROPIC_DEFAULT_SONNET_MODEL"], "claude-sonnet-tier");
    assert_eq!(env["ANTHROPIC_DEFAULT_OPUS_MODEL"], "claude-opus-tier");
    assert_eq!(env["ANTHROPIC_DEFAULT_HAIKU_MODEL"], "claude-haiku-tier");
    assert_eq!(env["ANTHROPIC_SMALL_FAST_MODEL"], "claude-fast-tier");
    assert!(json.get("model").is_none());

    // First-Write Backup marker exists even when file was initially absent.
    let backup_entries: Vec<PathBuf> = fs::read_dir(paths.first_write_backup_dir())
        .expect("read backup dir")
        .flatten()
        .map(|e| e.path())
        .collect();
    assert_eq!(backup_entries.len(), 1);
    assert!(backup_entries[0].to_string_lossy().ends_with(".source"));
}

#[test]
fn switch_claude_relay_preserves_non_owned_settings_order_format_and_clears_stale_fields() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    // 4-space indentation + CRLF + non-owned fields + stale top-level model + stale owned env keys.
    let original = "{\r\n    \"hooks\": {\r\n        \"PreToolUse\": [\r\n            \"echo ok\"\r\n        ]\r\n    },\r\n    \"model\": \"stale-interactive-model\",\r\n    \"mcpServers\": {\r\n        \"local\": {\r\n            \"command\": \"node\"\r\n        }\r\n    },\r\n    \"enabledPlugins\": {\r\n        \"demo@official\": true\r\n    },\r\n    \"permissions\": {\r\n        \"allow\": [\r\n            \"Read\"\r\n        ]\r\n    },\r\n    \"statusLine\": {\r\n        \"type\": \"command\",\r\n        \"command\": \"status.sh\"\r\n    },\r\n    \"env\": {\r\n        \"DISABLE_TELEMETRY\": \"1\",\r\n        \"ANTHROPIC_API_KEY\": \"stale-api-key\",\r\n        \"API_TIMEOUT_MS\": \"600000\",\r\n        \"ANTHROPIC_SMALL_FAST_MODEL\": \"stale-fast\",\r\n        \"ANTHROPIC_DEFAULT_HAIKU_MODEL\": \"stale-haiku\",\r\n        \"CLAUDE_CODE_USE_POWERSHELL_TOOL\": \"1\"\r\n    }\r\n}\r\n";
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, original).expect("write initial live config");

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(relay_input(
            "中转站 B",
            "https://relay-b.example.com",
            "sk-auth-token-b",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                sonnet_model: Some("claude-sonnet-4-5".to_string()),
                opus_model: None,
                haiku_model: None,
                small_fast_model: None,
            },
        ))
        .expect("add provider");

    service
        .switch_provider(TargetAgent::ClaudeCode, &added.providers[0].id)
        .expect("switch provider");

    let updated_raw = fs::read_to_string(&live_path).expect("read updated live config");
    assert!(updated_raw.contains("\r\n"), "should preserve CRLF");
    assert!(
        updated_raw.contains("\r\n    \"hooks\":"),
        "should preserve 4-space indentation"
    );

    let json: Value = serde_json::from_str(&updated_raw).expect("parse updated json");
    let root = json.as_object().expect("root object");

    // Top-level stale `model` removed and remaining key order strictly preserved (shift_remove).
    let root_keys: Vec<&str> = root.keys().map(String::as_str).collect();
    let expected_root = "hooks,mcpServers,enabledPlugins,permissions,statusLine,env";
    assert_eq!(root_keys.join(","), expected_root);

    assert_eq!(root["hooks"]["PreToolUse"][0], "echo ok");
    assert_eq!(root["mcpServers"]["local"]["command"], "node");
    assert_eq!(root["enabledPlugins"]["demo@official"], true);
    assert_eq!(root["permissions"]["allow"][0], "Read");
    assert_eq!(root["statusLine"]["command"], "status.sh");

    let env = root["env"].as_object().expect("env object");
    let env_keys: Vec<&str> = env.keys().map(String::as_str).collect();
    // Non-owned env keys remain untouched in exact relative order; cleared owned keys removed.
    let expected_non_owned = "DISABLE_TELEMETRY,API_TIMEOUT_MS,CLAUDE_CODE_USE_POWERSHELL_TOOL";
    let expected_owned =
        "ANTHROPIC_BASE_URL,ANTHROPIC_AUTH_TOKEN,ANTHROPIC_MODEL,ANTHROPIC_DEFAULT_SONNET_MODEL";
    assert_eq!(
        env_keys.join(","),
        format!("{expected_non_owned},{expected_owned}")
    );
    assert_eq!(env["DISABLE_TELEMETRY"], "1");
    assert_eq!(env["API_TIMEOUT_MS"], "600000");
    assert_eq!(env["CLAUDE_CODE_USE_POWERSHELL_TOOL"], "1");
    assert_eq!(env["ANTHROPIC_BASE_URL"], "https://relay-b.example.com");
    assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], "sk-auth-token-b");
    assert_eq!(env["ANTHROPIC_MODEL"], "claude-sonnet-4-5");
    assert_eq!(env["ANTHROPIC_DEFAULT_SONNET_MODEL"], "claude-sonnet-4-5");
}

#[test]
fn switch_between_auth_token_and_api_key_clears_unselected_credential() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let snap_a = service
        .add_provider(relay_input(
            "Token 中转",
            "https://token.example.com",
            "sk-token-1111",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add token provider");
    let id_a = snap_a.providers[0].id.clone();

    let snap_b = service
        .add_provider(relay_input(
            "ApiKey 中转",
            "https://apikey.example.com",
            "sk-apikey-2222",
            ClaudeAuthField::AnthropicApiKey,
            ClaudeModelConfig::default(),
        ))
        .expect("add apikey provider");
    let id_b = snap_b.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id_a)
        .expect("switch to A");
    let raw_a = fs::read_to_string(paths.claude_live_config_path()).expect("read A");
    let json_a: Value = serde_json::from_str(&raw_a).expect("parse A");
    assert_eq!(json_a["env"]["ANTHROPIC_AUTH_TOKEN"], "sk-token-1111");
    assert!(json_a["env"].get("ANTHROPIC_API_KEY").is_none());

    let switched_b = service
        .switch_provider(TargetAgent::ClaudeCode, &id_b)
        .expect("switch to B");
    assert_eq!(
        switched_b.active_provider_id.as_deref(),
        Some(id_b.as_str())
    );

    let raw_b = fs::read_to_string(paths.claude_live_config_path()).expect("read B");
    let json_b: Value = serde_json::from_str(&raw_b).expect("parse B");
    assert_eq!(
        json_b["env"]["ANTHROPIC_BASE_URL"],
        "https://apikey.example.com"
    );
    assert_eq!(json_b["env"]["ANTHROPIC_API_KEY"], "sk-apikey-2222");
    assert!(json_b["env"].get("ANTHROPIC_AUTH_TOKEN").is_none());
}

#[test]
fn first_write_backup_captures_original_bytes_once_across_multiple_switches() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let original_bytes = b"{\n  \"customOriginal\": true,\n  \"env\": {\n    \"ANTHROPIC_BASE_URL\": \"https://original.example.com\"\n  }\n}\n";
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, original_bytes).expect("write original");

    let service = SwitchService::new(paths.clone());
    let s1 = service
        .add_provider(relay_input(
            "中转 1",
            "https://one.example.com",
            "sk-one",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add 1");
    let s2 = service
        .add_provider(relay_input(
            "中转 2",
            "https://two.example.com",
            "sk-two",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add 2");

    let id_1 = s1.providers[0].id.clone();
    let id_2 = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id_1)
        .expect("first switch");
    service
        .switch_provider(TargetAgent::ClaudeCode, &id_2)
        .expect("second switch");

    let backup_dir = paths.first_write_backup_dir();
    let mut snapshot_files = Vec::new();
    let mut source_files = Vec::new();
    let backup_entries = fs::read_dir(&backup_dir).expect("read backup dir");
    for entry in backup_entries.flatten() {
        let p = entry.path();
        if p.to_string_lossy().ends_with(".source") {
            source_files.push(p);
        } else {
            snapshot_files.push(p);
        }
    }

    assert_eq!(source_files.len(), 1);
    assert_eq!(snapshot_files.len(), 1);
    assert_eq!(
        fs::read(&snapshot_files[0]).expect("read snapshot"),
        original_bytes
    );
    let marker = fs::read_to_string(&source_files[0]).expect("read source marker");
    assert_eq!(marker, live_path.to_string_lossy());

    #[cfg(unix)]
    {
        assert_eq!(file_mode(&snapshot_files[0]), 0o600);
        assert_eq!(file_mode(&source_files[0]), 0o600);
    }
}

#[test]
fn switch_aborts_cleanly_on_malformed_json_without_overwriting() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let broken = b"{\n  \"hooks\": [broken json\n";
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, broken).expect("write broken json");

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(relay_input(
            "中转站",
            "https://relay.example.com",
            "sk-test",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");

    let err = service
        .switch_provider(TargetAgent::ClaudeCode, &added.providers[0].id)
        .expect_err("malformed json must abort");
    assert!(matches!(err, CoreError::LiveConfigParse { .. }));

    // Original broken bytes are untouched; no backup created; active provider not updated.
    assert_eq!(fs::read(&live_path).expect("read broken"), broken);
    assert!(!paths.first_write_backup_dir().exists());
    assert!(!has_temp_files(&paths.claude_config_dir));

    let snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("get snapshot");
    assert_eq!(snap.active_provider_id, None);
}

#[test]
fn switch_aborts_cleanly_on_non_object_root_or_non_object_env() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
    let live_path = paths.claude_live_config_path();

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(relay_input(
            "中转站",
            "https://relay.example.com",
            "sk-test",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");
    let id = added.providers[0].id.clone();

    let array_root = b"[\"not-an-object\"]\n";
    fs::write(&live_path, array_root).expect("write array root");
    let err_root = service
        .switch_provider(TargetAgent::ClaudeCode, &id)
        .expect_err("non-object root must abort");
    assert!(matches!(err_root, CoreError::LiveConfigShape { .. }));
    assert_eq!(fs::read(&live_path).expect("read array root"), array_root);

    let string_env = b"{\"env\": \"bad\", \"hooks\": {}}\n";
    fs::write(&live_path, string_env).expect("write string env");
    let err_env = service
        .switch_provider(TargetAgent::ClaudeCode, &id)
        .expect_err("non-object env must abort");
    assert!(matches!(err_env, CoreError::LiveConfigShape { .. }));
    assert_eq!(fs::read(&live_path).expect("read string env"), string_env);
}

#[test]
fn environment_paths_honors_claude_config_dir_and_falls_back_to_home() {
    let tmp = TempDir::new().expect("tempdir");
    let home = tmp.path().join("home");
    let custom_claude = tmp.path().join("custom-claude");

    let custom_str = format!("  {}  ", custom_claude.display());
    let with_env = EnvironmentPaths::resolve_from_env(home.clone(), |key| match key {
        "CLAUDE_CONFIG_DIR" => Some(custom_str.clone()),
        _ => None,
    });
    assert_eq!(
        with_env.claude_live_config_path(),
        custom_claude.join("settings.json")
    );
    assert_eq!(
        with_env.store_file(),
        home.join(".cc-switch-pure").join("providers.json")
    );

    let blank_env = EnvironmentPaths::resolve_from_env(home.clone(), |key| match key {
        "CLAUDE_CONFIG_DIR" => Some("   ".to_string()),
        _ => None,
    });
    assert_eq!(
        blank_env.claude_live_config_path(),
        home.join(".claude").join("settings.json")
    );

    // End-to-end Switch writes to the CLAUDE_CONFIG_DIR target, not ~/.claude.
    let service = SwitchService::new(with_env);
    let added = service
        .add_provider(relay_input(
            "自定义目录中转",
            "https://custom-dir.example.com",
            "sk-custom-dir",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");
    service
        .switch_provider(TargetAgent::ClaudeCode, &added.providers[0].id)
        .expect("switch provider");

    assert!(custom_claude.join("settings.json").exists());
    assert!(!home.join(".claude").join("settings.json").exists());
}

#[cfg(unix)]
#[test]
fn switch_writes_through_symlink_without_replacing_symlink() {
    use std::os::unix::fs::symlink;

    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let dotfiles = tmp.path().join("dotfiles");
    fs::create_dir_all(&dotfiles).expect("create dotfiles dir");
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let real_file = dotfiles.join("claude-settings.json");
    fs::write(&real_file, "{\"hooks\": {\"keep\": true}}\n").expect("write real file");

    let live_link = paths.claude_live_config_path();
    symlink(&real_file, &live_link).expect("create symlink");

    let service = SwitchService::new(paths);
    let added = service
        .add_provider(relay_input(
            "符号链接测试",
            "https://symlink.example.com",
            "sk-symlink",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");
    service
        .switch_provider(TargetAgent::ClaudeCode, &added.providers[0].id)
        .expect("switch through symlink");

    let meta = fs::symlink_metadata(&live_link).expect("symlink metadata");
    assert!(meta.file_type().is_symlink(), "symlink must stay a symlink");

    let updated_raw = fs::read_to_string(&real_file).expect("read target");
    let updated: Value = serde_json::from_str(&updated_raw).expect("parse target");
    assert_eq!(updated["hooks"]["keep"], true);
    assert_eq!(
        updated["env"]["ANTHROPIC_BASE_URL"],
        "https://symlink.example.com"
    );
}

#[test]
fn concurrent_switches_serialize_without_corruption() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = Arc::new(SwitchService::new(paths.clone()));

    let s1 = service
        .add_provider(relay_input(
            "并发 A",
            "https://a.example.com",
            "sk-a",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add A");
    let s2 = service
        .add_provider(relay_input(
            "并发 B",
            "https://b.example.com",
            "sk-b",
            ClaudeAuthField::AnthropicApiKey,
            ClaudeModelConfig::default(),
        ))
        .expect("add B");

    let id_a = s1.providers[0].id.clone();
    let id_b = s2.providers[1].id.clone();

    let mut handles = Vec::new();
    for i in 0..8 {
        let svc = Arc::clone(&service);
        let target_id = if i % 2 == 0 {
            id_a.clone()
        } else {
            id_b.clone()
        };
        handles.push(thread::spawn(move || {
            svc.switch_provider(TargetAgent::ClaudeCode, &target_id)
                .expect("concurrent switch");
        }));
    }

    for handle in handles {
        handle.join().expect("thread join");
    }

    let final_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("final snapshot");
    let active_id = final_snap.active_provider_id.expect("active provider set");

    let raw = fs::read_to_string(paths.claude_live_config_path()).expect("read final config");
    let json: Value = serde_json::from_str(&raw).expect("valid final json");
    if active_id == id_a {
        assert_eq!(json["env"]["ANTHROPIC_BASE_URL"], "https://a.example.com");
        assert_eq!(json["env"]["ANTHROPIC_AUTH_TOKEN"], "sk-a");
        assert!(json["env"].get("ANTHROPIC_API_KEY").is_none());
    } else {
        assert_eq!(active_id, id_b);
        assert_eq!(json["env"]["ANTHROPIC_BASE_URL"], "https://b.example.com");
        assert_eq!(json["env"]["ANTHROPIC_API_KEY"], "sk-b");
        assert!(json["env"].get("ANTHROPIC_AUTH_TOKEN").is_none());
    }

    assert!(!has_temp_files(&paths.claude_config_dir));
    assert!(!has_temp_files(&paths.app_data_dir));
}
