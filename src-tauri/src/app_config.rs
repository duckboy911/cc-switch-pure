use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;

use crate::config::{copy_file, get_app_config_dir, get_app_config_path, write_json_file};
use crate::error::AppError;
use crate::provider::ProviderManager;

/// 应用类型。不走 serde：输出用 [`AppType::as_str`]，解析只走 [`FromStr`]。
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum AppType {
    Claude,
    Codex,
    Pi,
    Dsh,
    ZCode,
}

/// 一个应用支持哪些功能。每个应用都在 [`AppType::spec`] 里写全每一项，新增应用时漏写
/// 就编译不过。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSpec {
    /// 序列化、命令参数和前端用的应用 ID
    pub id: &'static str,
    /// 累加式：供应商并存在一个 live 文件里，可以各自启用。
    pub additive: bool,
    /// 有完整的本地路由和故障转移（`proxy_config` 行）
    pub local_proxy: bool,
    /// 有设备级的直连 / 路由模式（`live-state.json`，`mode::controller`）
    pub route_mode: bool,
    /// 支持 Stack 模式（`mode::stack`）
    pub stack: bool,
}

impl AppType {
    /// 这个应用的功能表。不要加 `_ =>` 分支：新增应用必须在这里写全每一项。
    pub const fn spec(&self) -> AppSpec {
        match self {
            AppType::Claude => AppSpec {
                id: "claude",
                additive: false,
                local_proxy: true,
                route_mode: true,
                stack: true,
            },
            AppType::Codex => AppSpec {
                id: "codex",
                additive: false,
                local_proxy: true,
                route_mode: true,
                stack: true,
            },
            AppType::Pi => AppSpec {
                id: "pi",
                additive: true,
                local_proxy: false,
                route_mode: false,
                stack: false,
            },
            AppType::Dsh => AppSpec {
                id: "dsh",
                additive: true,
                local_proxy: false,
                route_mode: false,
                stack: false,
            },
            AppType::ZCode => AppSpec {
                id: "zcode",
                additive: true,
                local_proxy: false,
                route_mode: false,
                stack: false,
            },
        }
    }

    pub fn as_str(&self) -> &str {
        self.spec().id
    }

    /// 应用全称（产品名，不翻译）。
    pub fn display_name(&self) -> &'static str {
        match self {
            AppType::Claude => "Claude Code",
            AppType::Codex => "Codex",
            AppType::Pi => "Pi",
            AppType::Dsh => "DeepSeek Harness",
            AppType::ZCode => "ZCode",
        }
    }

    /// 所有应用，按默认顺序
    pub const ALL: [AppType; 5] = [
        AppType::Claude,
        AppType::Codex,
        AppType::Pi,
        AppType::Dsh,
        AppType::ZCode,
    ];

    pub fn all() -> impl Iterator<Item = AppType> {
        Self::ALL.into_iter()
    }

    /// 按设置里的 `appOrder` 排好的全部应用：保存的 ID 依次在前，不认识的和重复的忽略；
    /// 没保存的应用插在默认顺序里它前一个应用之后，前面都没有就放最前。
    pub fn ordered(saved: Option<&[String]>) -> Vec<AppType> {
        let mut ordered: Vec<AppType> = Vec::with_capacity(Self::ALL.len());
        for id in saved.unwrap_or_default() {
            if let Some(app) = Self::ALL.iter().find(|app| app.as_str() == id) {
                if !ordered.contains(app) {
                    ordered.push(app.clone());
                }
            }
        }
        for (index, app) in Self::ALL.iter().enumerate() {
            if ordered.contains(app) {
                continue;
            }
            let at = Self::ALL[..index]
                .iter()
                .rev()
                .find_map(|prev| ordered.iter().position(|o| o == prev))
                .map_or(0, |pos| pos + 1);
            ordered.insert(at, app.clone());
        }
        ordered
    }
}

impl std::fmt::Display for AppType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for AppType {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let normalized = s.trim().to_lowercase();
        match normalized.as_str() {
            "claude" => Ok(AppType::Claude),
            "codex" => Ok(AppType::Codex),
            "pi" => Ok(AppType::Pi),
            "dsh" | "deepseek-harness" => Ok(AppType::Dsh),
            "zcode" | "z-code" | "z_code" => Ok(AppType::ZCode),
            other => Err(AppError::localized(
                "unsupported_app",
                format!("不支持的应用标识: '{other}'。可选值: claude, codex, pi, dsh, zcode。"),
                format!("Unsupported app id: '{other}'. Allowed: claude, codex, pi, dsh, zcode."),
            )),
        }
    }
}

/// 通用配置片段（按应用分治）
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CommonConfigSnippets {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude: Option<String>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex: Option<String>,
}

/// 多应用配置结构（用于旧版 config.json 迁移及导入导出兼容）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultiAppConfig {
    #[serde(default = "default_version")]
    pub version: u32,
    /// 应用管理器（claude / codex / pi / dsh / zcode）
    #[serde(flatten)]
    pub apps: HashMap<String, ProviderManager>,
    /// 通用配置片段（按应用分治）
    #[serde(default)]
    pub common_config_snippets: CommonConfigSnippets,
    /// Claude 通用配置片段（旧字段，用于向后兼容迁移）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_common_config_snippet: Option<String>,
}

fn default_version() -> u32 {
    2
}

impl Default for MultiAppConfig {
    fn default() -> Self {
        let mut apps = HashMap::new();
        for app in AppType::all() {
            apps.insert(app.as_str().to_string(), ProviderManager::default());
        }

        Self {
            version: 2,
            apps,
            common_config_snippets: CommonConfigSnippets::default(),
            claude_common_config_snippet: None,
        }
    }
}

impl MultiAppConfig {
    /// 从文件加载配置（仅支持 v2 结构）
    pub fn load() -> Result<Self, AppError> {
        let config_path = get_app_config_path();

        if !config_path.exists() {
            let config = Self::default();
            config.save()?;
            return Ok(config);
        }

        let content =
            std::fs::read_to_string(&config_path).map_err(|e| AppError::io(&config_path, e))?;

        let value: serde_json::Value =
            serde_json::from_str(&content).map_err(|e| AppError::json(&config_path, e))?;
        let is_v1 = value.as_object().is_some_and(|map| {
            let has_providers = map.get("providers").map(|v| v.is_object()).unwrap_or(false);
            let has_current = map.get("current").map(|v| v.is_string()).unwrap_or(false);
            let has_apps = map.contains_key("apps");
            has_providers && has_current && !has_apps
        });
        if is_v1 {
            return Err(AppError::localized(
                "config.unsupported_v1",
                "检测到旧版 v1 配置格式，当前版本已不再支持运行时自动迁移。",
                "Detected legacy v1 config. Runtime auto-migration is no longer supported.",
            ));
        }

        // 只保留已知应用及顶层字段，避免旧版配置文件中的额外应用/块干扰 flatten 解析
        let filtered_value = match value {
            serde_json::Value::Object(mut map) => {
                map.retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "version"
                            | "claude"
                            | "codex"
                            | "pi"
                            | "dsh"
                            | "zcode"
                            | "common_config_snippets"
                            | "claude_common_config_snippet"
                    )
                });
                serde_json::Value::Object(map)
            }
            other => other,
        };

        let mut config: Self = serde_json::from_value(filtered_value)
            .map_err(|e| AppError::json(&config_path, e))?;
        let mut updated = false;

        for app in AppType::all() {
            if !config.apps.contains_key(app.as_str()) {
                config
                    .apps
                    .insert(app.as_str().to_string(), ProviderManager::default());
                updated = true;
            }
        }

        if let Some(old_claude_snippet) = config.claude_common_config_snippet.take() {
            config.common_config_snippets.claude = Some(old_claude_snippet);
            updated = true;
        }

        if updated {
            config.save()?;
        }

        Ok(config)
    }

    /// 保存配置到文件
    pub fn save(&self) -> Result<(), AppError> {
        let config_path = get_app_config_path();
        if config_path.exists() {
            let backup_path = get_app_config_dir().join("config.json.bak");
            if let Err(e) = copy_file(&config_path, &backup_path) {
                log::warn!("备份 config.json 到 .bak 失败: {e}");
            }
        }

        write_json_file(&config_path, self)?;
        Ok(())
    }

    /// 获取指定应用的管理器
    pub fn get_manager(&self, app: &AppType) -> Option<&ProviderManager> {
        self.apps.get(app.as_str())
    }

    /// 获取指定应用的管理器（可变引用）
    pub fn get_manager_mut(&mut self, app: &AppType) -> Option<&mut ProviderManager> {
        self.apps.get_mut(app.as_str())
    }

    /// 确保应用存在
    pub fn ensure_app(&mut self, app: &AppType) {
        if !self.apps.contains_key(app.as_str()) {
            self.apps
                .insert(app.as_str().to_string(), ProviderManager::default());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TempUserHome;
    use serial_test::serial;

    #[test]
    fn app_type_roundtrips_supported_apps_only() {
        assert_eq!(
            AppType::ALL,
            [
                AppType::Claude,
                AppType::Codex,
                AppType::Pi,
                AppType::Dsh,
                AppType::ZCode,
            ]
        );
        for app in AppType::all() {
            assert_eq!(app.as_str().parse::<AppType>().unwrap(), app);
            assert_eq!(app.to_string(), app.as_str());
        }
        for app in [AppType::Claude, AppType::Codex] {
            assert!(app.spec().local_proxy);
            assert!(app.spec().route_mode);
            assert!(app.spec().stack);
            assert!(!app.spec().additive);
        }
        for app in [AppType::Pi, AppType::Dsh, AppType::ZCode] {
            assert!(app.spec().additive);
            assert!(!app.spec().local_proxy);
            assert!(!app.spec().route_mode);
            assert!(!app.spec().stack);
        }
        assert_eq!("CLAUDE".parse::<AppType>().unwrap(), AppType::Claude);
        assert_eq!(" codex ".parse::<AppType>().unwrap(), AppType::Codex);
        assert_eq!("PI".parse::<AppType>().unwrap(), AppType::Pi);
        assert_eq!("dsh".parse::<AppType>().unwrap(), AppType::Dsh);
        assert_eq!("deepseek-harness".parse::<AppType>().unwrap(), AppType::Dsh);
        assert_eq!("zcode".parse::<AppType>().unwrap(), AppType::ZCode);
        assert_eq!("z-code".parse::<AppType>().unwrap(), AppType::ZCode);
        assert_eq!("z_code".parse::<AppType>().unwrap(), AppType::ZCode);
        assert!("gemini".parse::<AppType>().is_err());
        assert!("opencode".parse::<AppType>().is_err());
        assert!("qoder".parse::<AppType>().is_err());
        assert!("omp".parse::<AppType>().is_err());
        assert!("claude-desktop".parse::<AppType>().is_err());
    }

    #[test]
    fn app_type_ordered_respects_saved_order_and_ignores_unknown() {
        let saved = vec!["unknown".to_string(), "codex".to_string()];
        assert_eq!(
            AppType::ordered(Some(&saved)),
            vec![
                AppType::Claude,
                AppType::Codex,
                AppType::Pi,
                AppType::Dsh,
                AppType::ZCode,
            ]
        );

        let reversed = vec![
            "zcode".to_string(),
            "dsh".to_string(),
            "pi".to_string(),
            "codex".to_string(),
            "claude".to_string(),
        ];
        assert_eq!(
            AppType::ordered(Some(&reversed)),
            vec![
                AppType::ZCode,
                AppType::Dsh,
                AppType::Pi,
                AppType::Codex,
                AppType::Claude,
            ]
        );
    }

    #[test]
    #[serial]
    fn multi_app_config_load_creates_default_and_ignores_unknown_top_level_keys() {
        let _home = TempUserHome::new();
        let path = get_app_config_path();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            &path,
            r#"{"version":2,"claude":{"providers":{},"current":""},"codex":{"providers":{},"current":""},"extra":{"ignored":true}}"#,
        )
        .unwrap();

        let loaded = MultiAppConfig::load().expect("load config");
        for app in AppType::all() {
            assert!(loaded.get_manager(&app).is_some());
        }
    }
}
