//! 代理契约里的凭据和模型别名（仅 Claude Code 与 Codex）。
use super::*;
use serde_json::Map;
use std::path::Path;

/// 启动、退出、重写路由按这个顺序处理各应用。
#[test]
fn route_mode_apps_include_claude_and_codex() {
    assert_eq!(
        route_mode_apps().collect::<Vec<_>>(),
        [AppType::Claude, AppType::Codex]
    );
}

fn assert_env_str(env: &Map<String, Value>, key: &str, expected: Option<&str>) {
    assert_eq!(env.get(key).and_then(Value::as_str), expected, "{key}");
}

fn stack_member(id: &str, env: Value) -> Provider {
    Provider::with_id(id.to_string(), id.to_string(), json!({ "env": env }), None)
}

/// Stack 模式下的契约独有字段：`route` 是默认那家，`others` 是其余发布模型的成员。
fn stack_exclusive(route: &Provider, others: &[&Provider]) -> Map<String, Value> {
    let stack: Vec<StackModel> = std::iter::once(route)
        .chain(others.iter().copied())
        .flat_map(|provider| stack::claude_models(&provider.id, provider))
        .collect();
    let default = stack.first().cloned();
    let (projection, contract) = claude_contract(
        route,
        "http://127.0.0.1:15721",
        &stack,
        default.as_ref(),
        others,
    );
    assert_eq!(contract.exclusive, projection.exclusive);
    projection.exclusive
}

#[test]
fn stack_turns_off_a_feature_when_any_member_needs_it_off() {
    let route = stack_member("kimi", json!({ "ANTHROPIC_MODEL": "kimi-k3" }));
    let atlas = stack_member(
        "atlas",
        json!({
            "ANTHROPIC_MODEL": "sonnet-5",
            "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS": "1",
            "CLAUDE_CODE_AUTO_MODE_SERVER": "0",
            "CLAUDE_CODE_EXTRA_BODY": "{\"x\":1}",
            "CLAUDE_CODE_DISABLE_THINKING": "1"
        }),
    );
    let exclusive = stack_exclusive(&route, &[&atlas]);

    assert_env_str(
        &exclusive,
        "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
        Some("1"),
    );
    assert_env_str(&exclusive, "CLAUDE_CODE_AUTO_MODE_SERVER", Some("0"));
    // 请求体附加、关思考只跟默认那家，不并进来。
    assert_env_str(&exclusive, "CLAUDE_CODE_EXTRA_BODY", None);
    assert_env_str(&exclusive, "CLAUDE_CODE_DISABLE_THINKING", None);
}

#[test]
fn stack_does_not_take_a_member_switch_that_keeps_the_feature_on() {
    let route = stack_member("kimi", json!({ "ANTHROPIC_MODEL": "kimi-k3" }));
    let other = stack_member(
        "other",
        json!({
            "ANTHROPIC_MODEL": "m",
            "CLAUDE_CODE_AUTO_MODE_SERVER": "1",
            "CLAUDE_CODE_DISABLE_ARTIFACT": "0"
        }),
    );
    let exclusive = stack_exclusive(&route, &[&other]);

    assert_env_str(&exclusive, "CLAUDE_CODE_AUTO_MODE_SERVER", None);
    assert_env_str(&exclusive, "CLAUDE_CODE_DISABLE_ARTIFACT", None);
}

#[test]
fn stack_keeps_a_feature_on_only_when_every_member_turns_it_on() {
    let route = stack_member(
        "eflow",
        json!({ "ANTHROPIC_MODEL": "m-1", "ENABLE_TOOL_SEARCH": "true" }),
    );
    let with = stack_member(
        "with",
        json!({ "ANTHROPIC_MODEL": "m-2", "ENABLE_TOOL_SEARCH": "1" }),
    );
    let without = stack_member("without", json!({ "ANTHROPIC_MODEL": "m-3" }));

    assert_env_str(
        &stack_exclusive(&route, &[&with]),
        "ENABLE_TOOL_SEARCH",
        Some("true"),
    );
    assert_env_str(
        &stack_exclusive(&route, &[&with, &without]),
        "ENABLE_TOOL_SEARCH",
        None,
    );
}

#[test]
fn route_mode_keeps_only_the_route_switches() {
    let route = stack_member(
        "eflow",
        json!({ "ANTHROPIC_MODEL": "m-1", "ENABLE_TOOL_SEARCH": "true" }),
    );
    let other = stack_member(
        "atlas",
        json!({
            "ANTHROPIC_MODEL": "m-2",
            "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS": "1"
        }),
    );
    // 没有发布 Stack 模型（路由模式）时契约和原来一样，不看别家。
    let (projection, _) = claude_contract(&route, "http://127.0.0.1:15721", &[], None, &[&other]);
    assert_env_str(&projection.exclusive, "ENABLE_TOOL_SEARCH", Some("true"));
    assert_env_str(
        &projection.exclusive,
        "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
        None,
    );
}

/// 以 `live` 为底写入 `provider` 的代理契约，和进入代理时的补丁相同。
fn takeover(live: &Value, provider: &Provider) -> Value {
    let (projection, _) = claude_contract(provider, "http://127.0.0.1:15721", &[], None, &[]);
    let mut doc = live.clone();
    direct_patch(None, &projection)
        .apply_to(Path::new("settings.json"), &mut doc)
        .expect("apply proxy contract");
    doc
}

#[test]
fn normal_claude_takeover_without_token_keeps_auth_token_fallback() {
    let mut live_config = json!({
        "env": {
            "ANTHROPIC_BASE_URL": "https://api.example.com",
            "ANTHROPIC_MODEL": "claude-haiku-4.5"
        }
    });

    let plain = Provider::with_id(
        "plain".to_string(),
        "Plain".to_string(),
        live_config.clone(),
        None,
    );
    live_config = takeover(&live_config, &plain);

    assert_eq!(
        live_config
            .get("env")
            .and_then(|env| env.get("ANTHROPIC_AUTH_TOKEN"))
            .and_then(|value| value.as_str()),
        Some(PROXY_TOKEN_PLACEHOLDER)
    );
    assert!(
        live_config
            .get("env")
            .and_then(|env| env.get("ANTHROPIC_API_KEY"))
            .is_none(),
        "providers should retain the auth token fallback behavior"
    );
}

#[test]
fn normal_claude_takeover_keeps_api_key_rows_off_the_local_hop() {
    let provider = Provider::with_id(
        "api-key-provider".to_string(),
        "API Key Provider".to_string(),
        json!({
            "env": {
                "ANTHROPIC_BASE_URL": "https://api.example.com",
                "ANTHROPIC_API_KEY": "sk-go"
            }
        }),
        None,
    );
    let mut live_config = json!({
        "env": {
            "ANTHROPIC_BASE_URL": "https://stale.example.com",
            "ANTHROPIC_API_KEY": "stale-key"
        }
    });
    live_config = takeover(&live_config, &provider);

    let env = live_config
        .get("env")
        .and_then(|value| value.as_object())
        .expect("env should exist");
    assert_env_str(env, "ANTHROPIC_AUTH_TOKEN", Some(PROXY_TOKEN_PLACEHOLDER));
    assert_env_str(env, "ANTHROPIC_API_KEY", None);
}
