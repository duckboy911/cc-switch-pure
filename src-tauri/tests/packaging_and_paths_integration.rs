use std::fs;
use std::path::{Path, PathBuf};

use cc_switch_pure_lib::core::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CreateProviderInput,
    EnvironmentPaths, ProviderSpec, SwitchService, TargetAgent,
};
use serde_json::Value;
use tempfile::TempDir;
use toml_edit::DocumentMut;
use uuid::Uuid;

struct CurrentDirGuard {
    original: PathBuf,
}

impl CurrentDirGuard {
    fn enter(target: &Path) -> Self {
        let original = std::env::current_dir().expect("read current dir");
        std::env::set_current_dir(target).expect("set current dir");
        Self { original }
    }
}

impl Drop for CurrentDirGuard {
    fn drop(&mut self) {
        let _ = std::env::set_current_dir(&self.original);
    }
}

fn read_u32_le(bytes: &[u8], offset: usize) -> u32 {
    let slice = &bytes[offset..offset + 4];
    u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]])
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

fn claude_official_input(name: &str, api_key: &str) -> CreateProviderInput {
    CreateProviderInput {
        name: name.to_string(),
        spec: ProviderSpec::ClaudeCode(ClaudeProviderSettings::OfficialApiKey {
            api_key: api_key.to_string(),
            models: ClaudeModelConfig::default(),
        }),
    }
}

#[test]
fn resolve_from_env_always_uses_standard_home_app_data_dir() {
    let tmp = TempDir::new().expect("tempdir");
    let home_dir = tmp.path().join("home-user");
    let custom_claude = tmp.path().join("custom-claude");
    let custom_codex = tmp.path().join("custom-codex");
    let portable_dir = tmp.path().join("portable-bin");

    let custom_claude_str = format!("  {}  ", custom_claude.display());
    let custom_codex_str = format!("  {}  ", custom_codex.display());
    let portable_dir_str = portable_dir.to_string_lossy().into_owned();

    let paths = EnvironmentPaths::resolve_from_env(home_dir.clone(), |key| match key {
        "CLAUDE_CONFIG_DIR" => Some(custom_claude_str.clone()),
        "CODEX_HOME" => Some(custom_codex_str.clone()),
        "PORTABLE" => Some("1".to_string()),
        "CC_SWITCH_PORTABLE" => Some("true".to_string()),
        "HOME" | "APPDATA" | "LOCALAPPDATA" | "XDG_CONFIG_HOME" | "XDG_DATA_HOME" => {
            Some(portable_dir_str.clone())
        }
        _ => None,
    });

    let expected_app_data = home_dir.join(".cc-switch-pure");
    let expected_backups = expected_app_data.join("backups").join("first-write");
    assert_eq!(paths.app_data_dir, expected_app_data);
    assert_eq!(paths.store_file(), expected_app_data.join("providers.json"));
    assert_eq!(paths.first_write_backup_dir(), expected_backups);
    assert_eq!(paths.claude_config_dir, custom_claude);
    assert_eq!(paths.codex_config_dir, custom_codex);

    let fallback = EnvironmentPaths::resolve_from_env(home_dir.clone(), |key| match key {
        "CLAUDE_CONFIG_DIR" => Some("   ".to_string()),
        "CODEX_HOME" => Some(String::new()),
        _ => None,
    });
    assert_eq!(fallback.app_data_dir, expected_app_data);
    assert_eq!(fallback.claude_config_dir, home_dir.join(".claude"));
    assert_eq!(fallback.codex_config_dir, home_dir.join(".codex"));
}

#[test]
fn from_system_resolves_home_data_dir_independent_of_cwd_and_exe_location() {
    let expected_home = dirs::home_dir().expect("resolve system home dir");
    let expected_app_data = expected_home.join(".cc-switch-pure");
    let expected_store = expected_app_data.join("providers.json");
    let expected_backups = expected_app_data.join("backups").join("first-write");

    let initial = EnvironmentPaths::from_system().expect("resolve system paths");
    assert_eq!(initial.app_data_dir, expected_app_data);
    assert_eq!(initial.store_file(), expected_store);
    assert_eq!(initial.first_write_backup_dir(), expected_backups);

    let exe_path = std::env::current_exe().expect("resolve current exe");
    let exe_dir = exe_path.parent().expect("exe parent dir");
    assert!(!initial.app_data_dir.starts_with(exe_dir));

    let other_cwd = TempDir::new().expect("tempdir for cwd");
    {
        let _guard = CurrentDirGuard::enter(other_cwd.path());
        let resolved = EnvironmentPaths::from_system().expect("from_system in other cwd");
        assert_eq!(resolved.app_data_dir, expected_app_data);
        assert!(!resolved.app_data_dir.starts_with(other_cwd.path()));
    }

    let mut entries = fs::read_dir(other_cwd.path()).expect("read other cwd");
    assert!(entries.next().is_none());
}

#[test]
fn installed_and_portable_launches_share_user_data_dir_without_writing_exe_folder() {
    let tmp = TempDir::new().expect("tempdir");
    let simulated_home = tmp.path().join("user-home");
    let portable_exe_dir = tmp.path().join("portable-exe-dir");
    fs::create_dir_all(&portable_exe_dir).expect("create portable exe dir");

    // Even if a user drops a portable.ini next to the executable, CC Switch Pure still
    // stores providers and backups in the shared standard user data directory.
    let marker_path = portable_exe_dir.join("portable.ini");
    fs::write(marker_path, b"portable=true\n").expect("write marker file");

    let installed_paths = EnvironmentPaths::resolve_from_env(simulated_home.clone(), |_| None);
    let claude_live_path = installed_paths.claude_live_config_path();
    let claude_dir = claude_live_path.parent().expect("claude parent");
    fs::create_dir_all(claude_dir).expect("create claude dir");
    let live_seed = b"{\n  \"hooks\": {\"keep\": true}\n}\n";
    fs::write(claude_live_path, live_seed).expect("seed claude live config");

    let installed_service = SwitchService::new(installed_paths.clone());
    let relay = claude_relay_input("Relay A", "https://relay.example.com", "sk-ant-relay-0001");
    let added = installed_service.add_provider(relay).expect("add relay");
    let relay_id = added.providers[0].id.clone();
    installed_service
        .switch_provider(TargetAgent::ClaudeCode, &relay_id)
        .expect("switch relay");

    assert!(installed_paths.store_file().exists());
    assert!(installed_paths.first_write_backup_dir().exists());

    // Simulate launching the standalone portable executable from a separate folder.
    let portable_paths = EnvironmentPaths::resolve_from_env(simulated_home, |_| None);
    assert_eq!(portable_paths.app_data_dir, installed_paths.app_data_dir);

    let portable_service = SwitchService::new(portable_paths);
    let loaded = portable_service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("load shared store");
    assert_eq!(loaded.providers.len(), 1);
    assert_eq!(
        loaded.active_provider_id.as_deref(),
        Some(relay_id.as_str())
    );

    let official = claude_official_input("Official", "sk-ant-official-0002");
    let updated = portable_service
        .add_provider(official)
        .expect("add official from portable launch");
    let official_provider = updated
        .providers
        .iter()
        .find(|p| p.name == "Official")
        .expect("find official provider");
    let official_id = official_provider.id.clone();
    portable_service
        .switch_provider(TargetAgent::ClaudeCode, &official_id)
        .expect("switch official");

    // Reloading from the installed build sees the portable build's updates immediately.
    let reloaded_service = SwitchService::new(installed_paths);
    let reloaded = reloaded_service
        .get_snapshot(TargetAgent::ClaudeCode)
        .expect("reload snapshot");
    assert_eq!(reloaded.providers.len(), 2);
    let active_id = reloaded.active_provider_id.as_deref();
    assert_eq!(active_id, Some(official_id.as_str()));

    // Confirm nothing was written to the portable executable directory.
    let mut exe_entries = Vec::new();
    for entry in fs::read_dir(portable_exe_dir).expect("read portable exe dir") {
        let name = entry.expect("dir entry").file_name();
        exe_entries.push(name.to_string_lossy().into_owned());
    }
    assert_eq!(exe_entries, ["portable.ini"]);
}

#[test]
fn tauri_bundle_metadata_versions_and_offline_contract_are_valid() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir.parent().expect("repo root");

    let tauri_path = manifest_dir.join("tauri.conf.json");
    let tauri_raw = fs::read_to_string(tauri_path).expect("read tauri.conf.json");
    let tauri_conf: Value = serde_json::from_str(&tauri_raw).expect("parse tauri.conf.json");

    let pkg_path = repo_root.join("package.json");
    let pkg_raw = fs::read_to_string(pkg_path).expect("read package.json");
    let pkg_json: Value = serde_json::from_str(&pkg_raw).expect("parse package.json");

    let cargo_path = manifest_dir.join("Cargo.toml");
    let cargo_raw = fs::read_to_string(cargo_path).expect("read Cargo.toml");
    let cargo_doc: DocumentMut = cargo_raw.parse().expect("parse Cargo.toml");

    let license_raw = fs::read_to_string(repo_root.join("LICENSE")).expect("read LICENSE");
    assert!(license_raw.contains("MIT License"));

    assert_eq!(tauri_conf["productName"].as_str(), Some("CC Switch Pure"));
    let identifier = tauri_conf["identifier"].as_str();
    assert_eq!(identifier, Some("com.ccswitchpure.desktop"));

    let tauri_version = tauri_conf["version"].as_str().expect("tauri version");
    let pkg_version = pkg_json["version"].as_str().expect("package.json version");
    let cargo_pkg = &cargo_doc["package"];
    let cargo_version = cargo_pkg["version"].as_str().expect("Cargo.toml version");
    assert!(!tauri_version.is_empty());
    assert_eq!(tauri_version, pkg_version);
    assert_eq!(tauri_version, cargo_version);

    assert_eq!(pkg_json["license"].as_str(), Some("MIT"));
    assert_eq!(cargo_pkg["license"].as_str(), Some("MIT"));

    let bundle = &tauri_conf["bundle"];
    assert_eq!(bundle["active"].as_bool(), Some(true));
    assert_eq!(bundle["createUpdaterArtifacts"].as_bool(), Some(false));
    assert_eq!(bundle["category"].as_str(), Some("DeveloperTool"));
    assert_eq!(bundle["license"].as_str(), Some("MIT"));

    for key in [
        "publisher",
        "homepage",
        "copyright",
        "shortDescription",
        "longDescription",
    ] {
        let value = bundle[key].as_str().expect("metadata string");
        assert!(!value.trim().is_empty(), "bundle.{key} must not be empty");
    }

    let target_values = bundle["targets"].as_array().expect("targets array");
    let mut targets = Vec::with_capacity(target_values.len());
    for value in target_values {
        targets.push(value.as_str().expect("target string"));
    }
    assert_eq!(targets, ["deb", "appimage", "msi"]);

    let deb = &bundle["linux"]["deb"];
    assert_eq!(deb["section"].as_str(), Some("devel"));
    assert_eq!(deb["priority"].as_str(), Some("optional"));

    let appimage = &bundle["linux"]["appimage"];
    assert_eq!(appimage["bundleMediaFramework"].as_bool(), Some(false));

    let wix = &bundle["windows"]["wix"];
    assert_eq!(wix["language"].as_str(), Some("en-US"));
    let upgrade_code = wix["upgradeCode"].as_str().expect("wix upgradeCode");
    assert!(Uuid::parse_str(upgrade_code).is_ok());

    let security = &tauri_conf["app"]["security"];
    let csp = security["csp"].as_str().expect("app.security.csp");
    assert!(csp.contains("ipc:"));
    assert!(csp.contains("http://ipc.localhost"));
    assert!(!csp.contains("https:"));
    assert!(!csp.contains('*'));

    let deps = cargo_doc["dependencies"].as_table().expect("dependencies");
    for forbidden in [
        "reqwest",
        "hyper",
        "axum",
        "ureq",
        "surf",
        "isahc",
        "awc",
        "tokio-tungstenite",
    ] {
        assert!(!deps.contains_key(forbidden), "forbidden crate {forbidden}");
    }
}

#[test]
fn tauri_bundle_icons_are_valid_rgba_pngs_and_multi_size_ico() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let tauri_path = manifest_dir.join("tauri.conf.json");
    let tauri_raw = fs::read_to_string(tauri_path).expect("read tauri.conf.json");
    let tauri_conf: Value = serde_json::from_str(&tauri_raw).expect("parse tauri.conf.json");

    let bundle = &tauri_conf["bundle"];
    let icons = bundle["icon"].as_array().expect("bundle.icon array");
    assert!(!icons.is_empty());

    let mut has_square_appimage_png = false;
    let mut has_valid_ico = false;

    for icon in icons {
        let rel = icon.as_str().expect("icon path");
        let full_path = manifest_dir.join(rel);
        let bytes = fs::read(full_path).expect("read icon file");

        if rel.ends_with(".png") {
            assert!(bytes.len() >= 29, "PNG too small: {rel}");
            assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n", "invalid PNG sig: {rel}");
            assert_eq!(&bytes[12..16], b"IHDR", "missing PNG IHDR: {rel}");

            let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
            let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
            let bit_depth = bytes[24];
            let color_type = bytes[25];

            assert!(width > 0 && height > 0, "empty PNG dimensions: {rel}");
            assert_eq!(bit_depth, 8, "PNG must be 8-bit: {rel}");
            assert_eq!(color_type, 6, "PNG must be RGBA (color type 6): {rel}");

            if width == height && width >= 128 {
                has_square_appimage_png = true;
            }
        } else if rel.ends_with(".ico") {
            assert!(bytes.len() >= 6, "ICO too small: {rel}");
            let reserved = u16::from_le_bytes([bytes[0], bytes[1]]);
            let ico_type = u16::from_le_bytes([bytes[2], bytes[3]]);
            let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;

            assert_eq!(reserved, 0, "invalid ICO reserved header: {rel}");
            assert_eq!(ico_type, 1, "invalid ICO type header: {rel}");
            assert!(count >= 4, "ICO should contain multiple icon sizes: {rel}");
            assert!(bytes.len() >= 6 + count * 16, "truncated ICO directory");

            let mut sizes = Vec::with_capacity(count);
            for idx in 0..count {
                let off = 6 + idx * 16;
                let w = if bytes[off] == 0 {
                    256_u32
                } else {
                    u32::from(bytes[off])
                };
                let h = if bytes[off + 1] == 0 {
                    256_u32
                } else {
                    u32::from(bytes[off + 1])
                };
                let img_size = read_u32_le(&bytes, off + 8) as usize;
                let img_offset = read_u32_le(&bytes, off + 12) as usize;

                assert!(img_size > 0, "empty ICO image entry {idx}");
                let end = img_offset.checked_add(img_size).expect("ICO bounds");
                assert!(end <= bytes.len(), "ICO image entry {idx} out of bounds");
                sizes.push((w, h));
            }

            for expected in [(16, 16), (32, 32), (48, 48), (256, 256)] {
                assert!(sizes.contains(&expected), "ICO missing size {expected:?}");
            }
            has_valid_ico = true;
        }
    }

    assert!(has_square_appimage_png);
    assert!(has_valid_ico);
}

#[test]
fn windows_msi_never_downloads_webview2_during_install() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let tauri_path = manifest_dir.join("tauri.conf.json");
    let tauri_raw = fs::read_to_string(tauri_path).expect("read tauri.conf.json");
    let tauri_conf: Value = serde_json::from_str(&tauri_raw).expect("parse tauri.conf.json");

    // The default `downloadBootstrapper` mode runs a PowerShell download from go.microsoft.com
    // inside the MSI; when that server is unreachable the whole install rolls back (Error 1722).
    assert_eq!(
        tauri_conf["bundle"]["windows"]["webviewInstallMode"]["type"],
        "skip",
        "MSI must not download WebView2 during install"
    );
}
