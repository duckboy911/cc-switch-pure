import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

import App from "@/App";
import type { Provider, TargetAgentSnapshot } from "@/types/provider";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

function makeRelayProvider(
  overrides: Partial<{
    id: string;
    name: string;
    base_url: string;
    api_key: string;
    auth_field: "anthropic_auth_token" | "anthropic_api_key";
    model: string;
    sonnet_model: string;
    opus_model: string;
    haiku_model: string;
    small_fast_model: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "prov-1",
    name: overrides.name ?? "主力中转站",
    spec: {
      target_agent: "claude_code",
      settings: {
        mode: "third_party_relay",
        base_url: overrides.base_url ?? "https://relay-a.example.com",
        api_key: overrides.api_key ?? "sk-ant-secret-active-9988",
        auth_field: overrides.auth_field ?? "anthropic_auth_token",
        models: {
          model: overrides.model,
          sonnet_model: overrides.sonnet_model,
          opus_model: overrides.opus_model,
          haiku_model: overrides.haiku_model,
          small_fast_model: overrides.small_fast_model,
        },
      },
    },
  };
}

function makeSnapshot(
  providers: Provider[],
  activeProviderId: string | null = null,
): TargetAgentSnapshot {
  return {
    target_agent: "claude_code",
    live_config_path: "/home/dev/.claude/settings.json",
    active_provider_id: activeProviderId,
    providers,
  };
}

describe("CC Switch Pure — Claude Code 第三方中转流程", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("renders Chinese empty state, Claude Code tab, and Live Config path when no Providers exist", async () => {
    mockedInvoke.mockResolvedValueOnce(makeSnapshot([], null));

    render(<App />);

    expect(await screen.findByText("尚未添加 Claude Code Provider")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Claude Code" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText(/\/home\/dev\/\.claude\/settings\.json/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "添加第一个 Provider" })).toBeInTheDocument();

    expect(mockedInvoke).toHaveBeenCalledWith("get_target_agent_snapshot", {
      targetAgent: "claude_code",
    });
  });

  it("displays Provider cards with masked API keys and Active Provider badge without exposing plaintext keys", async () => {
    const providerA = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站",
      base_url: "https://relay-a.example.com",
      api_key: "sk-ant-secret-active-9988",
      auth_field: "anthropic_auth_token",
      model: "claude-sonnet-4-5",
    });
    const providerB = makeRelayProvider({
      id: "prov-b",
      name: "备用中转站",
      base_url: "https://relay-b.example.com",
      api_key: "sk-ant-secret-backup-1122",
      auth_field: "anthropic_api_key",
      opus_model: "claude-opus-4-1",
    });

    mockedInvoke.mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-a"));

    render(<App />);

    expect(await screen.findByText("主力中转站")).toBeInTheDocument();
    expect(screen.getByText("备用中转站")).toBeInTheDocument();
    expect(screen.getByText("当前生效")).toBeInTheDocument();

    // Masked hints are visible, plaintext API keys are never rendered in the DOM.
    expect(screen.getByText("sk-a••••9988")).toBeInTheDocument();
    expect(screen.getByText("sk-a••••1122")).toBeInTheDocument();
    expect(screen.queryByText(/sk-ant-secret-active-9988/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sk-ant-secret-backup-1122/)).not.toBeInTheDocument();

    const activeCard = screen.getByTestId("provider-card-prov-a");
    expect(within(activeCard).getByText("已生效")).toBeInTheDocument();
    expect(within(activeCard).queryByRole("button", { name: "切换" })).not.toBeInTheDocument();

    const inactiveCard = screen.getByTestId("provider-card-prov-b");
    expect(within(inactiveCard).getByRole("button", { name: "切换" })).toBeEnabled();
  });

  it("validates Add modal inputs in Simplified Chinese and toggles API key visibility", async () => {
    const user = userEvent.setup();
    mockedInvoke.mockResolvedValueOnce(makeSnapshot([], null));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("button", { name: "添加 Provider" }));

    const dialog = screen.getByRole("dialog", { name: "添加 Claude Code Provider" });
    const apiKeyInput = within(dialog).getByLabelText("API 密钥");
    expect(apiKeyInput).toHaveAttribute("type", "password");

    await user.click(within(dialog).getByRole("button", { name: "显示 API 密钥" }));
    expect(apiKeyInput).toHaveAttribute("type", "text");

    await user.click(within(dialog).getByRole("button", { name: "隐藏 API 密钥" }));
    expect(apiKeyInput).toHaveAttribute("type", "password");

    // Submit empty form -> validation errors shown, add_provider not invoked.
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(within(dialog).getByText("请输入 Provider 名称")).toBeInTheDocument();
    expect(within(dialog).getByText("请输入有效的 HTTP(S) 接口地址")).toBeInTheDocument();
    expect(within(dialog).getByText("请输入 API 密钥")).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);

    // Invalid protocol URL -> still rejected client-side.
    await user.type(within(dialog).getByLabelText("名称"), "测试中转");
    await user.type(within(dialog).getByLabelText("接口地址 (Base URL)"), "ftp://bad.example.com");
    await user.type(apiKeyInput, "sk-test-valid-key");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(within(dialog).getByText("请输入有效的 HTTP(S) 接口地址")).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
  });

  it("adds a Claude Code third-party relay Provider with tiered models and refreshes the list", async () => {
    const user = userEvent.setup();
    const createdProvider = makeRelayProvider({
      id: "prov-new",
      name: "高速中转站",
      base_url: "https://fast.relay.example.com/v1",
      api_key: "sk-fast-relay-778899",
      auth_field: "anthropic_api_key",
      model: "claude-sonnet-4-5",
      sonnet_model: "claude-sonnet-tier",
      opus_model: "claude-opus-tier",
      haiku_model: "claude-haiku-tier",
      small_fast_model: "claude-fast-tier",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([], null))
      .mockResolvedValueOnce(makeSnapshot([createdProvider], null));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("button", { name: "添加第一个 Provider" }));
    const dialog = screen.getByRole("dialog", { name: "添加 Claude Code Provider" });

    await user.type(within(dialog).getByLabelText("名称"), "  高速中转站  ");
    await user.type(
      within(dialog).getByLabelText("接口地址 (Base URL)"),
      "https://fast.relay.example.com/v1",
    );
    await user.type(within(dialog).getByLabelText("API 密钥"), "sk-fast-relay-778899");
    await user.selectOptions(within(dialog).getByLabelText("鉴权字段"), "anthropic_api_key");
    await user.type(within(dialog).getByLabelText("主模型 (ANTHROPIC_MODEL)"), "claude-sonnet-4-5");
    await user.type(
      within(dialog).getByLabelText("Sonnet 模型 (ANTHROPIC_DEFAULT_SONNET_MODEL)"),
      "claude-sonnet-tier",
    );
    await user.type(
      within(dialog).getByLabelText("Opus 模型 (ANTHROPIC_DEFAULT_OPUS_MODEL)"),
      "claude-opus-tier",
    );
    await user.type(
      within(dialog).getByLabelText("Haiku 模型 (ANTHROPIC_DEFAULT_HAIKU_MODEL)"),
      "claude-haiku-tier",
    );
    await user.type(
      within(dialog).getByLabelText("轻量快速模型 (ANTHROPIC_SMALL_FAST_MODEL)"),
      "claude-fast-tier",
    );

    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "add_provider", {
      input: {
        name: "高速中转站",
        spec: {
          target_agent: "claude_code",
          settings: {
            mode: "third_party_relay",
            base_url: "https://fast.relay.example.com/v1",
            api_key: "sk-fast-relay-778899",
            auth_field: "anthropic_api_key",
            models: {
              model: "claude-sonnet-4-5",
              sonnet_model: "claude-sonnet-tier",
              opus_model: "claude-opus-tier",
              haiku_model: "claude-haiku-tier",
              small_fast_model: "claude-fast-tier",
            },
          },
        },
      },
    });

    expect(await screen.findByText("高速中转站")).toBeInTheDocument();
    expect(screen.getByText("sk-f••••8899")).toBeInTheDocument();
  });

  it("performs one-click Switch and updates the Active Provider indicator", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站",
      base_url: "https://a.example.com",
    });
    const providerB = makeRelayProvider({
      id: "prov-b",
      name: "备用中转站",
      base_url: "https://b.example.com",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-a"))
      .mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-b"));

    render(<App />);
    await screen.findByText("备用中转站");

    const cardB = screen.getByTestId("provider-card-prov-b");
    await user.click(within(cardB).getByRole("button", { name: "切换" }));

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "switch_provider", {
      targetAgent: "claude_code",
      providerId: "prov-b",
    });

    await waitFor(() => {
      expect(within(screen.getByTestId("provider-card-prov-b")).getByText("当前生效")).toBeInTheDocument();
    });
    expect(within(screen.getByTestId("provider-card-prov-a")).getByRole("button", { name: "切换" })).toBeEnabled();
    expect(screen.getByText("已切换至「备用中转站」")).toBeInTheDocument();
  });

  it("surfaces backend Live Config errors clearly without altering Active Provider state", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({ id: "prov-a", name: "中转站 A" });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA], null))
      .mockRejectedValueOnce(
        "实时配置文件语法错误（/home/dev/.claude/settings.json 第 2 行第 5 列），已中止写入以保护原文件",
      );

    render(<App />);
    await screen.findByText("中转站 A");

    await user.click(screen.getByRole("button", { name: "切换" }));

    expect(
      await screen.findByText(/实时配置文件语法错误.*已中止写入以保护原文件/),
    ).toBeInTheDocument();
    expect(screen.queryByText("当前生效")).not.toBeInTheDocument();
  });
});
