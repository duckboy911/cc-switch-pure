use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CoreError, CreateProviderInput,
    EnvironmentPaths, ProviderSpec, SwitchService, TargetAgent, UpdateProviderInput,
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

fn official_input(name: &str, api_key: &str, models: ClaudeModelConfig) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: api_key.to_string(),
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
    assert_invalid_url(&service, "https://?x=1");
    assert_invalid_url(&service, "https://#frag");
    assert_invalid_url(&service, "https://api.example.com:99999");
    assert_invalid_url(&service, "https://api.example.com:0");
    assert_invalid_url(&service, "https://api.example.com:");
    assert_invalid_url(&service, "https://api.example.com:abc");
    assert_invalid_url(&service, "https://api..example.com");
    assert_invalid_url(&service, "https://.");
    assert_invalid_url(&service, "https://relay.example.com/has space");

    assert!(!paths.store_file().exists());
}

#[test]
fn add_provider_accepts_case_insensitive_scheme_query_colons_and_ipv6_urls() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths);

    let valid_urls = [
        ("大写协议", "HTTPS://API.EXAMPLE.COM/v1"),
        ("含冒号查询参数", "https://api.example.com?k=a:b"),
        ("IPv6 本地地址", "http://[::1]:8080/v1"),
    ];

    for (name, url) in valid_urls {
        let added = service
            .add_provider(relay_input(
                name,
                url,
                "sk-valid-url-key",
                ClaudeAuthField::AnthropicAuthToken,
                ClaudeModelConfig::default(),
            ))
            .unwrap_or_else(|err| panic!("expected valid url {url}, got {err:?}"));
        let saved = added.providers.last().expect("saved provider");
        assert_eq!(saved.name, name);
    }

    let snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot");
    assert_eq!(snap.providers.len(), 3);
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

#[test]
fn add_claude_official_api_key_persists_without_base_url_and_validates_required_fields() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let empty_name = official_input("  ", "sk-ant-official", ClaudeModelConfig::default());
    assert!(matches!(
        service.add_provider(empty_name),
        Err(CoreError::Validation(_))
    ));

    let empty_key = official_input("Anthropic 官方", "   ", ClaudeModelConfig::default());
    assert!(matches!(
        service.add_provider(empty_key),
        Err(CoreError::Validation(_))
    ));
    assert!(!paths.store_file().exists());

    let added = service
        .add_provider(official_input(
            "  Anthropic 官方  ",
            "  sk-ant-api03-official-9999  ",
            ClaudeModelConfig {
                model: Some("  claude-sonnet-4-5  ".to_string()),
                sonnet_model: None,
                opus_model: Some("claude-opus-4-1".to_string()),
                haiku_model: Some("   ".to_string()),
                small_fast_model: None,
            },
        ))
        .expect("add official provider");

    assert_eq!(added.providers.len(), 1);
    assert_eq!(added.active_provider_id, None);
    assert_eq!(added.providers[0].name, "Anthropic 官方");
    assert_eq!(
        added.providers[0].spec,
        ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: "sk-ant-api03-official-9999".to_string(),
            models: ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                sonnet_model: None,
                opus_model: Some("claude-opus-4-1".to_string()),
                haiku_model: None,
                small_fast_model: None,
            },
        })
    );
    assert!(!paths.claude_live_config_path().exists());
}

#[test]
fn switch_to_claude_official_api_key_clears_relay_fields_and_preserves_non_owned() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");

    let original = "{\n    \"hooks\": {\n        \"PostToolUse\": [\n            \"echo done\"\n        ]\n    },\n    \"model\": \"stale-cli-model\",\n    \"mcpServers\": {\n        \"fs\": {\n            \"command\": \"npx\"\n        }\n    },\n    \"env\": {\n        \"DISABLE_TELEMETRY\": \"1\",\n        \"ANTHROPIC_BASE_URL\": \"https://stale-relay.example.com\",\n        \"ANTHROPIC_AUTH_TOKEN\": \"sk-stale-relay-token\",\n        \"ANTHROPIC_DEFAULT_HAIKU_MODEL\": \"stale-haiku\",\n        \"API_TIMEOUT_MS\": \"600000\"\n    }\n}\n";
    let live_path = paths.claude_live_config_path();
    fs::write(&live_path, original).expect("write initial live config");

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(official_input(
            "Anthropic 官方",
            "sk-ant-api03-official-1234",
            ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                sonnet_model: Some("claude-sonnet-4-5".to_string()),
                opus_model: None,
                haiku_model: None,
                small_fast_model: Some("claude-haiku-4-5".to_string()),
            },
        ))
        .expect("add official provider");
    let official_id = added.providers[0].id.clone();

    let switched = service
        .switch_provider(TargetAgent::ClaudeCode, &official_id)
        .expect("switch to official provider");
    assert_eq!(
        switched.active_provider_id.as_deref(),
        Some(official_id.as_str())
    );

    #[cfg(unix)]
    assert_eq!(file_mode(&live_path), 0o600);

    let updated_raw = fs::read_to_string(&live_path).expect("read updated live config");
    assert!(
        updated_raw.contains("\n    \"hooks\":"),
        "should preserve 4-space indentation"
    );

    let json: Value = serde_json::from_str(&updated_raw).expect("parse updated json");
    let root = json.as_object().expect("root object");
    let root_keys: Vec<&str> = root.keys().map(String::as_str).collect();
    assert_eq!(root_keys.join(","), "hooks,mcpServers,env");
    assert_eq!(root["hooks"]["PostToolUse"][0], "echo done");
    assert_eq!(root["mcpServers"]["fs"]["command"], "npx");

    let env = root["env"].as_object().expect("env object");
    assert!(!env.contains_key("ANTHROPIC_BASE_URL"));
    assert!(!env.contains_key("ANTHROPIC_AUTH_TOKEN"));
    assert!(!env.contains_key("ANTHROPIC_DEFAULT_OPUS_MODEL"));
    assert!(!env.contains_key("ANTHROPIC_DEFAULT_HAIKU_MODEL"));

    assert_eq!(env["DISABLE_TELEMETRY"], "1");
    assert_eq!(env["API_TIMEOUT_MS"], "600000");
    assert_eq!(env["ANTHROPIC_API_KEY"], "sk-ant-api03-official-1234");
    assert_eq!(env["ANTHROPIC_MODEL"], "claude-sonnet-4-5");
    assert_eq!(env["ANTHROPIC_DEFAULT_SONNET_MODEL"], "claude-sonnet-4-5");
    assert_eq!(env["ANTHROPIC_SMALL_FAST_MODEL"], "claude-haiku-4-5");

    let env_keys: Vec<&str> = env.keys().map(String::as_str).collect();
    let expected_env_keys = [
        "DISABLE_TELEMETRY",
        "API_TIMEOUT_MS",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_MODEL",
        "ANTHROPIC_DEFAULT_SONNET_MODEL",
        "ANTHROPIC_SMALL_FAST_MODEL",
    ];
    assert_eq!(env_keys, expected_env_keys);
}

#[test]
fn switch_between_claude_relay_and_official_api_key_round_trips_cleanly() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let s1 = service
        .add_provider(relay_input(
            "中转站",
            "https://relay.example.com",
            "sk-relay-token",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig {
                model: Some("relay-model".to_string()),
                ..ClaudeModelConfig::default()
            },
        ))
        .expect("add relay");
    let relay_id = s1.providers[0].id.clone();

    let official_in = official_input("官方直连", "sk-official-key", ClaudeModelConfig::default());
    let s2 = service.add_provider(official_in).expect("add official");
    let official_id = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &relay_id)
        .expect("switch to relay");
    service
        .switch_provider(TargetAgent::ClaudeCode, &official_id)
        .expect("switch to official");

    let raw_official = fs::read_to_string(paths.claude_live_config_path()).expect("read official");
    let json_official: Value = serde_json::from_str(&raw_official).expect("parse official");
    let env_official = json_official["env"].as_object().expect("official env");
    assert_eq!(env_official["ANTHROPIC_API_KEY"], "sk-official-key");
    assert!(!env_official.contains_key("ANTHROPIC_BASE_URL"));
    assert!(!env_official.contains_key("ANTHROPIC_AUTH_TOKEN"));
    assert!(!env_official.contains_key("ANTHROPIC_MODEL"));

    service
        .switch_provider(TargetAgent::ClaudeCode, &relay_id)
        .expect("switch back to relay");

    let raw_relay = fs::read_to_string(paths.claude_live_config_path()).expect("read relay");
    let json_relay: Value = serde_json::from_str(&raw_relay).expect("parse relay");
    let env = json_relay["env"].as_object().expect("relay env");
    assert_eq!(env["ANTHROPIC_BASE_URL"], "https://relay.example.com");
    assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], "sk-relay-token");
    assert_eq!(env["ANTHROPIC_MODEL"], "relay-model");
    assert!(!env.contains_key("ANTHROPIC_API_KEY"));
}

#[test]
fn edit_inactive_provider_updates_store_without_touching_live_config() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let s1 = service
        .add_provider(relay_input(
            "生效中转",
            "https://active.example.com",
            "sk-active",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add active");
    let id_a = s1.providers[0].id.clone();

    let s2 = service
        .add_provider(relay_input(
            "备用中转",
            "https://backup.example.com",
            "sk-backup-old",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add backup");
    let id_b = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id_a)
        .expect("switch to active");
    let live_path = paths.claude_live_config_path();
    let live_before = fs::read(&live_path).expect("read live before edit");

    let updated = service
        .update_provider(UpdateProviderInput {
            id: id_b.clone(),
            name: "  官方备用  ".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
                api_key: "sk-official-new".to_string(),
                models: ClaudeModelConfig {
                    model: Some("claude-sonnet-4-5".to_string()),
                    ..ClaudeModelConfig::default()
                },
            }),
        })
        .expect("edit inactive provider");

    assert_eq!(updated.active_provider_id.as_deref(), Some(id_a.as_str()));
    let edited_b = updated
        .providers
        .iter()
        .find(|p| p.id == id_b)
        .expect("edited provider exists");
    assert_eq!(edited_b.name, "官方备用");
    assert_eq!(
        edited_b.spec,
        ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: "sk-official-new".to_string(),
            models: ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                ..ClaudeModelConfig::default()
            },
        })
    );

    // Editing an inactive Provider must never touch the Live Config.
    assert_eq!(fs::read(&live_path).expect("read live after"), live_before);

    // Persisted store reflects the edit across reloads.
    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("reload snapshot");
    assert_eq!(reloaded.providers, updated.providers);
}

#[test]
fn edit_active_provider_immediately_rewrites_live_config_including_mode_change() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
    let live_path = paths.claude_live_config_path();
    let initial =
        "{\n  \"hooks\": {\"keep\": true},\n  \"env\": {\"DISABLE_TELEMETRY\": \"1\"}\n}\n";
    fs::write(&live_path, initial).expect("write initial live config");

    let service = SwitchService::new(paths.clone());
    let added = service
        .add_provider(relay_input(
            "主力中转",
            "https://old.relay.example.com",
            "sk-old-token",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig {
                model: Some("claude-old".to_string()),
                ..ClaudeModelConfig::default()
            },
        ))
        .expect("add relay");
    let id = added.providers[0].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id)
        .expect("switch to active");

    // Step 1: Edit Active Provider within relay mode (URL, key, auth field, model).
    let edited_relay = service
        .update_provider(UpdateProviderInput {
            id: id.clone(),
            name: "主力中转 v2".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: "https://new.relay.example.com".to_string(),
                api_key: "sk-new-apikey".to_string(),
                auth_field: ClaudeAuthField::AnthropicApiKey,
                models: ClaudeModelConfig {
                    model: Some("claude-sonnet-4-5".to_string()),
                    opus_model: Some("claude-opus-4-1".to_string()),
                    ..ClaudeModelConfig::default()
                },
            }),
        })
        .expect("edit active relay provider");
    assert_eq!(
        edited_relay.active_provider_id.as_deref(),
        Some(id.as_str())
    );

    let raw_v2 = fs::read_to_string(&live_path).expect("read v2 live config");
    let json_v2: Value = serde_json::from_str(&raw_v2).expect("parse v2 json");
    assert_eq!(json_v2["hooks"]["keep"], true);
    let env_v2 = json_v2["env"].as_object().expect("env v2");
    assert_eq!(env_v2["DISABLE_TELEMETRY"], "1");
    assert_eq!(
        env_v2["ANTHROPIC_BASE_URL"],
        "https://new.relay.example.com"
    );
    assert_eq!(env_v2["ANTHROPIC_API_KEY"], "sk-new-apikey");
    assert!(!env_v2.contains_key("ANTHROPIC_AUTH_TOKEN"));
    assert_eq!(env_v2["ANTHROPIC_MODEL"], "claude-sonnet-4-5");
    assert_eq!(env_v2["ANTHROPIC_DEFAULT_OPUS_MODEL"], "claude-opus-4-1");

    // Step 2: Edit Active Provider switching mode from relay to official API key.
    service
        .update_provider(UpdateProviderInput {
            id: id.clone(),
            name: "已转为官方".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
                api_key: "sk-ant-api03-switched".to_string(),
                models: ClaudeModelConfig::default(),
            }),
        })
        .expect("edit active provider to official mode");

    let raw_v3 = fs::read_to_string(&live_path).expect("read v3 live config");
    let json_v3: Value = serde_json::from_str(&raw_v3).expect("parse v3 json");
    assert_eq!(json_v3["hooks"]["keep"], true);
    let env_v3 = json_v3["env"].as_object().expect("env v3");
    assert_eq!(env_v3["DISABLE_TELEMETRY"], "1");
    assert_eq!(env_v3["ANTHROPIC_API_KEY"], "sk-ant-api03-switched");
    assert!(!env_v3.contains_key("ANTHROPIC_BASE_URL"));
    assert!(!env_v3.contains_key("ANTHROPIC_AUTH_TOKEN"));
    assert!(!env_v3.contains_key("ANTHROPIC_MODEL"));
    assert!(!env_v3.contains_key("ANTHROPIC_DEFAULT_OPUS_MODEL"));
}

#[test]
fn edit_active_provider_aborts_atomically_when_live_config_is_malformed() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let added = service
        .add_provider(relay_input(
            "原始中转",
            "https://orig.example.com",
            "sk-orig-key",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");
    let id = added.providers[0].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id)
        .expect("switch active");

    // Corrupt the Live Config externally before editing the Active Provider.
    let live_path = paths.claude_live_config_path();
    let malformed = b"{\n  \"env\": [broken json\n";
    fs::write(&live_path, malformed).expect("corrupt live config");

    let err = service
        .update_provider(UpdateProviderInput {
            id: id.clone(),
            name: "尝试修改名称".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: "https://changed.example.com".to_string(),
                api_key: "sk-changed-key".to_string(),
                auth_field: ClaudeAuthField::AnthropicApiKey,
                models: ClaudeModelConfig::default(),
            }),
        })
        .expect_err("malformed live config must abort active provider edit");

    assert!(matches!(err, CoreError::LiveConfigParse { .. }));

    // Neither Live Config nor providers.json may diverge.
    assert_eq!(fs::read(&live_path).expect("read malformed"), malformed);
    assert!(!has_temp_files(&paths.claude_config_dir));
    assert!(!has_temp_files(&paths.app_data_dir));

    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("reload after failed edit");
    assert_eq!(reloaded.active_provider_id.as_deref(), Some(id.as_str()));
    assert_eq!(reloaded.providers[0].name, "原始中转");
    assert_eq!(reloaded.providers[0].spec, added.providers[0].spec);
}

#[test]
fn edit_provider_validates_inputs_and_rejects_unknown_id() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths);

    let added = service
        .add_provider(relay_input(
            "中转站",
            "https://relay.example.com",
            "sk-valid",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add provider");
    let id = added.providers[0].id.clone();

    let empty_name = UpdateProviderInput {
        id: id.clone(),
        name: "   ".to_string(),
        spec: added.providers[0].spec.clone(),
    };
    assert!(matches!(
        service.update_provider(empty_name),
        Err(CoreError::Validation(_))
    ));

    let bad_url = UpdateProviderInput {
        id: id.clone(),
        name: "中转站".to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
            base_url: "ftp://invalid.example.com".to_string(),
            api_key: "sk-valid".to_string(),
            auth_field: ClaudeAuthField::AnthropicAuthToken,
            models: ClaudeModelConfig::default(),
        }),
    };
    assert!(matches!(
        service.update_provider(bad_url),
        Err(CoreError::Validation(_))
    ));

    let empty_official_key = UpdateProviderInput {
        id: id.clone(),
        name: "官方".to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: "  ".to_string(),
            models: ClaudeModelConfig::default(),
        }),
    };
    assert!(matches!(
        service.update_provider(empty_official_key),
        Err(CoreError::Validation(_))
    ));

    let missing_id = UpdateProviderInput {
        id: "non-existent-id".to_string(),
        name: "中转站".to_string(),
        spec: added.providers[0].spec.clone(),
    };
    assert!(matches!(
        service.update_provider(missing_id),
        Err(CoreError::ProviderNotFound(_))
    ));

    let snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot unchanged");
    assert_eq!(snap.providers, added.providers);
}

#[test]
fn duplicate_provider_creates_distinct_editable_copy_without_altering_active_or_live_config() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let added = service
        .add_provider(relay_input(
            "主力中转",
            "https://primary.example.com",
            "sk-primary-1234",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig {
                model: Some("claude-sonnet-4-5".to_string()),
                ..ClaudeModelConfig::default()
            },
        ))
        .expect("add relay");
    let orig_id = added.providers[0].id.clone();
    let orig_spec = added.providers[0].spec.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &orig_id)
        .expect("switch active");
    let live_path = paths.claude_live_config_path();
    let live_before = fs::read(&live_path).expect("read live before duplicate");

    let dup_1 = service
        .duplicate_provider(TargetAgent::ClaudeCode, &orig_id)
        .expect("first duplicate");
    assert_eq!(dup_1.providers.len(), 2);
    assert_eq!(dup_1.active_provider_id.as_deref(), Some(orig_id.as_str()));

    let copy_1 = dup_1
        .providers
        .iter()
        .find(|p| p.id != orig_id)
        .expect("first copy");
    assert_eq!(copy_1.name, "主力中转 (副本)");
    assert_eq!(copy_1.spec, orig_spec);
    assert_eq!(fs::read(&live_path).expect("live unchanged"), live_before);

    // Duplicating a second time produces a unique name and distinct ID.
    let dup_2 = service
        .duplicate_provider(TargetAgent::ClaudeCode, &orig_id)
        .expect("second duplicate");
    assert_eq!(dup_2.providers.len(), 3);
    assert_eq!(dup_2.active_provider_id.as_deref(), Some(orig_id.as_str()));

    let copy_2 = dup_2
        .providers
        .iter()
        .find(|p| p.id != orig_id && p.id != copy_1.id)
        .expect("second copy");
    assert_eq!(copy_2.name, "主力中转 (副本 2)");
    assert_eq!(copy_2.spec, orig_spec);

    // Editing the copy leaves the original Active Provider and Live Config untouched.
    let edited = service
        .update_provider(UpdateProviderInput {
            id: copy_1.id.clone(),
            name: "主力中转 - Opus 变体".to_string(),
            spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: "https://primary.example.com".to_string(),
                api_key: "sk-variant-key".to_string(),
                auth_field: ClaudeAuthField::AnthropicAuthToken,
                models: ClaudeModelConfig {
                    model: Some("claude-opus-4-1".to_string()),
                    ..ClaudeModelConfig::default()
                },
            }),
        })
        .expect("edit copy");
    let orig_after = edited
        .providers
        .iter()
        .find(|p| p.id == orig_id)
        .expect("original still present");
    assert_eq!(orig_after.name, "主力中转");
    assert_eq!(orig_after.spec, orig_spec);
    let live_after = fs::read(&live_path).expect("read live after copy edit");
    assert_eq!(live_after, live_before);

    // Unknown ID is rejected cleanly.
    let missing = service.duplicate_provider(TargetAgent::ClaudeCode, "unknown-id");
    assert!(matches!(missing, Err(CoreError::ProviderNotFound(_))));
}

#[test]
fn delete_inactive_provider_removes_entry_without_touching_live_config() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let s1 = service
        .add_provider(relay_input(
            "生效中转",
            "https://active.example.com",
            "sk-active",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add A");
    let id_a = s1.providers[0].id.clone();

    let backup_b = official_input("备用官方", "sk-official", ClaudeModelConfig::default());
    let s2 = service.add_provider(backup_b).expect("add B");
    let id_b = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id_a)
        .expect("switch A");
    let live_path = paths.claude_live_config_path();
    let live_before = fs::read(&live_path).expect("read live before delete");

    let after_delete = service
        .delete_provider(TargetAgent::ClaudeCode, &id_b)
        .expect("delete inactive provider");
    assert_eq!(after_delete.providers.len(), 1);
    assert_eq!(after_delete.providers[0].id, id_a);
    assert_eq!(
        after_delete.active_provider_id.as_deref(),
        Some(id_a.as_str())
    );
    assert_eq!(fs::read(&live_path).expect("live unchanged"), live_before);

    let missing = service.delete_provider(TargetAgent::ClaudeCode, &id_b);
    assert!(matches!(missing, Err(CoreError::ProviderNotFound(_))));

    let reloaded = SwitchService::new(paths)
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("reload after delete");
    assert_eq!(reloaded.providers.len(), 1);
    assert_eq!(reloaded.providers[0].id, id_a);
}

#[test]
fn delete_active_provider_is_rejected_until_switched_to_another() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let s1 = service
        .add_provider(relay_input(
            "中转 A",
            "https://a.example.com",
            "sk-a",
            ClaudeAuthField::AnthropicAuthToken,
            ClaudeModelConfig::default(),
        ))
        .expect("add A");
    let id_a = s1.providers[0].id.clone();

    let official_b = official_input("官方 B", "sk-b", ClaudeModelConfig::default());
    let s2 = service.add_provider(official_b).expect("add B");
    let id_b = s2.providers[1].id.clone();

    service
        .switch_provider(TargetAgent::ClaudeCode, &id_a)
        .expect("switch A");

    let err = service
        .delete_provider(TargetAgent::ClaudeCode, &id_a)
        .expect_err("deleting active provider must fail");
    assert!(matches!(err, CoreError::CannotDeleteActiveProvider));
    assert!(err.to_string().contains("切换"));

    // Store still contains both providers with A active.
    let unchanged = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("snapshot unchanged");
    assert_eq!(unchanged.providers.len(), 2);
    let active_after_reject = unchanged.active_provider_id.as_deref();
    assert_eq!(active_after_reject, Some(id_a.as_str()));

    // After switching to B, deleting A succeeds cleanly.
    service
        .switch_provider(TargetAgent::ClaudeCode, &id_b)
        .expect("switch B");
    let after = service
        .delete_provider(TargetAgent::ClaudeCode, &id_a)
        .expect("delete former active provider");
    assert_eq!(after.providers.len(), 1);
    assert_eq!(after.providers[0].id, id_b);
    assert_eq!(after.active_provider_id.as_deref(), Some(id_b.as_str()));
}
