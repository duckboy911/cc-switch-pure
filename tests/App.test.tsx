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
