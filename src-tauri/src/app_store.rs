use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};
use tauri::Manager;

use crate::error::AppError;

/// 本地路径配置文件名（保存在 Tauri app_config_dir 下）
const OVERRIDE_FILE_NAME: &str = "app_paths.json";

/// JSON 键名
const STORE_KEY_APP_CONFIG_DIR: &str = "app_config_dir_override";

/// 缓存当前的 app_config_dir 覆盖路径，避免存储 AppHandle
static APP_CONFIG_DIR_OVERRIDE: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();

fn override_cache() -> &'static RwLock<Option<PathBuf>> {
    APP_CONFIG_DIR_OVERRIDE.get_or_init(|| RwLock::new(None))
}

fn update_cached_override(value: Option<PathBuf>) {
    if let Ok(mut guard) = override_cache().write() {
        *guard = value;
    }
}

fn override_file_path(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| crate::config::get_home_dir().join(".cc-switch-pure"))
        .join(OVERRIDE_FILE_NAME)
}

fn read_override_map(path: &PathBuf) -> Map<String, Value> {
    let Ok(content) = std::fs::read_to_string(path) else {
        return Map::new();
    };
    match serde_json::from_str::<Value>(&content) {
        Ok(Value::Object(map)) => map,
        Ok(_) => {
            log::warn!("{} 内容不是 JSON 对象，已忽略", path.display());
            Map::new()
        }
        Err(e) => {
            log::warn!("解析 {} 失败: {e}", path.display());
            Map::new()
        }
    }
}

/// 获取缓存中的 app_config_dir 覆盖路径
pub fn get_app_config_dir_override() -> Option<PathBuf> {
    override_cache().read().ok()?.clone()
}

fn read_override_from_store(app: &tauri::AppHandle) -> Option<PathBuf> {
    let file_path = override_file_path(app);
    let map = read_override_map(&file_path);

    match map.get(STORE_KEY_APP_CONFIG_DIR) {
        Some(Value::String(path_str)) => {
            let path_str = path_str.trim();
            if path_str.is_empty() {
                return None;
            }

            let path = resolve_path(path_str);

            if !path.exists() {
                log::warn!(
                    "配置的 app_config_dir 不存在: {path:?}\n\
                     将使用默认路径。"
                );
                return None;
            }

            log::info!("使用自定义 app_config_dir: {path:?}");
            Some(path)
        }
        Some(_) => {
            log::warn!("配置中的 {STORE_KEY_APP_CONFIG_DIR} 类型不正确，应为字符串");
            None
        }
        None => None,
    }
}

/// 从本地路径配置刷新 app_config_dir 覆盖值并更新缓存
pub fn refresh_app_config_dir_override(app: &tauri::AppHandle) -> Option<PathBuf> {
    let value = read_override_from_store(app);
    update_cached_override(value.clone());
    value
}

/// 写入 app_config_dir 覆盖路径到本地 JSON 文件
pub fn set_app_config_dir_to_store(
    app: &tauri::AppHandle,
    path: Option<&str>,
) -> Result<(), AppError> {
    let file_path = override_file_path(app);
    let mut map = read_override_map(&file_path);

    match path {
        Some(p) => {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                map.insert(
                    STORE_KEY_APP_CONFIG_DIR.to_string(),
                    Value::String(trimmed.to_string()),
                );
                log::info!("已写入自定义 app_config_dir: {trimmed}");
            } else {
                map.remove(STORE_KEY_APP_CONFIG_DIR);
                log::info!("已清除自定义 app_config_dir 配置");
            }
        }
        None => {
            map.remove(STORE_KEY_APP_CONFIG_DIR);
            log::info!("已清除自定义 app_config_dir 配置");
        }
    }

    crate::config::write_json_file(&file_path, &Value::Object(map))?;

    refresh_app_config_dir_override(app);
    Ok(())
}

/// 解析路径，支持 ~ 开头的相对路径
fn resolve_path(raw: &str) -> PathBuf {
    if raw == "~" {
        return crate::config::get_home_dir();
    }
    if let Some(stripped) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        return crate::config::get_home_dir().join(stripped);
    }

    PathBuf::from(raw)
}

/// 从旧的 settings.json 迁移 app_config_dir（保留空实现以兼容启动流程）
pub fn migrate_app_config_dir_from_settings(app: &tauri::AppHandle) -> Result<(), AppError> {
    let _ = refresh_app_config_dir_override(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::resolve_path;
    use crate::test_support::EnvVars;

    #[test]
    #[serial_test::serial]
    fn resolve_path_honors_test_home_override() {
        let temp = tempfile::tempdir().expect("tempdir");
        let _guard = EnvVars::new().set("CC_SWITCH_TEST_HOME", temp.path());

        assert_eq!(resolve_path("~"), temp.path());
        assert_eq!(resolve_path("~/custom/dir"), temp.path().join("custom/dir"));
        assert_eq!(
            resolve_path(r"~\custom\dir"),
            temp.path().join(r"custom\dir")
        );
    }
}
