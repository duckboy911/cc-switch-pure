use std::str::FromStr;

use cc_switch_pure_lib::AppType;

#[test]
fn parse_known_apps_case_insensitive_and_trim() {
    assert!(matches!(AppType::from_str("claude"), Ok(AppType::Claude)));
    assert!(matches!(AppType::from_str("codex"), Ok(AppType::Codex)));
    assert!(matches!(
        AppType::from_str(" ClAuDe \n"),
        Ok(AppType::Claude)
    ));
    assert!(matches!(AppType::from_str("\tcoDeX\t"), Ok(AppType::Codex)));
}

#[test]
fn parse_unknown_or_stripped_app_returns_localized_error_message() {
    for raw in ["unknown", "gemini", "opencode", "qoder", "grokbuild"] {
        let err = AppType::from_str(raw).unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("可选值") || msg.contains("Allowed"), "{msg}");
        assert!(msg.contains(raw), "{msg}");
    }
}
