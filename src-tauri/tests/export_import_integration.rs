use std::collections::HashSet;
use std::fs;
use std::path::Path;

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CodexProviderSettings, CoreError,
    CreateProviderInput, EnvironmentPaths, ProviderSpec, SwitchService, TargetAgent,
    EXPORT_SCHEMA_VERSION,
};
use serde_json::{json, Value};
use tempfile::TempDir;

fn test_paths(tmp: &TempDir) -> EnvironmentPaths {
    EnvironmentPaths::new(
        tmp.path().join("app-data"),
        tmp.path().join("claude-config"),
        tmp.path().join("codex-config"),
    )
}

fn claude_relay_input(
    name: &str,
    base_url: &str,
    api_key: &str,
    auth_field: ClaudeAuthField,
    model: Option<&str>,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay {
            base_url: base_url.to_string(),
            api_key: api_key.to_string(),
            auth_field,
            models: ClaudeModelConfig {
                model: model.map(str::to_string),
                ..ClaudeModelConfig::default()
            },
        }),
    }
}

fn claude_official_input(name: &str, api_key: &str, model: Option<&str>) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: api_key.to_string(),
            models: ClaudeModelConfig {
                model: model.map(str::to_string),
                ..ClaudeModelConfig::default()
            },
        }),
    }
}

fn codex_relay_input(
    name: &str,
    base_url: &str,
    api_key: &str,
    wire_api: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
            base_url: base_url.to_string(),
            api_key: api_key.to_string(),
            wire_api: wire_api.to_string(),
            model: model.map(str::to_string),
            model_reasoning_effort: effort.map(str::to_string),
        }),
    }
}

fn codex_official_input(
    name: &str,
    api_key: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
            api_key: api_key.to_string(),
            model: model.map(str::to_string),
            model_reasoning_effort: effort.map(str::to_string),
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

fn populate_both_agents(service: &SwitchService) -> (String, String) {
    let claude_relay = service
        .add_provider(claude_relay_input(
            "主力 Claude 中转",
            "https://claude-relay.example.com",
            "sk-ant-relay-1111",
            ClaudeAuthField::AnthropicAuthToken,
            Some("claude-sonnet-4-5"),
        ))
        .expect("add claude relay");
    let active_claude_id = claude_relay.providers[0].id.clone();

    service
        .add_provider(claude_official_input(
            "Anthropic 官方",
            "sk-ant-official-2222",
            Some("claude-opus-4-1"),
        ))
        .expect("add claude official");

    let codex_relay = service
        .add_provider(codex_relay_input(
            "主力 Codex 中转",
            "https://codex-relay.example.com/v1",
            "sk-codex-relay-3333",
            "responses",
            Some("gpt-5.4"),
            Some("high"),
        ))
        .expect("add codex relay");
    let active_codex_id = codex_relay.providers[0].id.clone();

    service
        .add_provider(codex_official_input(
            "OpenAI 官方",
            "sk-openai-official-4444",
            Some("o3"),
            Some("medium"),
        ))
        .expect("add codex official");

    service
        .switch_provider(TargetAgent::ClaudeCode, &active_claude_id)
        .expect("switch claude active");
    service
        .switch_provider(TargetAgent::Codex, &active_codex_id)
        .expect("switch codex active");

    (active_claude_id, active_codex_id)
}

#[test]
fn export_writes_versioned_json_across_both_agents_without_machine_paths() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    populate_both_agents(&service);

    let claude_before = fs::read(paths.claude_live_config_path()).expect("read claude live");
    let codex_before = fs::read(paths.codex_live_config_path()).expect("read codex live");

    let export_dir = tmp.path().join("exports");
    let export_path = export_dir.join("providers-backup.json");
    let result = service
        .export_providers_to_path(&export_path)
        .expect("export providers to path");

    assert_eq!(result.path, export_path.display().to_string());
    assert_eq!(result.total_count, 4);
    assert_eq!(result.claude_code_count, 2);
    assert_eq!(result.codex_count, 2);
    assert!(export_path.exists());
    assert!(!has_temp_files(&export_dir));

    #[cfg(unix)]
    assert_eq!(file_mode(&export_path), 0o600);

    let raw = fs::read_to_string(&export_path).expect("read exported json");
    let parsed: Value = serde_json::from_str(&raw).expect("parse exported json");
    assert_eq!(parsed["schema_version"], EXPORT_SCHEMA_VERSION);
    let exported_at = parsed["exported_at"]
        .as_str()
        .expect("exported_at should be a string");
    assert!(exported_at.ends_with('Z'));
    assert_eq!(exported_at.len(), 20);

    // Export excludes machine-specific paths and active provider bindings.
    assert!(parsed.get("active_providers").is_none());
    assert!(parsed.get("backup_dir").is_none());
    let app_data = paths.app_data_dir.to_string_lossy();
    let claude_dir = paths.claude_config_dir.to_string_lossy();
    let codex_dir = paths.codex_config_dir.to_string_lossy();
    assert!(!raw.contains(app_data.as_ref()));
    assert!(!raw.contains(claude_dir.as_ref()));
    assert!(!raw.contains(codex_dir.as_ref()));
    assert!(!raw.contains("first-write"));

    let providers = parsed["providers"].as_array().expect("providers array");
    assert_eq!(providers.len(), 4);
    assert_eq!(providers[0]["name"], "主力 Claude 中转");
    assert_eq!(providers[0]["spec"]["target_agent"], "claude_code");
    assert_eq!(providers[1]["name"], "Anthropic 官方");
    assert_eq!(providers[2]["name"], "主力 Codex 中转");
    assert_eq!(providers[2]["spec"]["target_agent"], "codex");
    assert_eq!(providers[3]["name"], "OpenAI 官方");

    // In-memory JSON export matches the same schema and provider set.
    let raw_mem = service
        .export_providers_json()
        .expect("export providers json string");
    let parsed_mem: Value = serde_json::from_str(&raw_mem).expect("parse in-memory json");
    assert_eq!(parsed_mem["schema_version"], EXPORT_SCHEMA_VERSION);
    assert_eq!(parsed_mem["providers"], parsed["providers"]);

    // Exporting never mutates any Live Config on disk.
    assert_eq!(
        fs::read(paths.claude_live_config_path()).expect("read claude after"),
        claude_before
    );
    assert_eq!(
        fs::read(paths.codex_live_config_path()).expect("read codex after"),
        codex_before
    );
}

#[test]
fn export_handles_empty_store_and_rejects_empty_path() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths);

    let export_path = tmp.path().join("empty-export.json");
    let result = service
        .export_providers_to_path(&export_path)
        .expect("export empty store");

    assert_eq!(result.total_count, 0);
    assert_eq!(result.claude_code_count, 0);
    assert_eq!(result.codex_count, 0);

    #[cfg(unix)]
    assert_eq!(file_mode(&export_path), 0o600);

    let raw = fs::read_to_string(&export_path).expect("read empty export");
    let parsed: Value = serde_json::from_str(&raw).expect("parse empty export");
    assert_eq!(parsed["schema_version"], EXPORT_SCHEMA_VERSION);
    assert_eq!(parsed["providers"].as_array().map(Vec::len), Some(0));

    assert!(matches!(
        service.export_providers_to_path(Path::new("")),
        Err(CoreError::Validation(_))
    ));
    assert!(matches!(
        service.export_providers_to_path(Path::new("   ")),
        Err(CoreError::Validation(_))
    ));
}

#[test]
fn export_import_round_trip_to_fresh_machine_never_touches_live_configs() {
    let machine_a_tmp = TempDir::new().expect("machine a tempdir");
    let machine_a = SwitchService::new(test_paths(&machine_a_tmp));
    populate_both_agents(&machine_a);

    let transfer_file = machine_a_tmp.path().join("transfer-bundle.json");
    machine_a
        .export_providers_to_path(&transfer_file)
        .expect("export from machine A");

    let machine_b_tmp = TempDir::new().expect("machine b tempdir");
    let paths_b = test_paths(&machine_b_tmp);
    fs::create_dir_all(&paths_b.claude_config_dir).expect("create claude dir");
    fs::create_dir_all(&paths_b.codex_config_dir).expect("create codex dir");

    let claude_live_bytes =
        b"{\n  \"hooks\": {\"keep\": true},\n  \"env\": {\"EXISTING\": \"1\"}\n}\n";
    let codex_toml_bytes = b"# user comment\nmodel = \"existing-model\"\n";
    let codex_auth_bytes = b"{\n  \"tokens\": {\"access_token\": \"tok-keep\"}\n}\n";

    fs::write(paths_b.claude_live_config_path(), claude_live_bytes).expect("seed claude live");
    fs::write(paths_b.codex_live_config_path(), codex_toml_bytes).expect("seed codex toml");
    fs::write(paths_b.codex_auth_config_path(), codex_auth_bytes).expect("seed codex auth");

    let machine_b = SwitchService::new(paths_b.clone());
    let summary = machine_b
        .import_providers_from_path(&transfer_file)
        .expect("import on machine B");

    assert_eq!(summary.imported_count, 4);
    assert_eq!(summary.claude_code_count, 2);
    assert_eq!(summary.codex_count, 2);
    assert_eq!(summary.renamed_id_count, 0);

    // Live Configs and backup directory on machine B remain completely untouched.
    assert_eq!(
        fs::read(paths_b.claude_live_config_path()).expect("read claude live B"),
        claude_live_bytes
    );
    assert_eq!(
        fs::read(paths_b.codex_live_config_path()).expect("read codex toml B"),
        codex_toml_bytes
    );
    assert_eq!(
        fs::read(paths_b.codex_auth_config_path()).expect("read codex auth B"),
        codex_auth_bytes
    );
    assert!(!paths_b.first_write_backup_dir().exists());
    assert!(!has_temp_files(&paths_b.app_data_dir));

    #[cfg(unix)]
    assert_eq!(file_mode(&paths_b.store_file()), 0o600);

    // Imported Providers appear under each Target Agent with no Active Provider forced.
    let claude_snap_b = machine_b
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude snapshot B");
    assert_eq!(claude_snap_b.active_provider_id, None);
    assert_eq!(claude_snap_b.providers.len(), 2);
    assert_eq!(claude_snap_b.providers[0].name, "主力 Claude 中转");
    assert_eq!(claude_snap_b.providers[1].name, "Anthropic 官方");

    let codex_snap_b = machine_b
        .get_snapshot(TargetAgent::Codex)
        .expect("codex snapshot B");
    assert_eq!(codex_snap_b.active_provider_id, None);
    assert_eq!(codex_snap_b.providers.len(), 2);
    assert_eq!(codex_snap_b.providers[0].name, "主力 Codex 中转");
    assert_eq!(codex_snap_b.providers[1].name, "OpenAI 官方");

    // Imported Providers are immediately usable for explicit Switch on machine B.
    let switched_claude = machine_b
        .switch_provider(TargetAgent::ClaudeCode, &claude_snap_b.providers[0].id)
        .expect("switch imported claude provider");
    assert_eq!(
        switched_claude.active_provider_id.as_deref(),
        Some(claude_snap_b.providers[0].id.as_str())
    );
    let claude_path = paths_b.claude_live_config_path();
    let claude_raw = fs::read_to_string(&claude_path).expect("read claude live after");
    let claude_after: Value = serde_json::from_str(&claude_raw).expect("parse claude live");
    assert_eq!(claude_after["hooks"]["keep"], true);
    assert_eq!(
        claude_after["env"]["ANTHROPIC_BASE_URL"],
        "https://claude-relay.example.com"
    );
}

#[test]
fn import_merges_with_collision_safe_ids_preserves_active_providers_and_live_configs() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let claude_snap = service
        .add_provider(claude_relay_input(
            "主力中转",
            "https://claude-orig.example.com",
            "sk-claude-orig",
            ClaudeAuthField::AnthropicAuthToken,
            Some("claude-sonnet-4-5"),
        ))
        .expect("add claude");
    let active_claude_id = claude_snap.providers[0].id.clone();
    service
        .switch_provider(TargetAgent::ClaudeCode, &active_claude_id)
        .expect("switch claude");

    let codex_snap = service
        .add_provider(codex_relay_input(
            "Codex 主力",
            "https://codex-orig.example.com/v1",
            "sk-codex-orig",
            "responses",
            Some("gpt-5.4"),
            Some("high"),
        ))
        .expect("add codex");
    let active_codex_id = codex_snap.providers[0].id.clone();
    service
        .switch_provider(TargetAgent::Codex, &active_codex_id)
        .expect("switch codex");

    let export_path = tmp.path().join("self-backup.json");
    service
        .export_providers_to_path(&export_path)
        .expect("export self");

    let claude_live_before = fs::read(paths.claude_live_config_path()).expect("read claude live");
    let codex_live_before = fs::read(paths.codex_live_config_path()).expect("read codex live");

    // Re-importing our own export triggers ID and name collisions for both Target Agents.
    let first_import = service
        .import_providers_from_path(&export_path)
        .expect("first re-import");
    assert_eq!(first_import.imported_count, 2);
    assert_eq!(first_import.claude_code_count, 1);
    assert_eq!(first_import.codex_count, 1);
    assert_eq!(first_import.renamed_id_count, 2);

    let claude_after_1 = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude after 1st import");
    assert_eq!(
        claude_after_1.active_provider_id.as_deref(),
        Some(active_claude_id.as_str())
    );
    assert_eq!(claude_after_1.providers.len(), 2);
    assert_eq!(claude_after_1.providers[0].id, active_claude_id);
    assert_eq!(claude_after_1.providers[0].name, "主力中转");
    assert_ne!(claude_after_1.providers[1].id, active_claude_id);
    assert_eq!(claude_after_1.providers[1].name, "主力中转 (导入)");

    let codex_after_1 = service
        .get_snapshot(TargetAgent::Codex)
        .expect("codex after 1st import");
    assert_eq!(
        codex_after_1.active_provider_id.as_deref(),
        Some(active_codex_id.as_str())
    );
    assert_eq!(codex_after_1.providers.len(), 2);
    assert_eq!(codex_after_1.providers[0].id, active_codex_id);
    assert_eq!(codex_after_1.providers[0].name, "Codex 主力");
    assert_ne!(codex_after_1.providers[1].id, active_codex_id);
    assert_eq!(codex_after_1.providers[1].name, "Codex 主力 (导入)");

    // Second re-import increments disambiguation suffix cleanly.
    let second_import = service
        .import_providers_from_path(&export_path)
        .expect("second re-import");
    assert_eq!(second_import.imported_count, 2);
    assert_eq!(second_import.renamed_id_count, 2);

    let claude_after_2 = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude after 2nd import");
    assert_eq!(claude_after_2.providers.len(), 3);
    assert_eq!(claude_after_2.providers[2].name, "主力中转 (导入 2)");
    assert_eq!(
        claude_after_2.active_provider_id.as_deref(),
        Some(active_claude_id.as_str())
    );

    let codex_after_2 = service
        .get_snapshot(TargetAgent::Codex)
        .expect("codex after 2nd import");
    assert_eq!(codex_after_2.providers.len(), 3);
    assert_eq!(codex_after_2.providers[2].name, "Codex 主力 (导入 2)");
    assert_eq!(
        codex_after_2.active_provider_id.as_deref(),
        Some(active_codex_id.as_str())
    );

    let all_ids: HashSet<&str> = claude_after_2
        .providers
        .iter()
        .chain(codex_after_2.providers.iter())
        .map(|p| p.id.as_str())
        .collect();
    assert_eq!(all_ids.len(), 6);

    // Live Configs remain untouched across all imports.
    assert_eq!(
        fs::read(paths.claude_live_config_path()).expect("read claude live after"),
        claude_live_before
    );
    assert_eq!(
        fs::read(paths.codex_live_config_path()).expect("read codex live after"),
        codex_live_before
    );
}

#[test]
fn import_handles_cross_agent_and_batch_collisions_bom_and_corrupted_live_configs() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    fs::create_dir_all(&paths.claude_config_dir).expect("create claude dir");
    fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

    // Seed corrupted Live Configs to prove import never parses or touches Live Configs.
    let broken_claude = b"{not valid json";
    let broken_codex = b"[broken toml";
    fs::write(paths.claude_live_config_path(), broken_claude).expect("write broken claude");
    fs::write(paths.codex_live_config_path(), broken_codex).expect("write broken codex");

    // Seed an existing Claude Provider with a fixed ID.
    let existing_payload = json!({
        "schema_version": 1,
        "providers": [
            {
                "id": "shared-id",
                "name": "已有 Claude",
                "spec": {
                    "target_agent": "claude_code",
                    "settings": {
                        "mode": "official_api_key",
                        "api_key": "sk-existing-claude",
                        "models": {}
                    }
                }
            }
        ]
    });

    let service = SwitchService::new(paths.clone());
    service
        .import_providers_json(&existing_payload.to_string())
        .expect("seed existing provider");

    // Import payload with UTF-8 BOM, cross-agent ID collision, intra-batch ID/name collision,
    // blank ID, and whitespace fields requiring normalization.
    let batch_payload = json!({
        "schema_version": 1,
        "providers": [
            {
                "id": "shared-id",
                "name": "  跨代理冲突 Codex  ",
                "spec": {
                    "target_agent": "codex",
                    "settings": {
                        "mode": "third_party_relay",
                        "base_url": "  https://codex.example.com/v1  ",
                        "api_key": "  sk-codex-1  ",
                        "wire_api": "   ",
                        "model": "  gpt-5.4  ",
                        "model_reasoning_effort": "   "
                    }
                }
            },
            {
                "id": "batch-dup",
                "name": "批次中转",
                "spec": {
                    "target_agent": "claude_code",
                    "settings": {
                        "mode": "third_party_relay",
                        "base_url": "https://batch-1.example.com",
                        "api_key": "sk-batch-1",
                        "auth_field": "anthropic_api_key",
                        "models": {
                            "model": "  claude-sonnet-4-5  ",
                            "haiku_model": "   "
                        }
                    }
                }
            },
            {
                "id": "batch-dup",
                "name": "批次中转",
                "spec": {
                    "target_agent": "claude_code",
                    "settings": {
                        "mode": "official_api_key",
                        "api_key": "sk-batch-2",
                        "models": {}
                    }
                }
            },
            {
                "id": "   ",
                "name": "空标识条目",
                "spec": {
                    "target_agent": "codex",
                    "settings": {
                        "mode": "official_api_key",
                        "api_key": "sk-openai-blank-id"
                    }
                }
            }
        ]
    });

    let bom_file = tmp.path().join("bom-import.json");
    let mut bom_bytes = "\u{feff}".as_bytes().to_vec();
    bom_bytes.extend_from_slice(batch_payload.to_string().as_bytes());
    fs::write(&bom_file, bom_bytes).expect("write bom file");

    let result = service
        .import_providers_from_path(&bom_file)
        .expect("import batch with collisions");

    assert_eq!(result.imported_count, 4);
    assert_eq!(result.claude_code_count, 2);
    assert_eq!(result.codex_count, 2);
    // Cross-agent "shared-id", 2nd "batch-dup", and blank ID all received fresh UUIDs.
    assert_eq!(result.renamed_id_count, 3);

    let claude_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude snap");
    assert_eq!(claude_snap.providers.len(), 3);
    assert_eq!(claude_snap.providers[0].id, "shared-id");
    assert_eq!(claude_snap.providers[1].id, "batch-dup");
    assert_eq!(claude_snap.providers[1].name, "批次中转");
    assert_ne!(claude_snap.providers[2].id, "batch-dup");
    assert_eq!(claude_snap.providers[2].name, "批次中转 (导入)");

    if let ProviderSpec::ClaudeCode(ClaudeProviderSettings::ThirdPartyRelay { models, .. }) =
        &claude_snap.providers[1].spec
    {
        assert_eq!(models.model.as_deref(), Some("claude-sonnet-4-5"));
        assert!(models.haiku_model.is_none());
    } else {
        panic!("expected claude third-party relay spec");
    }

    let codex_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("read codex snapshot");
    assert_eq!(codex_snap.providers.len(), 2);
    assert_ne!(codex_snap.providers[0].id, "shared-id");
    assert_eq!(codex_snap.providers[0].name, "跨代理冲突 Codex");
    assert!(!codex_snap.providers[1].id.trim().is_empty());

    if let ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
        base_url,
        api_key,
        wire_api,
        model,
        model_reasoning_effort,
    }) = &codex_snap.providers[0].spec
    {
        assert_eq!(base_url, "https://codex.example.com/v1");
        assert_eq!(api_key, "sk-codex-1");
        assert_eq!(wire_api, "responses");
        assert_eq!(model.as_deref(), Some("gpt-5.4"));
        assert!(model_reasoning_effort.is_none());
    } else {
        panic!("expected codex third-party relay spec");
    }

    let unique_ids: HashSet<&str> = claude_snap
        .providers
        .iter()
        .chain(codex_snap.providers.iter())
        .map(|p| p.id.as_str())
        .collect();
    assert_eq!(unique_ids.len(), 5);

    // Corrupted Live Configs were never read or modified.
    assert_eq!(
        fs::read(paths.claude_live_config_path()).expect("read broken claude"),
        broken_claude
    );
    assert_eq!(
        fs::read(paths.codex_live_config_path()).expect("read broken codex"),
        broken_codex
    );
}

#[test]
fn import_rejects_malformed_unsupported_or_invalid_payloads_without_mutating_store() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let (active_claude_id, active_codex_id) = populate_both_agents(&service);
    let store_bytes_before = fs::read(paths.store_file()).expect("read initial store bytes");

    let invalid_payloads = [
        ("", "空内容"),
        ("   \n\t ", "纯空白"),
        ("{not-json", "JSON 语法错误"),
        ("[]", "非对象根节点"),
        (r#"{"version": 1, "providers": []}"#, "缺少 schema_version"),
        (r#"{"schema_version": "1", "providers": []}"#, "版本非整数"),
        (r#"{"schema_version": 0, "providers": []}"#, "不支持版本 0"),
        (r#"{"schema_version": 2, "providers": []}"#, "不支持版本 2"),
        (
            r#"{"schema_version": 1, "exported_at": 123, "providers": []}"#,
            "时间类型错误",
        ),
        (r#"{"schema_version": 1}"#, "缺少 providers 列表"),
        (
            r#"{"schema_version": 1, "providers": {}}"#,
            "providers 非数组",
        ),
        (
            r#"{
                "schema_version": 1,
                "providers": [{
                    "id": "bad-agent",
                    "name": "未知代理",
                    "spec": {
                        "target_agent": "gemini_cli",
                        "settings": {"mode": "official_api_key", "api_key": "sk-1"}
                    }
                }]
            }"#,
            "不支持的 target_agent",
        ),
        (
            r#"{
                "schema_version": 1,
                "providers": [{
                    "id": "bad-name",
                    "name": "   ",
                    "spec": {
                        "target_agent": "claude_code",
                        "settings": {"mode": "official_api_key", "api_key": "sk-1"}
                    }
                }]
            }"#,
            "空名称",
        ),
        (
            r#"{
                "schema_version": 1,
                "providers": [{
                    "id": "bad-url",
                    "name": "无效地址",
                    "spec": {
                        "target_agent": "claude_code",
                        "settings": {
                            "mode": "third_party_relay",
                            "base_url": "ftp://bad.example.com",
                            "api_key": "sk-1",
                            "auth_field": "anthropic_auth_token"
                        }
                    }
                }]
            }"#,
            "非法 base_url",
        ),
        (
            r#"{
                "schema_version": 1,
                "providers": [{
                    "id": "bad-key",
                    "name": "空密钥",
                    "spec": {
                        "target_agent": "codex",
                        "settings": {"mode": "official_api_key", "api_key": "   "}
                    }
                }]
            }"#,
            "空 API Key",
        ),
        (
            r#"{
                "schema_version": 1,
                "providers": [{
                    "id": "bad-wire",
                    "name": "非法协议",
                    "spec": {
                        "target_agent": "codex",
                        "settings": {
                            "mode": "third_party_relay",
                            "base_url": "https://codex.example.com/v1",
                            "api_key": "sk-1",
                            "wire_api": "responses v2"
                        }
                    }
                }]
            }"#,
            "wire_api 包含空白",
        ),
        // Atomic all-or-nothing: first entry valid, second entry invalid -> reject entire batch.
        (
            r#"{
                "schema_version": 1,
                "providers": [
                    {
                        "id": "valid-first",
                        "name": "合法条目",
                        "spec": {
                            "target_agent": "claude_code",
                            "settings": {"mode": "official_api_key", "api_key": "sk-valid"}
                        }
                    },
                    {
                        "id": "invalid-second",
                        "name": "非法条目",
                        "spec": {
                            "target_agent": "codex",
                            "settings": {
                                "mode": "third_party_relay",
                                "base_url": "not-a-url",
                                "api_key": "sk-bad",
                                "wire_api": "responses"
                            }
                        }
                    }
                ]
            }"#,
            "部分有效部分无效的原子拒绝",
        ),
    ];

    for (payload, case_label) in invalid_payloads {
        let err = match service.import_providers_json(payload) {
            Err(err) => err,
            Ok(res) => panic!("expected validation error for {case_label}: {res:?}"),
        };
        assert!(
            matches!(err, CoreError::Validation(_)),
            "expected CoreError::Validation for {case_label}, got {err:?}"
        );
        assert!(
            !err.to_string().trim().is_empty(),
            "error message should be non-empty for {case_label}"
        );
    }

    // Non-UTF-8 file must fail with Validation error.
    let bad_utf8_path = tmp.path().join("bad-utf8.json");
    fs::write(&bad_utf8_path, [0xff, 0xfe, 0x00, 0x01]).expect("write invalid utf8");
    assert!(matches!(
        service.import_providers_from_path(&bad_utf8_path),
        Err(CoreError::Validation(_))
    ));

    // Empty path and missing file fail cleanly.
    assert!(matches!(
        service.import_providers_from_path(Path::new("")),
        Err(CoreError::Validation(_))
    ));
    assert!(matches!(
        service.import_providers_from_path(&tmp.path().join("does-not-exist.json")),
        Err(CoreError::Io(_))
    ));

    // Store bytes and Active Providers remain completely untouched after every failure.
    assert_eq!(
        fs::read(paths.store_file()).expect("read store bytes after failures"),
        store_bytes_before
    );
    let claude_snap = service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("claude snap");
    assert_eq!(claude_snap.providers.len(), 2);
    assert_eq!(
        claude_snap.active_provider_id.as_deref(),
        Some(active_claude_id.as_str())
    );
    let codex_snap = service
        .get_snapshot(TargetAgent::Codex)
        .expect("read codex snapshot");
    assert_eq!(codex_snap.providers.len(), 2);
    assert_eq!(
        codex_snap.active_provider_id.as_deref(),
        Some(active_codex_id.as_str())
    );
}

#[test]
fn import_empty_providers_list_is_safe_noop_preserving_store() {
    let tmp = TempDir::new().expect("tempdir");
    let paths = test_paths(&tmp);
    let service = SwitchService::new(paths.clone());

    let empty_payload = r#"{"schema_version": 1, "providers": []}"#;
    let noop = service
        .import_providers_json(empty_payload)
        .expect("empty import should succeed");
    assert_eq!(noop.imported_count, 0);
    assert_eq!(noop.claude_code_count, 0);
    assert_eq!(noop.codex_count, 0);
    assert_eq!(noop.renamed_id_count, 0);
    assert!(!paths.store_file().exists());

    let (active_claude_id, _) = populate_both_agents(&service);
    let before = fs::read(paths.store_file()).expect("read store before noop");
    let noop_existing = service
        .import_providers_json(empty_payload)
        .expect("empty import on existing store");
    assert_eq!(noop_existing.imported_count, 0);
    assert_eq!(
        fs::read(paths.store_file()).expect("read store after noop"),
        before
    );
    assert_eq!(
        service
            .get_snapshot(TargetAgent::ClaudeCode)
            .expect("snap")
            .active_provider_id
            .as_deref(),
        Some(active_claude_id.as_str())
    );
}
