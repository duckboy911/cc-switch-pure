import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

import App from "@/App";
import type { ConfigDrift, Provider, TargetAgentSnapshot } from "@/types/provider";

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

function makeOfficialProvider(
  overrides: Partial<{
    id: string;
    name: string;
    api_key: string;
    model: string;
    sonnet_model: string;
    opus_model: string;
    haiku_model: string;
    small_fast_model: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "prov-official",
    name: overrides.name ?? "Anthropic 官方",
    spec: {
      target_agent: "claude_code",
      settings: {
        mode: "official_api_key",
        api_key: overrides.api_key ?? "sk-ant-api03-official-5566",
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
  configDrift: ConfigDrift | null = null,
): TargetAgentSnapshot {
  return {
    target_agent: "claude_code",
    live_config_path: "/home/dev/.claude/settings.json",
    active_provider_id: activeProviderId,
    providers,
    config_drift: configDrift,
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

describe("CC Switch Pure — Provider 生命周期与 Claude Code 官方 API Key 模式", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("switches Add modal to Official API Key mode, hides relay fields, validates, and creates an official Provider", async () => {
    const user = userEvent.setup();
    const createdOfficial = makeOfficialProvider({
      id: "prov-off-1",
      name: "Anthropic 官方",
      api_key: "sk-ant-api03-official-5566",
      model: "claude-sonnet-4-5",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([], null))
      .mockResolvedValueOnce(makeSnapshot([createdOfficial], null));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("button", { name: "添加 Provider" }));
    const dialog = screen.getByRole("dialog", { name: "添加 Claude Code Provider" });

    expect(within(dialog).getByRole("radio", { name: "第三方中转" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(dialog).getByLabelText("接口地址 (Base URL)")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("鉴权字段")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "官方 API Key" }));
    expect(within(dialog).getByRole("radio", { name: "官方 API Key" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(dialog).queryByLabelText("接口地址 (Base URL)")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("鉴权字段")).not.toBeInTheDocument();

    // Official mode only requires name and API key (no Base URL validation error).
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(within(dialog).getByText("请输入 Provider 名称")).toBeInTheDocument();
    expect(within(dialog).getByText("请输入 API 密钥")).toBeInTheDocument();
    expect(within(dialog).queryByText("请输入有效的 HTTP(S) 接口地址")).not.toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);

    const apiKeyInput = within(dialog).getByLabelText("API 密钥");
    expect(apiKeyInput).toHaveAttribute("type", "password");
    await user.click(within(dialog).getByRole("button", { name: "显示 API 密钥" }));
    expect(apiKeyInput).toHaveAttribute("type", "text");
    await user.click(within(dialog).getByRole("button", { name: "隐藏 API 密钥" }));
    expect(apiKeyInput).toHaveAttribute("type", "password");

    await user.type(within(dialog).getByLabelText("名称"), "  Anthropic 官方  ");
    await user.type(apiKeyInput, "sk-ant-api03-official-5566");
    await user.type(within(dialog).getByLabelText("主模型 (ANTHROPIC_MODEL)"), "claude-sonnet-4-5");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "add_provider", {
      input: {
        name: "Anthropic 官方",
        spec: {
          target_agent: "claude_code",
          settings: {
            mode: "official_api_key",
            api_key: "sk-ant-api03-official-5566",
            models: {
              model: "claude-sonnet-4-5",
            },
          },
        },
      },
    });

    const card = await screen.findByTestId("provider-card-prov-off-1");
    expect(within(card).getByText("Anthropic 官方")).toBeInTheDocument();
    expect(within(card).getByText("官方 API Key")).toBeInTheDocument();
    expect(within(card).getByText("Anthropic 官方接口（默认）")).toBeInTheDocument();
    expect(within(card).getByText("sk-a••••5566")).toBeInTheDocument();
    expect(screen.queryByText(/sk-ant-api03-official-5566/)).not.toBeInTheDocument();
  });

  it("edits an inactive Provider including mode change and API key show/hide toggle", async () => {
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
      api_key: "sk-old-backup-1122",
      auth_field: "anthropic_api_key",
      model: "claude-sonnet-4-5",
    });
    const updatedB = makeOfficialProvider({
      id: "prov-b",
      name: "官方直连",
      api_key: "sk-ant-api03-updated-8899",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-a"))
      .mockResolvedValueOnce(makeSnapshot([providerA, updatedB], "prov-a"));

    render(<App />);
    await screen.findByText("备用中转站");

    const cardB = screen.getByTestId("provider-card-prov-b");
    await user.click(within(cardB).getByRole("button", { name: "编辑" }));

    const dialog = screen.getByRole("dialog", { name: "编辑 Claude Code Provider" });
    expect(within(dialog).getByLabelText("名称")).toHaveValue("备用中转站");
    expect(within(dialog).getByLabelText("接口地址 (Base URL)")).toHaveValue(
      "https://b.example.com",
    );
    expect(within(dialog).getByLabelText("鉴权字段")).toHaveValue("anthropic_api_key");

    const apiKeyInput = within(dialog).getByLabelText("API 密钥");
    expect(apiKeyInput).toHaveAttribute("type", "password");
    expect(apiKeyInput).toHaveValue("sk-old-backup-1122");
    await user.click(within(dialog).getByRole("button", { name: "显示 API 密钥" }));
    expect(apiKeyInput).toHaveAttribute("type", "text");

    await user.click(within(dialog).getByRole("radio", { name: "官方 API Key" }));
    expect(within(dialog).queryByLabelText("接口地址 (Base URL)")).not.toBeInTheDocument();

    const nameInput = within(dialog).getByLabelText("名称");
    await user.clear(nameInput);
    await user.type(nameInput, "官方直连");
    await user.clear(apiKeyInput);
    await user.type(apiKeyInput, "sk-ant-api03-updated-8899");
    const modelInput = within(dialog).getByLabelText("主模型 (ANTHROPIC_MODEL)");
    await user.clear(modelInput);

    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "update_provider", {
      input: {
        id: "prov-b",
        name: "官方直连",
        spec: {
          target_agent: "claude_code",
          settings: {
            mode: "official_api_key",
            api_key: "sk-ant-api03-updated-8899",
            models: {},
          },
        },
      },
    });

    const refreshedCardB = screen.getByTestId("provider-card-prov-b");
    expect(within(refreshedCardB).getByText("官方直连")).toBeInTheDocument();
    expect(within(refreshedCardB).getByText("官方 API Key")).toBeInTheDocument();
    expect(within(refreshedCardB).getByText("sk-a••••8899")).toBeInTheDocument();
    expect(within(screen.getByTestId("provider-card-prov-a")).getByText("当前生效")).toBeInTheDocument();
  });

  it("edits the Active Provider and keeps modal open with error if Live Config write fails", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站",
      base_url: "https://a.example.com",
      api_key: "sk-relay-orig-9988",
    });
    const updatedA = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站 v2",
      base_url: "https://a.example.com",
      api_key: "sk-relay-orig-9988",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA], "prov-a"))
      .mockRejectedValueOnce(
        "实时配置文件语法错误（/home/dev/.claude/settings.json 第 1 行第 3 列），已中止写入以保护原文件",
      )
      .mockResolvedValueOnce(makeSnapshot([updatedA], "prov-a"));

    render(<App />);
    await screen.findByText("主力中转站");

    const cardA = screen.getByTestId("provider-card-prov-a");
    await user.click(within(cardA).getByRole("button", { name: "编辑" }));

    const dialog = screen.getByRole("dialog", { name: "编辑 Claude Code Provider" });
    expect(within(dialog).getByText(/立即更新实时配置/)).toBeInTheDocument();

    const nameInput = within(dialog).getByLabelText("名称");
    await user.clear(nameInput);
    await user.type(nameInput, "主力中转站 v2");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    // Backend Live Config write failure keeps dialog open and surfaces error without diverging UI state.
    expect(
      await within(dialog).findByText(/实时配置文件语法错误.*已中止写入以保护原文件/),
    ).toBeInTheDocument();
    expect(within(cardA).getByText("主力中转站")).toBeInTheDocument();

    // Retrying after user fixes Live Config succeeds and updates Active Provider.
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(within(screen.getByTestId("provider-card-prov-a")).getByText("主力中转站 v2")).toBeInTheDocument();
    expect(
      screen.getByText("已更新当前生效 Provider「主力中转站 v2」并重新写入实时配置"),
    ).toBeInTheDocument();
  });

  it("duplicates a Provider into a distinct editable inactive copy without changing Active Provider", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站",
      base_url: "https://a.example.com",
    });
    const copyA = makeRelayProvider({
      id: "prov-a-copy",
      name: "主力中转站 (副本)",
      base_url: "https://a.example.com",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA], "prov-a"))
      .mockResolvedValueOnce(makeSnapshot([providerA, copyA], "prov-a"));

    render(<App />);
    await screen.findByText("主力中转站");

    const cardA = screen.getByTestId("provider-card-prov-a");
    await user.click(within(cardA).getByRole("button", { name: "复制" }));

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "duplicate_provider", {
      targetAgent: "claude_code",
      providerId: "prov-a",
    });

    const copyCard = await screen.findByTestId("provider-card-prov-a-copy");
    expect(within(copyCard).getByText("主力中转站 (副本)")).toBeInTheDocument();
    expect(within(copyCard).getByRole("button", { name: "切换" })).toBeEnabled();
    expect(within(copyCard).getByRole("button", { name: "编辑" })).toBeEnabled();
    expect(within(screen.getByTestId("provider-card-prov-a")).getByText("当前生效")).toBeInTheDocument();
    expect(screen.getByText("已复制 Provider「主力中转站 (副本)」")).toBeInTheDocument();
  });

  it("deletes an inactive Provider only after UI confirmation", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({ id: "prov-a", name: "主力中转站" });
    const providerB = makeRelayProvider({ id: "prov-b", name: "备用中转站" });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-a"))
      .mockResolvedValueOnce(makeSnapshot([providerA], "prov-a"));

    render(<App />);
    await screen.findByText("备用中转站");

    // Clicking delete opens confirmation dialog; canceling leaves Provider untouched.
    const cardB = screen.getByTestId("provider-card-prov-b");
    await user.click(within(cardB).getByRole("button", { name: "删除" }));

    const confirmDialog = screen.getByRole("dialog", { name: "确认删除 Provider" });
    expect(within(confirmDialog).getByText(/备用中转站/)).toBeInTheDocument();

    await user.click(within(confirmDialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(screen.getByText("备用中转站")).toBeInTheDocument();

    // Confirming deletion invokes delete_provider and removes the card.
    await user.click(within(cardB).getByRole("button", { name: "删除" }));
    const confirmDialogAgain = screen.getByRole("dialog", { name: "确认删除 Provider" });
    await user.click(within(confirmDialogAgain).getByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "delete_provider", {
      targetAgent: "claude_code",
      providerId: "prov-b",
    });
    expect(screen.queryByTestId("provider-card-prov-b")).not.toBeInTheDocument();
    expect(screen.getByText("已删除 Provider「备用中转站」")).toBeInTheDocument();
  });

  it("blocks deleting the Active Provider in the UI and instructs the user to Switch first", async () => {
    const user = userEvent.setup();
    const providerA = makeRelayProvider({ id: "prov-a", name: "主力中转站" });
    const providerB = makeRelayProvider({ id: "prov-b", name: "备用中转站" });

    mockedInvoke.mockResolvedValueOnce(makeSnapshot([providerA, providerB], "prov-a"));

    render(<App />);
    await screen.findByText("主力中转站");

    const cardA = screen.getByTestId("provider-card-prov-a");
    const deleteButton = within(cardA).getByRole("button", { name: "删除" });
    expect(deleteButton).toHaveAttribute("aria-disabled", "true");

    await user.click(deleteButton);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除"),
    ).toBeInTheDocument();
  });
});

function makeCodexRelayProvider(
  overrides: Partial<{
    id: string;
    name: string;
    base_url: string;
    api_key: string;
    wire_api: string;
    model: string;
    model_reasoning_effort: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "codex-relay-1",
    name: overrides.name ?? "主力 Codex 中转",
    spec: {
      target_agent: "codex",
      settings: {
        mode: "third_party_relay",
        base_url: overrides.base_url ?? "https://codex-relay.example.com/v1",
        api_key: overrides.api_key ?? "sk-codex-secret-relay-8899",
        wire_api: overrides.wire_api ?? "responses",
        model: overrides.model,
        model_reasoning_effort: overrides.model_reasoning_effort,
      },
    },
  };
}

function makeCodexOfficialProvider(
  overrides: Partial<{
    id: string;
    name: string;
    api_key: string;
    model: string;
    model_reasoning_effort: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "codex-off-1",
    name: overrides.name ?? "OpenAI 官方",
    spec: {
      target_agent: "codex",
      settings: {
        mode: "official_api_key",
        api_key: overrides.api_key ?? "sk-openai-official-3344",
        model: overrides.model,
        model_reasoning_effort: overrides.model_reasoning_effort,
      },
    },
  };
}

function makeCodexSnapshot(
  providers: Provider[],
  activeProviderId: string | null = null,
  configDrift: ConfigDrift | null = null,
): TargetAgentSnapshot {
  return {
    target_agent: "codex",
    live_config_path: "/home/dev/.codex/config.toml",
    active_provider_id: activeProviderId,
    providers,
    config_drift: configDrift,
  };
}

describe("CC Switch Pure — Codex 目标代理与标签页隔离", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("switches between Claude Code and Codex tabs with completely separate Provider lists and Active Providers", async () => {
    const user = userEvent.setup();
    const claudeProvider = makeRelayProvider({
      id: "claude-1",
      name: "Claude 主力中转",
    });
    const codexProvider = makeCodexRelayProvider({
      id: "codex-1",
      name: "Codex 专属中转",
      model: "gpt-5.4",
      model_reasoning_effort: "high",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([claudeProvider], "claude-1"))
      .mockResolvedValueOnce(makeCodexSnapshot([codexProvider], "codex-1"))
      .mockResolvedValueOnce(makeSnapshot([claudeProvider], "claude-1"));

    render(<App />);
    expect(await screen.findByText("Claude 主力中转")).toBeInTheDocument();

    const claudeTab = screen.getByRole("tab", { name: "Claude Code" });
    const codexTab = screen.getByRole("tab", { name: "Codex" });
    expect(claudeTab).toHaveAttribute("aria-selected", "true");
    expect(codexTab).toHaveAttribute("aria-selected", "false");

    await user.click(codexTab);

    expect(await screen.findByText("Codex 专属中转")).toBeInTheDocument();
    expect(codexTab).toHaveAttribute("aria-selected", "true");
    expect(claudeTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText(/\/home\/dev\/\.codex\/config\.toml/)).toBeInTheDocument();
    expect(screen.queryByText("Claude 主力中转")).not.toBeInTheDocument();
    expect(screen.getByText("sk-c••••8899")).toBeInTheDocument();
    expect(screen.queryByText(/sk-codex-secret-relay-8899/)).not.toBeInTheDocument();
    expect(screen.getByText("experimental_bearer_token")).toBeInTheDocument();
    expect(screen.getByText("wire_api: responses")).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "get_target_agent_snapshot", {
      targetAgent: "codex",
    });

    // Switch back to Claude Code tab and confirm independent snapshot reload.
    await user.click(claudeTab);
    expect(await screen.findByText("Claude 主力中转")).toBeInTheDocument();
    expect(screen.queryByText("Codex 专属中转")).not.toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenNthCalledWith(3, "get_target_agent_snapshot", {
      targetAgent: "claude_code",
    });
  });

  it("validates and adds Codex Third-Party Relay and Official API Key Providers with distinct form fields", async () => {
    const user = userEvent.setup();
    const createdRelay = makeCodexRelayProvider({
      id: "codex-new-relay",
      name: "高速 Codex 中转",
      base_url: "https://fast-codex.example.com/v1",
      api_key: "sk-codex-fast-7788",
      wire_api: "responses",
      model: "gpt-5.4",
      model_reasoning_effort: "high",
    });
    const createdOfficial = makeCodexOfficialProvider({
      id: "codex-new-off",
      name: "OpenAI 官方",
      api_key: "sk-openai-official-3344",
      model: "o3",
      model_reasoning_effort: "medium",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([], null))
      .mockResolvedValueOnce(makeCodexSnapshot([], null))
      .mockResolvedValueOnce(makeCodexSnapshot([createdRelay], null))
      .mockResolvedValueOnce(makeCodexSnapshot([createdRelay, createdOfficial], null));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("tab", { name: "Codex" }));
    expect(await screen.findByText("尚未添加 Codex Provider")).toBeInTheDocument();

    // Step 1: Add Codex Third-Party Relay Provider.
    await user.click(screen.getByRole("button", { name: "添加第一个 Provider" }));
    const relayDialog = screen.getByRole("dialog", { name: "添加 Codex Provider" });

    expect(within(relayDialog).getByRole("radio", { name: "第三方中转" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(relayDialog).getByLabelText("协议类型 (wire_api)")).toHaveValue("responses");

    const relayKeyInput = within(relayDialog).getByLabelText("API 密钥");
    expect(relayKeyInput).toHaveAttribute("type", "password");
    await user.click(within(relayDialog).getByRole("button", { name: "显示 API 密钥" }));
    expect(relayKeyInput).toHaveAttribute("type", "text");
    await user.click(within(relayDialog).getByRole("button", { name: "隐藏 API 密钥" }));
    expect(relayKeyInput).toHaveAttribute("type", "password");

    // Empty submit fails client-side validation.
    await user.click(within(relayDialog).getByRole("button", { name: "保存" }));
    expect(within(relayDialog).getByText("请输入 Provider 名称")).toBeInTheDocument();
    expect(within(relayDialog).getByText("请输入有效的 HTTP(S) 接口地址")).toBeInTheDocument();
    expect(within(relayDialog).getByText("请输入 API 密钥")).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(2);

    await user.type(within(relayDialog).getByLabelText("名称"), "  高速 Codex 中转  ");
    await user.type(
      within(relayDialog).getByLabelText("接口地址 (Base URL)"),
      "https://fast-codex.example.com/v1",
    );
    await user.type(relayKeyInput, "sk-codex-fast-7788");
    await user.type(within(relayDialog).getByLabelText("模型 (model)"), "gpt-5.4");
    await user.selectOptions(
      within(relayDialog).getByLabelText("推理强度 (model_reasoning_effort)"),
      "high",
    );
    await user.click(within(relayDialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(3, "add_provider", {
      input: {
        name: "高速 Codex 中转",
        spec: {
          target_agent: "codex",
          settings: {
            mode: "third_party_relay",
            base_url: "https://fast-codex.example.com/v1",
            api_key: "sk-codex-fast-7788",
            wire_api: "responses",
            model: "gpt-5.4",
            model_reasoning_effort: "high",
          },
        },
      },
    });

    // Step 2: Add Codex Official API Key Provider (hides Base URL and wire_api).
    await user.click(screen.getByRole("button", { name: "添加 Provider" }));
    const offDialog = screen.getByRole("dialog", { name: "添加 Codex Provider" });
    await user.click(within(offDialog).getByRole("radio", { name: "官方 API Key" }));

    expect(within(offDialog).queryByLabelText("接口地址 (Base URL)")).not.toBeInTheDocument();
    expect(within(offDialog).queryByLabelText("协议类型 (wire_api)")).not.toBeInTheDocument();

    await user.click(within(offDialog).getByRole("button", { name: "保存" }));
    expect(within(offDialog).getByText("请输入 Provider 名称")).toBeInTheDocument();
    expect(within(offDialog).getByText("请输入 API 密钥")).toBeInTheDocument();
    expect(within(offDialog).queryByText("请输入有效的 HTTP(S) 接口地址")).not.toBeInTheDocument();

    await user.type(within(offDialog).getByLabelText("名称"), "OpenAI 官方");
    await user.type(within(offDialog).getByLabelText("API 密钥"), "sk-openai-official-3344");
    await user.type(within(offDialog).getByLabelText("模型 (model)"), "o3");
    await user.selectOptions(
      within(offDialog).getByLabelText("推理强度 (model_reasoning_effort)"),
      "medium",
    );
    await user.click(within(offDialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(4, "add_provider", {
      input: {
        name: "OpenAI 官方",
        spec: {
          target_agent: "codex",
          settings: {
            mode: "official_api_key",
            api_key: "sk-openai-official-3344",
            model: "o3",
            model_reasoning_effort: "medium",
          },
        },
      },
    });

    const offCard = await screen.findByTestId("provider-card-codex-new-off");
    expect(within(offCard).getByText("官方 API Key")).toBeInTheDocument();
    expect(within(offCard).getByText("OpenAI 官方接口（内置 openai）")).toBeInTheDocument();
    expect(within(offCard).getByText("OPENAI_API_KEY (auth.json)")).toBeInTheDocument();
    expect(within(offCard).getByText("sk-o••••3344")).toBeInTheDocument();
  });

  it("supports Codex Switch, Active Edit re-apply, Duplicate, Delete with Active guard, and TOML error reporting", async () => {
    const user = userEvent.setup();
    const relayA = makeCodexRelayProvider({
      id: "codex-a",
      name: "中转 A",
      base_url: "https://a.codex.example.com/v1",
      api_key: "sk-codex-a-1111",
      wire_api: "chat",
      model: "gpt-5.4",
    });
    const officialB = makeCodexOfficialProvider({
      id: "codex-b",
      name: "官方 B",
      api_key: "sk-openai-b-2222",
      model: "o3",
    });
    const editedB = makeCodexOfficialProvider({
      id: "codex-b",
      name: "官方 B v2",
      api_key: "sk-openai-b-2222",
      model: "gpt-5.4",
      model_reasoning_effort: "high",
    });
    const copyB = makeCodexOfficialProvider({
      id: "codex-b-copy",
      name: "官方 B v2 (副本)",
      api_key: "sk-openai-b-2222",
      model: "gpt-5.4",
      model_reasoning_effort: "high",
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([], null))
      .mockResolvedValueOnce(makeCodexSnapshot([relayA, officialB], "codex-a"))
      // 1st Switch attempt fails with malformed TOML error.
      .mockRejectedValueOnce(
        "实时配置文件语法错误（/home/dev/.codex/config.toml 第 3 行第 1 列），已中止写入以保护原文件",
      )
      // 2nd Switch attempt succeeds.
      .mockResolvedValueOnce(makeCodexSnapshot([relayA, officialB], "codex-b"))
      // Edit active Codex Provider succeeds.
      .mockResolvedValueOnce(makeCodexSnapshot([relayA, editedB], "codex-b"))
      // Duplicate succeeds.
      .mockResolvedValueOnce(makeCodexSnapshot([relayA, editedB, copyB], "codex-b"))
      // Delete inactive relayA succeeds.
      .mockResolvedValueOnce(makeCodexSnapshot([editedB, copyB], "codex-b"));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("tab", { name: "Codex" }));
    await screen.findByText("中转 A");

    // Failed Switch surfaces TOML syntax error without changing Active Provider.
    const cardB = screen.getByTestId("provider-card-codex-b");
    await user.click(within(cardB).getByRole("button", { name: "切换" }));
    expect(
      await screen.findByText(/实时配置文件语法错误.*config\.toml.*已中止写入以保护原文件/),
    ).toBeInTheDocument();
    expect(within(screen.getByTestId("provider-card-codex-a")).getByText("当前生效")).toBeInTheDocument();

    // Retry Switch succeeds.
    await user.click(within(cardB).getByRole("button", { name: "切换" }));
    expect(mockedInvoke).toHaveBeenNthCalledWith(4, "switch_provider", {
      targetAgent: "codex",
      providerId: "codex-b",
    });
    await waitFor(() => {
      expect(within(screen.getByTestId("provider-card-codex-b")).getByText("当前生效")).toBeInTheDocument();
    });

    // Active guard blocks deleting active codex-b.
    const activeDeleteBtn = within(screen.getByTestId("provider-card-codex-b")).getByRole(
      "button",
      { name: "删除" },
    );
    expect(activeDeleteBtn).toHaveAttribute("aria-disabled", "true");
    await user.click(activeDeleteBtn);
    expect(
      screen.getByText("无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除"),
    ).toBeInTheDocument();

    // Edit Active Codex Provider immediately re-applies.
    await user.click(
      within(screen.getByTestId("provider-card-codex-b")).getByRole("button", { name: "编辑" }),
    );
    const editDialog = screen.getByRole("dialog", { name: "编辑 Codex Provider" });
    expect(within(editDialog).getByText(/立即更新实时配置/)).toBeInTheDocument();
    const nameInput = within(editDialog).getByLabelText("名称");
    await user.clear(nameInput);
    await user.type(nameInput, "官方 B v2");
    const modelInput = within(editDialog).getByLabelText("模型 (model)");
    await user.clear(modelInput);
    await user.type(modelInput, "gpt-5.4");
    await user.selectOptions(
      within(editDialog).getByLabelText("推理强度 (model_reasoning_effort)"),
      "high",
    );
    await user.click(within(editDialog).getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(mockedInvoke).toHaveBeenNthCalledWith(5, "update_provider", {
      input: {
        id: "codex-b",
        name: "官方 B v2",
        spec: {
          target_agent: "codex",
          settings: {
            mode: "official_api_key",
            api_key: "sk-openai-b-2222",
            model: "gpt-5.4",
            model_reasoning_effort: "high",
          },
        },
      },
    });
    expect(
      screen.getByText("已更新当前生效 Provider「官方 B v2」并重新写入实时配置"),
    ).toBeInTheDocument();

    // Duplicate Active Codex Provider.
    await user.click(
      within(screen.getByTestId("provider-card-codex-b")).getByRole("button", { name: "复制" }),
    );
    expect(mockedInvoke).toHaveBeenNthCalledWith(6, "duplicate_provider", {
      targetAgent: "codex",
      providerId: "codex-b",
    });
    expect(await screen.findByText("官方 B v2 (副本)")).toBeInTheDocument();

    // Delete inactive Codex Provider after confirmation.
    await user.click(
      within(screen.getByTestId("provider-card-codex-a")).getByRole("button", { name: "删除" }),
    );
    const confirmDialog = screen.getByRole("dialog", { name: "确认删除 Provider" });
    await user.click(within(confirmDialog).getByRole("button", { name: "确认删除" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(mockedInvoke).toHaveBeenNthCalledWith(7, "delete_provider", {
      targetAgent: "codex",
      providerId: "codex-a",
    });
    expect(screen.queryByTestId("provider-card-codex-a")).not.toBeInTheDocument();
  });
});

describe("CC Switch Pure — 首次导入、配置漂移检测与一键重新应用", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("renders a first-run imported Active Provider with masked key and no drift banner when aligned", async () => {
    const imported = makeRelayProvider({
      id: "imported-1",
      name: "当前配置 (已导入)",
      base_url: "https://imported-relay.example.com",
      api_key: "sk-ant-imported-secret-4321",
    });

    mockedInvoke.mockResolvedValueOnce(makeSnapshot([imported], "imported-1", null));

    render(<App />);

    const card = await screen.findByTestId("provider-card-imported-1");
    expect(within(card).getByText("当前配置 (已导入)")).toBeInTheDocument();
    expect(within(card).getByText("当前生效")).toBeInTheDocument();
    expect(within(card).getByText("sk-a••••4321")).toBeInTheDocument();
    expect(screen.queryByText(/sk-ant-imported-secret-4321/)).not.toBeInTheDocument();
    expect(screen.queryByText("检测到外部修改")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新应用" })).not.toBeInTheDocument();
  });

  it("detects Claude Code Config Drift on manual refresh and clears it via one-click Reapply", async () => {
    const user = userEvent.setup();
    const activeProvider = makeRelayProvider({
      id: "prov-a",
      name: "主力中转站",
      base_url: "https://relay-a.example.com",
    });
    const inactiveProvider = makeRelayProvider({
      id: "prov-b",
      name: "备用中转站",
      base_url: "https://relay-b.example.com",
    });
    const claudeDrift: ConfigDrift = {
      kind: "owned_fields_mismatch",
      summary: "检测到实时配置已被外部修改，与当前生效的 Provider 不一致",
      changed_fields: ["model", "env.ANTHROPIC_BASE_URL"],
    };

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([activeProvider, inactiveProvider], "prov-a", null))
      .mockResolvedValueOnce(
        makeSnapshot([activeProvider, inactiveProvider], "prov-a", claudeDrift),
      )
      .mockResolvedValueOnce(makeSnapshot([activeProvider, inactiveProvider], "prov-a", null));

    render(<App />);
    await screen.findByText("主力中转站");
    expect(screen.queryByText("检测到外部修改")).not.toBeInTheDocument();

    // Clicking manual refresh reloads snapshot and reveals Config Drift on Active Provider only.
    await user.click(screen.getByRole("button", { name: "刷新状态" }));

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "get_target_agent_snapshot", {
      targetAgent: "claude_code",
    });

    const activeCard = screen.getByTestId("provider-card-prov-a");
    expect(await within(activeCard).findByText("检测到外部修改")).toBeInTheDocument();
    expect(
      within(activeCard).getByText("检测到实时配置已被外部修改，与当前生效的 Provider 不一致"),
    ).toBeInTheDocument();
    expect(within(activeCard).getByText("model")).toBeInTheDocument();
    expect(within(activeCard).getByText("env.ANTHROPIC_BASE_URL")).toBeInTheDocument();

    const inactiveCard = screen.getByTestId("provider-card-prov-b");
    expect(within(inactiveCard).queryByText("检测到外部修改")).not.toBeInTheDocument();
    expect(within(inactiveCard).queryByRole("button", { name: "重新应用" })).not.toBeInTheDocument();

    // Clicking one-click Reapply restores Owned Fields and clears the drift banner.
    await user.click(within(activeCard).getByRole("button", { name: "重新应用" }));

    expect(mockedInvoke).toHaveBeenNthCalledWith(3, "reapply_active_provider", {
      targetAgent: "claude_code",
    });

    await waitFor(() => {
      expect(screen.queryByText("检测到外部修改")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "重新应用" })).not.toBeInTheDocument();
    expect(screen.getByText("已重新应用「主力中转站」的核心连接字段")).toBeInTheDocument();
  });

  it("shows Codex Config Drift on tab switch, preserves drift if Reapply fails, and clears on retry", async () => {
    const user = userEvent.setup();
    const codexOfficial = makeCodexOfficialProvider({
      id: "codex-off",
      name: "OpenAI 官方",
      model: "gpt-5.4",
    });
    const codexDrift: ConfigDrift = {
      kind: "owned_fields_mismatch",
      summary: "检测到实时配置已被外部修改，与当前生效的 Provider 不一致",
      changed_fields: ["model_provider", "auth.json: OPENAI_API_KEY"],
    };

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([], null, null))
      .mockResolvedValueOnce(makeCodexSnapshot([codexOfficial], "codex-off", codexDrift))
      .mockRejectedValueOnce(
        "实时配置文件语法错误（/home/dev/.codex/config.toml 第 2 行第 1 列），已中止写入以保护原文件",
      )
      .mockResolvedValueOnce(makeCodexSnapshot([codexOfficial], "codex-off", null));

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("tab", { name: "Codex" }));

    const codexCard = await screen.findByTestId("provider-card-codex-off");
    expect(within(codexCard).getByText("检测到外部修改")).toBeInTheDocument();
    expect(within(codexCard).getByText("model_provider")).toBeInTheDocument();
    expect(within(codexCard).getByText("auth.json: OPENAI_API_KEY")).toBeInTheDocument();

    // Failed Reapply surfaces backend error and keeps the drift notice visible.
    await user.click(within(codexCard).getByRole("button", { name: "重新应用" }));

    expect(
      await screen.findByText(/实时配置文件语法错误.*config\.toml.*已中止写入以保护原文件/),
    ).toBeInTheDocument();
    expect(within(codexCard).getByText("检测到外部修改")).toBeInTheDocument();

    // Retrying Reapply succeeds and clears the drift state.
    await user.click(within(codexCard).getByRole("button", { name: "重新应用" }));

    expect(mockedInvoke).toHaveBeenNthCalledWith(4, "reapply_active_provider", {
      targetAgent: "codex",
    });
    await waitFor(() => {
      expect(within(codexCard).queryByText("检测到外部修改")).not.toBeInTheDocument();
    });
    expect(screen.getByText("已重新应用「OpenAI 官方」的核心连接字段")).toBeInTheDocument();
  });

  it("ignores stale Switch and Duplicate snapshots when the user switches tabs mid-flight", async () => {
    const user = userEvent.setup();
    const claudeA = makeRelayProvider({
      id: "claude-a",
      name: "Claude 主力中转",
      base_url: "https://claude-a.example.com",
    });
    const claudeB = makeRelayProvider({
      id: "claude-b",
      name: "Claude 备用中转",
      base_url: "https://claude-b.example.com",
    });
    const claudeACopy = makeRelayProvider({
      id: "claude-a-copy",
      name: "Claude 主力中转 (副本)",
      base_url: "https://claude-a.example.com",
    });
    const codexProvider = makeCodexRelayProvider({
      id: "codex-1",
      name: "Codex 专属中转",
    });

    // Case 1: In-flight Switch on Claude Code resolves after switching to Codex tab.
    let resolveSwitch: ((snapshot: TargetAgentSnapshot) => void) | undefined;
    const pendingSwitch = new Promise<TargetAgentSnapshot>((resolve) => {
      resolveSwitch = resolve;
    });

    // Case 2: In-flight Duplicate on Claude Code resolves after switching to Codex tab.
    let resolveDuplicate: ((snapshot: TargetAgentSnapshot) => void) | undefined;
    const pendingDuplicate = new Promise<TargetAgentSnapshot>((resolve) => {
      resolveDuplicate = resolve;
    });

    mockedInvoke
      .mockResolvedValueOnce(makeSnapshot([claudeA, claudeB], "claude-a"))
      .mockReturnValueOnce(pendingSwitch)
      .mockResolvedValueOnce(makeCodexSnapshot([codexProvider], "codex-1"))
      .mockResolvedValueOnce(makeSnapshot([claudeA, claudeB], "claude-b"))
      .mockReturnValueOnce(pendingDuplicate)
      .mockResolvedValueOnce(makeCodexSnapshot([codexProvider], "codex-1"));

    render(<App />);
    expect(await screen.findByText("Claude 备用中转")).toBeInTheDocument();

    const claudeCardB = screen.getByTestId("provider-card-claude-b");
    await user.click(within(claudeCardB).getByRole("button", { name: "切换" }));
    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "switch_provider", {
      targetAgent: "claude_code",
      providerId: "claude-b",
    });

    await user.click(screen.getByRole("tab", { name: "Codex" }));
    expect(await screen.findByText("Codex 专属中转")).toBeInTheDocument();

    await act(async () => {
      resolveSwitch?.(makeSnapshot([claudeA, claudeB], "claude-b"));
      await pendingSwitch;
    });

    expect(screen.getByRole("tab", { name: "Codex" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Codex 专属中转")).toBeInTheDocument();
    expect(screen.getByText(/\/home\/dev\/\.codex\/config\.toml/)).toBeInTheDocument();
    expect(screen.queryByText("Claude 备用中转")).not.toBeInTheDocument();
    expect(screen.queryByText(/已切换至/)).not.toBeInTheDocument();

    // Switch back to Claude Code, start Duplicate, then immediately switch to Codex tab.
    await user.click(screen.getByRole("tab", { name: "Claude Code" }));
    expect(await screen.findByText("Claude 主力中转")).toBeInTheDocument();

    const claudeCardA = screen.getByTestId("provider-card-claude-a");
    await user.click(within(claudeCardA).getByRole("button", { name: "复制" }));
    expect(mockedInvoke).toHaveBeenNthCalledWith(5, "duplicate_provider", {
      targetAgent: "claude_code",
      providerId: "claude-a",
    });

    await user.click(screen.getByRole("tab", { name: "Codex" }));
    expect(await screen.findByText("Codex 专属中转")).toBeInTheDocument();

    await act(async () => {
      resolveDuplicate?.(makeSnapshot([claudeA, claudeACopy, claudeB], "claude-b"));
      await pendingDuplicate;
    });

    expect(screen.getByRole("tab", { name: "Codex" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Codex 专属中转")).toBeInTheDocument();
    expect(screen.getByText(/\/home\/dev\/\.codex\/config\.toml/)).toBeInTheDocument();
    expect(screen.queryByText("Claude 主力中转 (副本)")).not.toBeInTheDocument();
    expect(screen.queryByText(/已复制 Provider/)).not.toBeInTheDocument();
  });
});
