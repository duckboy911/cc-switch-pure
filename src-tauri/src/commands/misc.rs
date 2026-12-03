use crate::app_config::AppType;
use crate::error::AppError;
use crate::init_status::InitErrorPayload;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// 打开外部链接
/// 外部链接白名单：只允许 `http:` / `https:` / `mailto:`。
/// 不带协议的裸域名（如 `example.com/docs`）按旧行为补 `https://`；
/// `javascript:`、`file:`、`data:` 及其他自定义协议一律拒绝（前端已过滤，这里是第二道）。
fn validate_external_url(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    let parsed = match url::Url::parse(raw) {
        Ok(parsed) => parsed,
        Err(url::ParseError::RelativeUrlWithoutBase) => {
            url::Url::parse(&format!("https://{raw}")).map_err(|_| "链接格式无效".to_string())?
        }
        Err(_) => return Err("链接格式无效".to_string()),
    };
    match parsed.scheme() {
        "http" | "https" if parsed.host_str().is_some_and(|h| !h.is_empty()) => Ok(parsed.into()),
        "mailto" => Ok(parsed.into()),
        "http" | "https" => Err("链接格式无效".to_string()),
        _ => Err("只能打开 http、https 或 mailto 链接".to_string()),
    }
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Result<bool, String> {
    let url = validate_external_url(&url)?;

    crate::host_open::open_url(&app, &url).map_err(|e| format!("打开链接失败: {e}"))?;

    Ok(true)
}

#[tauri::command]
pub async fn copy_text_to_clipboard(text: String) -> Result<bool, String> {
    // Use spawn_blocking to avoid blocking the async runtime
    // Clipboard access can block on some platforms and may have thread/loop constraints
    tokio::task::spawn_blocking(move || {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| format!("访问系统剪贴板失败: {e}"))?;
        clipboard
            .set_text(text)
            .map_err(|e| format!("写入系统剪贴板失败: {e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("剪贴板任务执行失败: {e}"))?
}

/// 判断是否为便携版（绿色版）运行：可执行文件旁边有 `portable.ini`。
#[tauri::command]
pub async fn is_portable_mode() -> Result<bool, String> {
    Ok(std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("portable.ini").is_file()))
        .unwrap_or(false))
}

/// 获取应用启动阶段的初始化错误（若有）。
/// 用于前端在早期主动拉取，避免事件订阅竞态导致的提示缺失。
#[tauri::command]
pub async fn get_init_error() -> Result<Option<InitErrorPayload>, String> {
    Ok(crate::init_status::get_init_error())
}

/// 获取 JSON→SQLite 迁移结果（若有）。
/// 只返回一次 true，之后返回 false，用于前端显示一次性 Toast 通知。
#[tauri::command]
pub async fn get_migration_result() -> Result<bool, String> {
    Ok(crate::init_status::take_migration_success())
}

/// 设置窗口主题（Windows/macOS 标题栏颜色）
/// theme: "dark" | "light" | "system"
#[tauri::command]
pub async fn set_window_theme(window: tauri::Window, theme: String) -> Result<(), String> {
    use tauri::Theme;

    let tauri_theme = match theme.as_str() {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None, // system default
    };

    window.set_theme(tauri_theme).map_err(|e| e.to_string())
}

fn claude_user_config_path() -> PathBuf {
    let default_dir = crate::config::get_home_dir().join(".claude");
    if let Some(custom_dir) = crate::settings::get_override_dir(&AppType::Claude) {
        if custom_dir == default_dir {
            return crate::config::get_home_dir().join(".claude.json");
        }
        #[cfg(windows)]
        if let Some(wsl_home) = crate::config::derive_wsl_home_dir(&custom_dir) {
            if custom_dir == wsl_home.join(".claude") {
                return wsl_home.join(".claude.json");
            }
        }
        return custom_dir.join(".claude.json");
    }
    crate::config::get_home_dir().join(".claude.json")
}

fn read_json_object(path: &Path) -> Result<Value, AppError> {
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let content = fs::read_to_string(path).map_err(|e| AppError::io(path, e))?;
    serde_json::from_str(&content).map_err(|e| AppError::json(path, e))
}

/// Claude Code：跳过初次安装确认（写入 `~/.claude.json` 的 `hasCompletedOnboarding = true`）
#[tauri::command]
pub async fn apply_claude_onboarding_skip() -> Result<bool, AppError> {
    let path = claude_user_config_path();
    let mut root = read_json_object(&path)?;
    let obj = root
        .as_object_mut()
        .ok_or_else(|| AppError::Config("~/.claude.json 根必须是对象".into()))?;

    let already = obj
        .get("hasCompletedOnboarding")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if already {
        return Ok(false);
    }

    obj.insert("hasCompletedOnboarding".into(), Value::Bool(true));
    crate::config::write_json_file(&path, &root)?;
    Ok(true)
}

/// Claude Code：恢复初次安装确认（删除 `~/.claude.json` 的 `hasCompletedOnboarding` 字段）
#[tauri::command]
pub async fn clear_claude_onboarding_skip() -> Result<bool, AppError> {
    let path = claude_user_config_path();
    if !path.exists() {
        return Ok(false);
    }

    let mut root = read_json_object(&path)?;
    let obj = root
        .as_object_mut()
        .ok_or_else(|| AppError::Config("~/.claude.json 根必须是对象".into()))?;

    if obj.remove("hasCompletedOnboarding").is_none() {
        return Ok(false);
    }

    crate::config::write_json_file(&path, &root)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_url_whitelist() {
        assert_eq!(
            validate_external_url("https://example.com/a").unwrap(),
            "https://example.com/a"
        );
        assert!(validate_external_url("http://localhost:3000").is_ok());
        assert!(validate_external_url("mailto:a@example.com").is_ok());
        assert_eq!(
            validate_external_url("example.com/docs").unwrap(),
            "https://example.com/docs"
        );
        for bad in [
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            " javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "vscode://open",
            "https://",
            "",
        ] {
            assert!(validate_external_url(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    #[serial_test::serial]
    async fn claude_onboarding_skip_roundtrip_preserves_other_fields() {
        let _home = crate::test_support::TestHome::new();
        let path = claude_user_config_path();
        crate::config::write_json_file(&path, &serde_json::json!({ "theme": "dark" }))
            .expect("seed claude.json");

        assert!(apply_claude_onboarding_skip().await.unwrap());
        assert!(!apply_claude_onboarding_skip().await.unwrap());

        let written = read_json_object(&path).unwrap();
        assert_eq!(written["theme"], "dark");
        assert_eq!(written["hasCompletedOnboarding"], true);

        assert!(clear_claude_onboarding_skip().await.unwrap());
        assert!(!clear_claude_onboarding_skip().await.unwrap());

        let cleared = read_json_object(&path).unwrap();
        assert_eq!(cleared["theme"], "dark");
        assert!(cleared.get("hasCompletedOnboarding").is_none());
    }
}
