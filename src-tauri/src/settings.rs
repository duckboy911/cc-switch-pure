use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{OnceLock, RwLock, RwLockReadGuard, RwLockWriteGuard};
use std::time::Duration;

use crate::app_config::AppType;
use crate::error::AppError;

/// 自定义端点配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomEndpoint {
    pub url: String,
    pub added_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_used: Option<i64>,
}

fn default_true() -> bool {
    true
}

/// 主页面可见应用配置
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VisibleApps {
    #[serde(default = "default_true")]
    pub claude: bool,
    #[serde(default = "default_true")]
    pub codex: bool,
    #[serde(default = "default_true")]
    pub pi: bool,
    #[serde(default = "default_true")]
    pub dsh: bool,
    #[serde(default = "default_true")]
    pub zcode: bool,
}

impl Default for VisibleApps {
    fn default() -> Self {
        Self {
            claude: true,
            codex: true,
            pi: true,
            dsh: true,
            zcode: true,
        }
    }
}

impl VisibleApps {
    /// 指定应用是否在主页面可见
    pub fn is_visible(&self, app: &AppType) -> bool {
        match app {
            AppType::Claude => self.claude,
            AppType::Codex => self.codex,
            AppType::Pi => self.pi,
            AppType::Dsh => self.dsh,
            AppType::ZCode => self.zcode,
        }
    }
}

/// 本机自动迁移状态（设备级，不随数据库同步）
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalMigrations {
    /// 官方额度保护默认开启的一次性迁移标记
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_quota_protection_default_on_v1: Option<bool>,
}

/// Used-percentage cutoffs for the Codex ChatGPT proxy. Independent windows.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct CodexQuotaProtection {
    pub enabled: bool,
    pub five_hour_threshold: u8,
    pub weekly_threshold: u8,
}

impl Default for CodexQuotaProtection {
    fn default() -> Self {
        Self {
            enabled: true,
            five_hour_threshold: 95,
            weekly_threshold: 98,
        }
    }
}

impl CodexQuotaProtection {
    pub fn validate(&self) -> Result<(), AppError> {
        if !(1..=99).contains(&self.five_hour_threshold)
            || !(1..=99).contains(&self.weekly_threshold)
        {
            return Err(AppError::Config(
                "Codex quota protection thresholds must be integers from 1 to 99".to_string(),
            ));
        }
        Ok(())
    }
}

/// 用量金额的显示方式。只影响显示：库里的费用一律是美元，按 `exchange_rates`
/// （或自动获取到的 `auto_exchange_rates`）换算后显示；值的合法性（认不认得币种、
/// 汇率是否为正数）由前端兜底。
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageDisplaySettings {
    /// 显示币种（"USD" / "CNY" / "JPY" 等，见前端 `DISPLAY_CURRENCIES`），缺省为 USD
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    /// 1 美元折多少目标币种，按币种存：换回 USD 再换回来，填过的汇率还在
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub exchange_rates: BTreeMap<String, f64>,
    /// 侧栏「今日」显示哪几项（"cost" / "tokens" / "requests" / "hitRate"，最多两项），
    /// 缺省只显示金额；空列表＝不显示，所以空列表也要写进文件
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_today_items: Option<Vec<String>>,
    /// 请求日志的列显隐：只存用户改过的列（列 id → 是否显示），没写的按各列默认值，
    /// 以后新加的列也按它自己的默认值出现
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub request_log_columns: BTreeMap<String, bool>,
    /// 用量趋势图的样式（"bar" / "area"），缺省为柱形图
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trend_chart_type: Option<String>,
    /// 汇率来源："auto" 自动获取（每日更新）/"manual" 手动填写，缺省按 manual
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_source: Option<String>,
    /// 自动获取到的汇率，按币种存；和手填的 `exchange_rates` 分开，切回手动不丢手填值
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub auto_exchange_rates: BTreeMap<String, f64>,
    /// 上次成功取到汇率的时间（毫秒时间戳）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_fetched_at: Option<i64>,
    /// 上次取到汇率的实际数据源，界面署名用（open.er-api.com / floatrates.com）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_provider: Option<String>,
}

/// 支持的界面语言代码
pub(crate) const LANGUAGES: &[&str] = &["zh", "zh-TW", "en", "de", "ja", "ko", "ru", "tr"];

/// 应用设置结构（设备级，保存在 `~/.cc-switch-pure/settings.json`）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    // ===== 设备级 UI 与窗口设置 =====
    #[serde(default)]
    pub use_app_window_controls: bool,
    /// 是否跳过 Claude Code 初次安装确认
    #[serde(default)]
    pub skip_claude_onboarding: bool,
    /// 是否在主页面启用本地代理功能（默认关闭）
    #[serde(default)]
    pub enable_local_proxy: bool,
    /// 是否在主页面显示 Stack 模式开关（默认关闭）
    #[serde(default)]
    pub enable_stack_mode: bool,
    /// User has confirmed the local proxy first-run notice
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_confirmed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_dashboard_refresh_interval_ms: Option<u32>,
    /// 用量金额的显示币种与汇率（只影响显示）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_display: Option<UsageDisplaySettings>,
    /// 会话用量自动扫描开关（默认开启=自动模式）。关闭后停止后台定时扫描
    /// 各客户端会话日志，仅在用户点击"立即同步"时手动扫描。
    #[serde(default = "default_true")]
    pub session_auto_sync_enabled: bool,
    /// Whether to show the failover toggle independently on the main page
    #[serde(default)]
    pub enable_failover_toggle: bool,
    /// Show the provider search button in the provider page header
    #[serde(default = "default_true")]
    pub show_provider_search: bool,
    /// Keep Codex ChatGPT login material in auth.json when switching to third-party providers.
    #[serde(default)]
    pub preserve_codex_official_auth_on_switch: bool,
    /// Sync active Codex model & minimal model catalog for Codex Desktop 26.1117+.
    #[serde(default = "default_true")]
    pub sync_codex_desktop_model: bool,
    /// Pre-exhaustion protection for ChatGPT requests passing through the Codex proxy.
    #[serde(default)]
    pub codex_quota_protection: CodexQuotaProtection,
    /// 路由 / 聚合模式下暂不让 Codex 用官方登录
    #[serde(default)]
    pub codex_proxy_without_official_login: bool,
    /// Run official Codex providers under the shared "custom" model_provider id
    #[serde(default)]
    pub unify_codex_session_history: bool,
    /// Codex 聚合模式下，合并目录里的每个模型都改用经典子 agent 工具（`multi_agent_version = "v1"`）
    #[serde(default = "default_true")]
    pub codex_stack_classic_tools: bool,
    /// Codex 聚合模式下子 agent 默认用的模型（合并目录里的 slug）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_stack_subagent_model: Option<String>,
    /// 上面那个模型的推理强度
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_stack_subagent_reasoning_effort: Option<String>,
    /// Codex 聚合模式下自动审批（Auto Review）用的模型（合并目录里的 slug）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_stack_auto_review_model: Option<String>,
    /// User has confirmed the failover toggle first-run notice
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failover_confirmed: Option<bool>,
    /// User has confirmed the first-run welcome notice
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_run_notice_confirmed: Option<bool>,
    /// User has confirmed the common config first-run notice
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub common_config_confirmed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,

    // ===== 主页面显示的应用 =====
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible_apps: Option<VisibleApps>,
    /// 应用顺序（应用 ID）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_order: Option<Vec<String>>,

    // ===== 设备级目录覆盖 =====
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_config_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_config_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pi_config_dir: Option<String>,
    /// DeepSeek Harness 主目录（相当于 `DSH_HOME`，优先于环境变量）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dsh_config_dir: Option<String>,
    /// ZCode 配置根目录（相当于 `~/.zcode`）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zcode_config_dir: Option<String>,

    // ===== 当前供应商 ID（设备级）=====
    /// 当前 Claude 供应商 ID（本地存储，优先于数据库 is_current）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_provider_claude: Option<String>,
    /// 当前 Codex 供应商 ID（本地存储，优先于数据库 is_current）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_provider_codex: Option<String>,
    /// 当前 ZCode 供应商 ID（本地存储，保持结构一致）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_provider_zcode: Option<String>,

    // ===== 本地路由（设备级）=====
    /// 写给客户端的代理主机（IP 或主机名），空/未设时按监听地址推（`0.0.0.0` → `127.0.0.1`）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_client_host: Option<String>,

    // ===== 备份策略设置 =====
    /// Auto-backup interval in hours (default 24, 0 = disabled)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_interval_hours: Option<u32>,
    /// Maximum number of backup files to retain (default 10)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_retain_count: Option<u32>,
    /// Total size limit for the backups directory in MB (default unset, 0 = unlimited)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_max_total_mb: Option<u32>,

    // ===== 本机自动迁移状态 =====
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_migrations: Option<LocalMigrations>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            use_app_window_controls: false,
            skip_claude_onboarding: false,
            enable_local_proxy: false,
            enable_stack_mode: false,
            proxy_confirmed: None,
            usage_dashboard_refresh_interval_ms: None,
            usage_display: None,
            session_auto_sync_enabled: true,
            enable_failover_toggle: false,
            show_provider_search: true,
            preserve_codex_official_auth_on_switch: false,
            sync_codex_desktop_model: true,
            codex_quota_protection: CodexQuotaProtection::default(),
            codex_proxy_without_official_login: false,
            unify_codex_session_history: false,
            codex_stack_classic_tools: true,
            codex_stack_subagent_model: None,
            codex_stack_subagent_reasoning_effort: None,
            codex_stack_auto_review_model: None,
            failover_confirmed: None,
            first_run_notice_confirmed: None,
            common_config_confirmed: None,
            language: None,
            theme: None,
            visible_apps: None,
            app_order: None,
            claude_config_dir: None,
            codex_config_dir: None,
            pi_config_dir: None,
            dsh_config_dir: None,
            zcode_config_dir: None,
            current_provider_claude: None,
            current_provider_codex: None,
            current_provider_zcode: None,
            proxy_client_host: None,
            backup_interval_hours: None,
            backup_retain_count: None,
            backup_max_total_mb: None,
            local_migrations: None,
        }
    }
}

impl AppSettings {
    fn settings_path() -> Option<PathBuf> {
        Some(
            crate::config::get_home_dir()
                .join(".cc-switch-pure")
                .join("settings.json"),
        )
    }

    fn normalize_paths(&mut self) {
        for dir in [
            &mut self.claude_config_dir,
            &mut self.codex_config_dir,
            &mut self.pi_config_dir,
            &mut self.dsh_config_dir,
            &mut self.zcode_config_dir,
        ] {
            *dir = dir
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
        }

        self.language = self
            .language
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| LANGUAGES.contains(s))
            .map(|s| s.to_string());

        self.theme = self
            .theme
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }

    fn load_from_file() -> Self {
        let Some(path) = Self::settings_path() else {
            return Self::default();
        };
        let loaded = load_settings_from_path(&path);
        if loaded.lossy {
            match backup_settings_file(&path) {
                Ok(dest) => log::warn!("设置文件未能完整读取，原文件已备份到 {}", dest.display()),
                Err(err) => {
                    log::error!(
                        "设置文件未能完整读取，备份原文件也失败，保存前会再试: {}: {err}",
                        path.display()
                    );
                    SETTINGS_BACKUP_PENDING.store(true, Ordering::SeqCst);
                }
            }
        }
        let mut settings = loaded.settings;
        settings.normalize_paths();
        settings.apply_load_migrations();
        settings
    }

    /// 读入时的一次性调整。
    fn apply_load_migrations(&mut self) {
        let migrations = self.local_migrations.get_or_insert_with(Default::default);
        if migrations.codex_quota_protection_default_on_v1.is_none() {
            migrations.codex_quota_protection_default_on_v1 = Some(true);
            self.codex_quota_protection.enabled = true;
        }
    }
}

static SETTINGS_BACKUP_PENDING: AtomicBool = AtomicBool::new(false);

const SETTINGS_READ_ATTEMPTS: u32 = 5;
const SETTINGS_READ_RETRY_DELAY: Duration = Duration::from_millis(200);

struct LoadedSettings {
    settings: AppSettings,
    lossy: bool,
}

fn load_settings_from_path(path: &Path) -> LoadedSettings {
    let bytes = match read_settings_bytes(path) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            return LoadedSettings {
                settings: AppSettings::default(),
                lossy: false,
            }
        }
        Err(err) => {
            log::error!(
                "读取设置文件失败，本次使用默认设置。路径: {}, 错误: {err}",
                path.display()
            );
            return LoadedSettings {
                settings: AppSettings::default(),
                lossy: true,
            };
        }
    };
    let (text, bad_utf8) = match String::from_utf8(bytes) {
        Ok(text) => (text, false),
        Err(err) => (String::from_utf8_lossy(err.as_bytes()).into_owned(), true),
    };
    let (settings, parse_lossy) = parse_settings_lenient(&text);
    LoadedSettings {
        settings,
        lossy: bad_utf8 || parse_lossy,
    }
}

fn read_settings_bytes(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    let mut attempt = 1;
    loop {
        match fs::read(path) {
            Ok(bytes) => return Ok(Some(bytes)),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(err) if attempt >= SETTINGS_READ_ATTEMPTS => return Err(err),
            Err(err) => {
                log::warn!(
                    "读取设置文件失败（第 {attempt} 次），稍后重试: {}: {err}",
                    path.display()
                );
                std::thread::sleep(SETTINGS_READ_RETRY_DELAY);
                attempt += 1;
            }
        }
    }
}

fn parse_settings_lenient(content: &str) -> (AppSettings, bool) {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let err = match serde_json::from_str::<AppSettings>(content) {
        Ok(settings) => return (settings, false),
        Err(err) => err,
    };
    let first = serde_json::Deserializer::from_str(content)
        .into_iter::<serde_json::Value>()
        .next();
    let Some(Ok(serde_json::Value::Object(map))) = first else {
        log::warn!("设置文件不是合法的 JSON 对象，本次使用默认设置: {err}");
        return (AppSettings::default(), true);
    };

    let mut kept = serde_json::Map::new();
    let mut dropped = Vec::new();
    for (key, value) in map {
        let single =
            serde_json::Value::Object(serde_json::Map::from_iter([(key.clone(), value.clone())]));
        if serde_json::from_value::<AppSettings>(single).is_ok() {
            kept.insert(key, value);
        } else {
            dropped.push(key);
        }
    }
    log::warn!("设置文件有无效字段，已丢弃 {dropped:?}，其余设置照常读取: {err}");
    let settings = serde_json::from_value(serde_json::Value::Object(kept)).unwrap_or_default();
    (settings, true)
}

fn backup_settings_file(path: &Path) -> std::io::Result<PathBuf> {
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "settings.json".to_string());
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let dest = path.with_file_name(format!("{file_name}.broken-{stamp}.bak"));
    fs::copy(path, &dest)?;
    Ok(dest)
}

fn save_settings_file(settings: &AppSettings) -> Result<(), AppError> {
    let Some(path) = AppSettings::settings_path() else {
        return Err(AppError::Config("无法获取用户主目录".to_string()));
    };
    write_settings_to_path(&path, settings, &SETTINGS_BACKUP_PENDING)
}

fn write_settings_to_path(
    path: &Path,
    settings: &AppSettings,
    backup_pending: &AtomicBool,
) -> Result<(), AppError> {
    if backup_pending.load(Ordering::SeqCst) {
        match backup_settings_file(path) {
            Ok(dest) => {
                log::warn!("保存设置前已备份未能读取的原文件到 {}", dest.display());
                backup_pending.store(false, Ordering::SeqCst);
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                backup_pending.store(false, Ordering::SeqCst);
            }
            Err(err) => {
                return Err(AppError::Config(format!(
                    "设置文件之前没能读取，备份原文件也失败，为免覆盖已取消保存 (The settings file could not be read earlier and backing it up failed; saving was cancelled to avoid overwriting it): {}: {err}",
                    path.display()
                )));
            }
        }
    }

    let mut normalized = settings.clone();
    normalized.normalize_paths();
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| AppError::JsonSerialize { source: e })?;
    crate::config::atomic_write_private(path, json.as_bytes())
}

static SETTINGS_STORE: OnceLock<RwLock<AppSettings>> = OnceLock::new();

fn settings_store() -> &'static RwLock<AppSettings> {
    SETTINGS_STORE.get_or_init(|| RwLock::new(AppSettings::load_from_file()))
}

fn read_settings() -> RwLockReadGuard<'static, AppSettings> {
    settings_store().read().unwrap_or_else(|poisoned| {
        let guard = poisoned.into_inner();
        settings_store().clear_poison();
        log::warn!("设置锁已毒化，使用恢复值");
        guard
    })
}

fn write_settings() -> RwLockWriteGuard<'static, AppSettings> {
    settings_store().write().unwrap_or_else(|poisoned| {
        let guard = poisoned.into_inner();
        settings_store().clear_poison();
        log::warn!("设置锁已毒化，使用恢复值");
        guard
    })
}

pub(crate) fn resolve_override_path(raw: &str) -> PathBuf {
    let join_home = |home: PathBuf, suffix: &str| {
        suffix
            .split(['/', '\\'])
            .filter(|component| !component.is_empty())
            .fold(home, |path, component| path.join(component))
    };

    if raw == "~" {
        return crate::config::get_home_dir();
    }
    if let Some(stripped) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        return join_home(crate::config::get_home_dir(), stripped);
    }

    PathBuf::from(raw)
}

pub fn get_settings() -> AppSettings {
    read_settings().clone()
}

pub fn get_settings_for_frontend() -> AppSettings {
    get_settings()
}

pub fn update_settings(mut new_settings: AppSettings) -> Result<(), AppError> {
    new_settings.codex_quota_protection.validate()?;
    new_settings.normalize_paths();
    let mut guard = write_settings();
    save_settings_file(&new_settings)?;
    *guard = new_settings;
    Ok(())
}

fn mutate_settings<F>(mutator: F) -> Result<(), AppError>
where
    F: FnOnce(&mut AppSettings),
{
    let mut guard = write_settings();
    let mut next = guard.clone();
    mutator(&mut next);
    next.normalize_paths();
    save_settings_file(&next)?;
    *guard = next;
    Ok(())
}

/// 客户端地址（见 [`AppSettings::proxy_client_host`]），去掉首尾空白；没设或为空时是 `None`。
pub fn get_proxy_client_host() -> Option<String> {
    get_settings()
        .proxy_client_host
        .map(|host| host.trim().to_string())
        .filter(|host| !host.is_empty())
}

pub fn set_proxy_client_host(host: &str) -> Result<(), AppError> {
    let host = host.trim();
    mutate_settings(|settings| {
        settings.proxy_client_host = (!host.is_empty()).then(|| host.to_string());
    })
}

/// 从文件重新加载设置到内存缓存
pub fn reload_settings() -> Result<(), AppError> {
    let mut guard = write_settings();
    *guard = AppSettings::load_from_file();
    Ok(())
}

/// 用户在设置里为该应用指定的配置目录。
pub fn get_override_dir(app: &AppType) -> Option<PathBuf> {
    let settings = read_settings();
    let dir = match app {
        AppType::Claude => &settings.claude_config_dir,
        AppType::Codex => &settings.codex_config_dir,
        AppType::Pi => &settings.pi_config_dir,
        AppType::Dsh => &settings.dsh_config_dir,
        AppType::ZCode => &settings.zcode_config_dir,
    };
    dir.as_deref().map(resolve_override_path)
}

/// ZCode 配置根目录覆盖（相当于 `~/.zcode`）
pub fn get_zcode_override_dir() -> Option<PathBuf> {
    read_settings()
        .zcode_config_dir
        .as_deref()
        .map(resolve_override_path)
}

pub fn preserve_codex_official_auth_on_switch() -> bool {
    read_settings().preserve_codex_official_auth_on_switch
}

pub fn sync_codex_desktop_model() -> bool {
    read_settings().sync_codex_desktop_model
}

pub fn codex_proxy_without_official_login() -> bool {
    read_settings().codex_proxy_without_official_login
}

pub fn unify_codex_session_history() -> bool {
    read_settings().unify_codex_session_history
}

pub fn codex_stack_classic_tools() -> bool {
    read_settings().codex_stack_classic_tools
}

/// Codex 聚合模式下的子 agent 设置：(模型 slug, 推理强度)，空串当作没设。
pub fn codex_stack_subagent() -> (Option<String>, Option<String>) {
    let settings = read_settings();
    let non_empty = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    };
    (
        non_empty(&settings.codex_stack_subagent_model),
        non_empty(&settings.codex_stack_subagent_reasoning_effort),
    )
}

/// Codex 聚合模式下的自动审批模型 slug，空串当作没设。
pub fn codex_stack_auto_review_model() -> Option<String> {
    read_settings()
        .codex_stack_auto_review_model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_string)
}

// ===== 当前供应商管理函数 =====

/// 获取指定应用类型的当前供应商 ID（从本地 settings 读取）
pub fn get_current_provider(app_type: &AppType) -> Option<String> {
    let settings = read_settings();
    match app_type {
        AppType::Claude => settings.current_provider_claude.clone(),
        AppType::Codex => settings.current_provider_codex.clone(),
        AppType::ZCode => settings.current_provider_zcode.clone(),
        AppType::Pi | AppType::Dsh => None,
    }
}

/// 设置指定应用类型的当前供应商 ID（保存到本地 settings）
pub fn set_current_provider(app_type: &AppType, id: Option<&str>) -> Result<(), AppError> {
    let id_owned = id.map(|s| s.to_string());
    mutate_settings(|settings| match app_type {
        AppType::Claude => settings.current_provider_claude = id_owned.clone(),
        AppType::Codex => settings.current_provider_codex = id_owned.clone(),
        AppType::ZCode => settings.current_provider_zcode = id_owned.clone(),
        AppType::Pi | AppType::Dsh => {}
    })
}

/// 获取有效的当前供应商 ID（验证存在性）
pub fn get_effective_current_provider(
    db: &crate::database::Database,
    app_type: &AppType,
) -> Result<Option<String>, AppError> {
    if let Some(local_id) = get_current_provider(app_type) {
        if db.provider_exists(&local_id, app_type)? {
            return Ok(Some(local_id));
        }

        log::warn!(
            "本地 settings 中的供应商 {} ({}) 在数据库中不存在，将清理并 fallback 到数据库",
            local_id,
            app_type.as_str()
        );
        let _ = set_current_provider(app_type, None);
    }

    db.get_current_provider(app_type)
}

// ===== 备份策略管理函数 =====

/// Get the effective auto-backup interval in hours (default 24)
pub fn effective_backup_interval_hours() -> u32 {
    read_settings().backup_interval_hours.unwrap_or(24)
}

/// Get the effective backup retain count (default 10, minimum 1)
pub fn effective_backup_retain_count() -> usize {
    read_settings()
        .backup_retain_count
        .map(|n| (n as usize).max(1))
        .unwrap_or(10)
}

/// Get the total size limit for the backups directory in bytes.
pub fn effective_backup_max_total_bytes() -> Option<u64> {
    read_settings()
        .backup_max_total_mb
        .filter(|mb| *mb > 0)
        .map(|mb| u64::from(mb) * 1024 * 1024)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{EnvVars, TempUserHome};
    use serial_test::serial;

    #[test]
    #[serial]
    fn settings_readers_recover_after_poison_without_losing_local_values() {
        let _home = TempUserHome::new();
        let initial = AppSettings {
            language: Some("en".to_string()),
            claude_config_dir: Some("/tmp/claude-poison".to_string()),
            codex_config_dir: Some("/tmp/codex-poison".to_string()),
            current_provider_claude: Some("claude-1".to_string()),
            current_provider_codex: Some("codex-1".to_string()),
            ..Default::default()
        };
        update_settings(initial).expect("seed settings");

        let _ = std::panic::catch_unwind(|| {
            let _guard = settings_store().write().unwrap();
            panic!("poison settings lock");
        });

        assert_eq!(get_settings().language.as_deref(), Some("en"));
        assert_eq!(
            get_override_dir(&AppType::Claude),
            Some(PathBuf::from("/tmp/claude-poison"))
        );
        assert_eq!(
            get_override_dir(&AppType::Codex),
            Some(PathBuf::from("/tmp/codex-poison"))
        );
        assert_eq!(
            get_current_provider(&AppType::Claude).as_deref(),
            Some("claude-1")
        );
        assert_eq!(
            get_current_provider(&AppType::Codex).as_deref(),
            Some("codex-1")
        );
    }

    #[test]
    fn russian_and_korean_languages_survive_normalization() {
        let mut settings = AppSettings {
            language: Some(" ru ".to_string()),
            ..Default::default()
        };
        settings.normalize_paths();
        assert_eq!(settings.language.as_deref(), Some("ru"));

        let mut ko = AppSettings {
            language: Some(" ko ".to_string()),
            ..Default::default()
        };
        ko.normalize_paths();
        assert_eq!(ko.language.as_deref(), Some("ko"));
    }

    #[test]
    fn every_directory_override_is_trimmed_and_a_blank_one_is_cleared() {
        let mut settings = AppSettings {
            claude_config_dir: Some("  /tmp/claude  ".to_string()),
            codex_config_dir: Some("   ".to_string()),
            pi_config_dir: Some("  /tmp/pi  ".to_string()),
            dsh_config_dir: Some("  /tmp/dsh  ".to_string()),
            zcode_config_dir: Some(" \t ".to_string()),
            ..Default::default()
        };
        settings.normalize_paths();
        assert_eq!(settings.claude_config_dir.as_deref(), Some("/tmp/claude"));
        assert_eq!(settings.codex_config_dir, None);
        assert_eq!(settings.pi_config_dir.as_deref(), Some("/tmp/pi"));
        assert_eq!(settings.dsh_config_dir.as_deref(), Some("/tmp/dsh"));
        assert_eq!(settings.zcode_config_dir, None);
    }

    #[test]
    fn usage_display_round_trips_and_stays_out_of_old_files() {
        let old: AppSettings = serde_json::from_str("{}").expect("parse empty settings");
        assert!(old.usage_display.is_none());
        assert!(old.session_auto_sync_enabled);
        assert!(old.usage_dashboard_refresh_interval_ms.is_none());

        let settings = AppSettings {
            usage_dashboard_refresh_interval_ms: Some(30_000),
            session_auto_sync_enabled: false,
            usage_display: Some(UsageDisplaySettings {
                currency: Some("CNY".to_string()),
                exchange_rates: BTreeMap::from([("CNY".to_string(), 7.25)]),
                sidebar_today_items: Some(vec!["cost".to_string(), "tokens".to_string()]),
                request_log_columns: BTreeMap::from([("latency".to_string(), false)]),
                trend_chart_type: Some("area".to_string()),
                rate_source: Some("auto".to_string()),
                auto_exchange_rates: BTreeMap::from([("CNY".to_string(), 7.2)]),
                rate_fetched_at: Some(1_700_000_000_000),
                rate_provider: Some("open.er-api.com".to_string()),
            }),
            ..Default::default()
        };
        let encoded = serde_json::to_value(&settings).expect("serialize");
        assert_eq!(encoded["usageDashboardRefreshIntervalMs"], 30_000);
        assert_eq!(encoded["sessionAutoSyncEnabled"], false);
        assert_eq!(encoded["usageDisplay"]["currency"], "CNY");

        let decoded: AppSettings = serde_json::from_value(encoded).expect("deserialize");
        assert_eq!(decoded.usage_display, settings.usage_display);
        assert_eq!(decoded.usage_dashboard_refresh_interval_ms, Some(30_000));
        assert!(!decoded.session_auto_sync_enabled);
    }

    #[test]
    fn codex_stack_classic_tools_default_on_and_ignore_the_old_off_key() {
        let parsed: AppSettings = serde_json::from_str(r#"{"codexStackClassicSubagents":false}"#)
            .expect("parse legacy settings");
        assert!(parsed.codex_stack_classic_tools);
    }

    #[test]
    fn app_order_round_trips_as_camel_case() {
        let settings = AppSettings {
            app_order: Some(vec!["codex".to_string(), "claude".to_string()]),
            ..Default::default()
        };
        let value = serde_json::to_value(&settings).expect("serialize");
        assert_eq!(
            value["appOrder"],
            serde_json::json!(["codex", "claude"])
        );
        let decoded: AppSettings = serde_json::from_value(value).expect("deserialize");
        assert_eq!(
            decoded.app_order,
            Some(vec!["codex".to_string(), "claude".to_string()])
        );
    }

    #[test]
    fn visible_apps_defaults_show_every_app() {
        let visible = VisibleApps::default();
        for app in AppType::all() {
            assert!(visible.is_visible(&app));
        }
    }

    #[test]
    #[serial]
    fn override_paths_honor_test_home_override() {
        let temp = tempfile::tempdir().expect("tempdir");
        let _guard = EnvVars::new().set("CC_SWITCH_TEST_HOME", temp.path());

        assert_eq!(resolve_override_path("~"), temp.path());
        assert_eq!(
            resolve_override_path("~/custom/claude"),
            temp.path().join("custom").join("claude")
        );
        assert_eq!(
            resolve_override_path(r"~\custom\codex"),
            temp.path().join("custom").join("codex")
        );
    }

    #[test]
    fn lenient_parse_keeps_valid_fields_when_one_is_invalid() {
        let raw = r#"{"language":"en","enableLocalProxy":"not-a-bool","showProviderSearch":false}"#;
        let (settings, lossy) = parse_settings_lenient(raw);
        assert!(lossy);
        assert_eq!(settings.language.as_deref(), Some("en"));
        assert!(!settings.enable_local_proxy);
        assert!(!settings.show_provider_search);
    }

    #[test]
    fn lenient_parse_keeps_first_object_when_old_tail_is_left_behind() {
        let raw = r#"{"language":"ja","enableLocalProxy":true} trailing-garbage"#;
        let (settings, lossy) = parse_settings_lenient(raw);
        assert!(lossy);
        assert_eq!(settings.language.as_deref(), Some("ja"));
        assert!(settings.enable_local_proxy);
    }

    #[test]
    fn lenient_parse_strips_utf8_bom_without_losing_anything() {
        let raw = "\u{feff}{\"language\":\"zh\"}";
        let (settings, lossy) = parse_settings_lenient(raw);
        assert!(!lossy);
        assert_eq!(settings.language.as_deref(), Some("zh"));
    }

    #[test]
    fn load_reports_missing_file_as_clean_and_garbage_as_lossy() {
        let dir = tempfile::tempdir().expect("tempdir");
        let missing = dir.path().join("missing.json");
        assert!(!load_settings_from_path(&missing).lossy);

        let broken = dir.path().join("broken.json");
        fs::write(&broken, "not json").unwrap();
        assert!(load_settings_from_path(&broken).lossy);
    }

    #[test]
    fn quota_protection_is_switched_on_once_for_settings_saved_before_the_default() {
        let mut settings: AppSettings =
            serde_json::from_str(r#"{"codexQuotaProtection":{"enabled":false}}"#).unwrap();
        settings.apply_load_migrations();
        assert!(settings.codex_quota_protection.enabled);

        settings.codex_quota_protection.enabled = false;
        settings.apply_load_migrations();
        assert!(!settings.codex_quota_protection.enabled);
    }

    #[test]
    fn backup_copies_the_original_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("settings.json");
        fs::write(&file, b"{broken").unwrap();

        let backup = backup_settings_file(&file).expect("backup");
        assert_eq!(fs::read(&backup).unwrap(), b"{broken");
    }

    #[test]
    fn pending_backup_is_taken_before_overwriting() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("settings.json");
        fs::write(&file, b"{broken").unwrap();

        let pending = AtomicBool::new(true);
        write_settings_to_path(&file, &AppSettings::default(), &pending).expect("write");
        assert!(!pending.load(Ordering::SeqCst));
        let backups: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".broken-"))
            .collect();
        assert_eq!(backups.len(), 1);
    }

    #[test]
    fn save_without_pending_backup_writes_atomically() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("settings.json");
        let pending = AtomicBool::new(false);
        write_settings_to_path(
            &file,
            &AppSettings {
                language: Some("en".to_string()),
                ..Default::default()
            },
            &pending,
        )
        .expect("write");
        let loaded = load_settings_from_path(&file);
        assert!(!loaded.lossy);
        assert_eq!(loaded.settings.language.as_deref(), Some("en"));
    }
}
