import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

import App from "@/App";
import type { ExportProvidersResult, ImportProvidersResult } from "@/types/exportImport";
import type { Provider, TargetAgentSnapshot } from "@/types/provider";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedOpen = vi.mocked(open);
const mockedSave = vi.mocked(save);

function makeClaudeProvider(
  overrides: Partial<{
    id: string;
    name: string;
    base_url: string;
    api_key: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "claude-1",
    name: overrides.name ?? "主力中转站",
    spec: {
      target_agent: "claude_code",
      settings: {
        mode: "third_party_relay",
        base_url: overrides.base_url ?? "https://relay-a.example.com",
        api_key: overrides.api_key ?? "sk-ant-secret-active-9988",
        auth_field: "anthropic_auth_token",
        models: {
          model: "claude-sonnet-4-5",
        },
      },
    },
  };
}

function makeCodexProvider(
  overrides: Partial<{
    id: string;
    name: string;
    base_url: string;
    api_key: string;
  }> = {},
): Provider {
  return {
    id: overrides.id ?? "codex-1",
    name: overrides.name ?? "Codex 主力中转",
    spec: {
      target_agent: "codex",
      settings: {
        mode: "third_party_relay",
        base_url: overrides.base_url ?? "https://codex-relay.example.com/v1",
        api_key: overrides.api_key ?? "sk-codex-secret-7788",
        wire_api: "responses",
        model: "gpt-5.4",
      },
    },
  };
}

function makeClaudeSnapshot(
  providers: Provider[],
  activeProviderId: string | null = null,
): TargetAgentSnapshot {
  return {
    target_agent: "claude_code",
    live_config_path: "/home/dev/.claude/settings.json",
    active_provider_id: activeProviderId,
    providers,
    config_drift: null,
  };
}

function makeCodexSnapshot(
  providers: Provider[],
  activeProviderId: string | null = null,
): TargetAgentSnapshot {
  return {
    target_agent: "codex",
    live_config_path: "/home/dev/.codex/config.toml",
    active_provider_id: activeProviderId,
    providers,
    config_drift: null,
  };
}

describe("CC Switch Pure — 离线 JSON 导出与导入", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedOpen.mockReset();
    mockedSave.mockReset();
  });

  it("gates export behind an explicit Simplified Chinese plaintext API key warning dialog", async () => {
    const user = userEvent.setup();
    const providerA = makeClaudeProvider({ id: "prov-a", name: "主力中转站" });
    mockedInvoke.mockResolvedValueOnce(makeClaudeSnapshot([providerA], "prov-a"));

    render(<App />);
    await screen.findByText("主力中转站");

    await user.click(screen.getByRole("button", { name: "导出配置" }));

    const dialog = screen.getByRole("dialog", { name: "导出配置安全提示" });
    expect(within(dialog).getByText(/明文 API Key/)).toBeInTheDocument();
    expect(within(dialog).getByText(/不包含本机备份目录/)).toBeInTheDocument();

    // Neither native save dialog nor backend export runs before explicit acknowledgement.
    expect(mockedSave).not.toHaveBeenCalled();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockedSave).not.toHaveBeenCalled();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
  });

  it("aborts export cleanly when the user dismisses the native save dialog", async () => {
    const user = userEvent.setup();
    mockedInvoke.mockResolvedValueOnce(makeClaudeSnapshot([], null));
    mockedSave.mockResolvedValueOnce(null);

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("button", { name: "导出配置" }));
    const dialog = screen.getByRole("dialog", { name: "导出配置安全提示" });
    await user.click(within(dialog).getByRole("button", { name: "已知晓，继续导出" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedSave).toHaveBeenCalledWith({
      title: "导出 Provider 配置",
      defaultPath: "cc-switch-pure-providers.json",
      filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
    });
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("exports Providers after warning confirmation and surfaces backend write errors", async () => {
    const user = userEvent.setup();
    const providerA = makeClaudeProvider({ id: "prov-a", name: "主力中转站" });
    const exportResult: ExportProvidersResult = {
      path: "/home/dev/cc-switch-pure-providers.json",
      total_count: 3,
      claude_code_count: 2,
      codex_count: 1,
    };

    mockedInvoke
      .mockResolvedValueOnce(makeClaudeSnapshot([providerA], "prov-a"))
      .mockResolvedValueOnce(exportResult)
      .mockRejectedValueOnce("写入导出文件失败 (/readonly/out.json): permission denied");

    mockedSave
      .mockResolvedValueOnce("/home/dev/cc-switch-pure-providers.json")
      .mockResolvedValueOnce("/readonly/out.json");

    render(<App />);
    await screen.findByText("主力中转站");

    await user.click(screen.getByRole("button", { name: "导出配置" }));
    const dialog = screen.getByRole("dialog", { name: "导出配置安全提示" });
    await user.click(within(dialog).getByRole("button", { name: "已知晓，继续导出" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "export_providers", {
      path: "/home/dev/cc-switch-pure-providers.json",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "已导出 3 个 Provider（Claude Code 2 个，Codex 1 个）至 /home/dev/cc-switch-pure-providers.json",
    );

    // Backend write failure surfaces a clear error alert.
    await user.click(screen.getByRole("button", { name: "导出配置" }));
    const retryDialog = screen.getByRole("dialog", { name: "导出配置安全提示" });
    await user.click(within(retryDialog).getByRole("button", { name: "已知晓，继续导出" }));

    expect(
      await screen.findByText("写入导出文件失败 (/readonly/out.json): permission denied"),
    ).toBeInTheDocument();
  });

  it("imports Providers via native file dialog, refreshes active tab, and preserves Active Provider", async () => {
    const user = userEvent.setup();
    const existingActive = makeClaudeProvider({
      id: "prov-a",
      name: "主力中转站",
      api_key: "sk-ant-active-orig-1122",
    });
    const importedCollision = makeClaudeProvider({
      id: "prov-a-fresh",
      name: "主力中转站 (导入)",
      api_key: "sk-ant-imported-secret-5566",
    });
    const importResult: ImportProvidersResult = {
      imported_count: 3,
      claude_code_count: 2,
      codex_count: 1,
      renamed_id_count: 1,
    };

    mockedInvoke
      .mockResolvedValueOnce(makeClaudeSnapshot([existingActive], "prov-a"))
      .mockResolvedValueOnce(importResult)
      .mockResolvedValueOnce(makeClaudeSnapshot([existingActive, importedCollision], "prov-a"));

    mockedOpen.mockResolvedValueOnce("/home/dev/migration.json");

    render(<App />);
    await screen.findByText("主力中转站");

    await user.click(screen.getByRole("button", { name: "导入配置" }));

    expect(mockedOpen).toHaveBeenCalledWith({
      title: "导入 Provider 配置",
      multiple: false,
      directory: false,
      filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
    });

    await waitFor(() => {
      expect(screen.getByText("主力中转站 (导入)")).toBeInTheDocument();
    });

    expect(mockedInvoke).toHaveBeenNthCalledWith(2, "import_providers", {
      path: "/home/dev/migration.json",
    });
    expect(mockedInvoke).toHaveBeenNthCalledWith(3, "get_target_agent_snapshot", {
      targetAgent: "claude_code",
    });

    // Existing Active Provider stays active; imported card is inactive with masked key.
    expect(
      within(screen.getByTestId("provider-card-prov-a")).getByText("当前生效"),
    ).toBeInTheDocument();
    const importedCard = screen.getByTestId("provider-card-prov-a-fresh");
    expect(within(importedCard).getByRole("button", { name: "切换" })).toBeEnabled();
    expect(within(importedCard).getByText("sk-a••••5566")).toBeInTheDocument();
    expect(screen.queryByText(/sk-ant-imported-secret-5566/)).not.toBeInTheDocument();

    expect(screen.getByRole("status")).toHaveTextContent(
      "已导入 3 个 Provider（Claude Code 2 个，Codex 1 个，已为 1 个冲突条目分配新 ID），当前生效配置保持不变",
    );
  });

  it("handles cancelled open dialog and rejected invalid import payloads without mutating UI state", async () => {
    const user = userEvent.setup();
    const existingActive = makeClaudeProvider({ id: "prov-a", name: "主力中转站" });

    mockedInvoke
      .mockResolvedValueOnce(makeClaudeSnapshot([existingActive], "prov-a"))
      .mockRejectedValueOnce("不支持的导出文件版本: 2（当前支持版本 1）");

    mockedOpen
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("/home/dev/unsupported-v2.json");

    render(<App />);
    await screen.findByText("主力中转站");

    // Cancelling native open dialog performs zero backend calls.
    await user.click(screen.getByRole("button", { name: "导入配置" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "导入配置" })).toBeEnabled();
    });
    expect(mockedOpen).toHaveBeenCalledTimes(1);
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Backend validation rejection surfaces clear Chinese error while keeping state intact.
    await user.click(screen.getByRole("button", { name: "导入配置" }));

    expect(
      await screen.findByText("不支持的导出文件版本: 2（当前支持版本 1）"),
    ).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(2);
    expect(
      within(screen.getByTestId("provider-card-prov-a")).getByText("当前生效"),
    ).toBeInTheDocument();
  });

  it("refreshes the Codex tab after import and reports zero-entry imports clearly", async () => {
    const user = userEvent.setup();
    const importedCodex = makeCodexProvider({ id: "codex-imp-1", name: "导入的 Codex 中转" });

    mockedInvoke
      .mockResolvedValueOnce(makeClaudeSnapshot([], null))
      .mockResolvedValueOnce(makeCodexSnapshot([], null))
      .mockResolvedValueOnce({
        imported_count: 1,
        claude_code_count: 0,
        codex_count: 1,
        renamed_id_count: 0,
      } satisfies ImportProvidersResult)
      .mockResolvedValueOnce(makeCodexSnapshot([importedCodex], null))
      .mockResolvedValueOnce({
        imported_count: 0,
        claude_code_count: 0,
        codex_count: 0,
        renamed_id_count: 0,
      } satisfies ImportProvidersResult);

    mockedOpen
      .mockResolvedValueOnce("/home/dev/codex-bundle.json")
      .mockResolvedValueOnce("/home/dev/empty-bundle.json");

    render(<App />);
    await screen.findByText("尚未添加 Claude Code Provider");

    await user.click(screen.getByRole("tab", { name: "Codex" }));
    await screen.findByText("尚未添加 Codex Provider");

    await user.click(screen.getByRole("button", { name: "导入配置" }));

    expect(await screen.findByText("导入的 Codex 中转")).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenNthCalledWith(4, "get_target_agent_snapshot", {
      targetAgent: "codex",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "已导入 1 个 Provider（Claude Code 0 个，Codex 1 个），当前生效配置保持不变",
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "导入配置" })).toBeEnabled();
    });

    // Empty import payload leaves state unchanged and reports clear status message.
    await user.click(screen.getByRole("button", { name: "导入配置" }));
    expect(
      await screen.findByText("导出文件中没有可导入的 Provider，当前配置未变更"),
    ).toBeInTheDocument();
    expect(mockedInvoke).toHaveBeenCalledTimes(5);
  });
});
