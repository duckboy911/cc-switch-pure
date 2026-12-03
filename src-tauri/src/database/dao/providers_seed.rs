//! 官方供应商种子数据（仅 Claude Code 与 Codex）

use crate::app_config::AppType;

pub(crate) const CLAUDE_OFFICIAL_PROVIDER_ID: &str = "claude-official";
pub(crate) const CODEX_OFFICIAL_PROVIDER_ID: &str = "codex-official";

/// 单条官方供应商种子定义。
pub(crate) struct OfficialProviderSeed {
    pub id: &'static str,
    pub app_type: AppType,
    pub name: &'static str,
    pub website_url: &'static str,
    pub icon: &'static str,
    pub icon_color: &'static str,
    /// settings_config 的 JSON 字符串，每个 app 结构不同。
    pub settings_config_json: &'static str,
}

/// Claude Code 与 Codex 的官方预设。
pub(crate) const OFFICIAL_SEEDS: &[OfficialProviderSeed] = &[
    OfficialProviderSeed {
        id: CLAUDE_OFFICIAL_PROVIDER_ID,
        app_type: AppType::Claude,
        name: "Claude Official",
        website_url: "https://www.anthropic.com/claude-code",
        icon: "anthropic",
        icon_color: "#D4915D",
        settings_config_json: r#"{"env":{}}"#,
    },
    OfficialProviderSeed {
        id: CODEX_OFFICIAL_PROVIDER_ID,
        app_type: AppType::Codex,
        name: "OpenAI Official",
        website_url: "https://chatgpt.com/codex",
        icon: "openai",
        icon_color: "#00A67E",
        settings_config_json: r#"{"auth":{},"config":""}"#,
    },
];

/// 判断给定的 provider id 是否属于内置官方种子。
pub(crate) fn is_official_seed_id(id: &str) -> bool {
    OFFICIAL_SEEDS.iter().any(|seed| seed.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_seeds_cover_claude_and_codex_only() {
        assert_eq!(OFFICIAL_SEEDS.len(), 2);
        assert!(is_official_seed_id(CLAUDE_OFFICIAL_PROVIDER_ID));
        assert!(is_official_seed_id(CODEX_OFFICIAL_PROVIDER_ID));
        assert!(!is_official_seed_id("gemini-official"));
    }
}
