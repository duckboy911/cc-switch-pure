use std::str::FromStr;

use cc_switch_pure_lib::AppType;

#[test]
fn parse_known_apps_case_insensitive_and_trim() {
    assert!(matches!(AppType::from_str("claude"), Ok(AppType::Claude)));
    assert!(matches!(AppType::from_str("codex"), Ok(AppType::Codex)));
    assert!(matches!(AppType::from_str("pi"), Ok(AppType::Pi)));
    assert!(matches!(AppType::from_str("dsh"), Ok(AppType::Dsh)));
    assert!(matches!(
        AppType::from_str("deepseek-harness"),
        Ok(AppType::Dsh)
    ));
    assert!(matches!(AppType::from_str("zcode"), Ok(AppType::ZCode)));
    assert!(matches!(AppType::from_str("z-code"), Ok(AppType::ZCode)));
    assert!(matches!(AppType::from_str("z_code"), Ok(AppType::ZCode)));
    assert!(matches!(
        AppType::from_str(" ClAuDe \n"),
        Ok(AppType::Claude)
    ));
    assert!(matches!(AppType::from_str("\tcoDeX\t"), Ok(AppType::Codex)));
    assert!(matches!(AppType::from_str(" PI "), Ok(AppType::Pi)));
    assert!(matches!(AppType::from_str(" DSH "), Ok(AppType::Dsh)));
    assert!(matches!(AppType::from_str(" ZCode "), Ok(AppType::ZCode)));
}

#[test]
fn parse_unknown_or_stripped_app_returns_localized_error_message() {
    for raw in ["unknown", "gemini", "opencode", "qoder", "grokbuild", "omp"] {
        let err = AppType::from_str(raw).unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("可选值") || msg.contains("Allowed"), "{msg}");
        assert!(msg.contains(raw), "{msg}");
    }
}
