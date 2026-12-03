import type { ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useProviderActions } from "@/hooks/useProviderActions";
import type { Provider } from "@/types";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();
const toastInfoMock = vi.fn();
const toastWarningMock = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
    info: (...args: unknown[]) => toastInfoMock(...args),
    warning: (...args: unknown[]) => toastWarningMock(...args),
  },
}));

const addProviderMutateAsync = vi.fn();
const updateProviderMutateAsync = vi.fn();
const deleteProviderMutateAsync = vi.fn();
const switchProviderMutateAsync = vi.fn();

const addProviderMutation = { mutateAsync: addProviderMutateAsync };
const updateProviderMutation = { mutateAsync: updateProviderMutateAsync };
const deleteProviderMutation = { mutateAsync: deleteProviderMutateAsync };
const switchProviderMutation = { mutateAsync: switchProviderMutateAsync };

vi.mock("@/lib/query", () => ({
  useAddProviderMutation: () => addProviderMutation,
  useUpdateProviderMutation: () => updateProviderMutation,
  useDeleteProviderMutation: () => deleteProviderMutation,
  useSwitchProviderMutation: () => switchProviderMutation,
}));

interface WrapperProps {
  children: ReactNode;
}

function createWrapper() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: WrapperProps) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { wrapper, queryClient };
}

function createProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: "provider-1",
    name: "Test Provider",
    settingsConfig: {},
    category: "official",
    ...overrides,
  };
}

beforeEach(() => {
  addProviderMutateAsync.mockReset();
  updateProviderMutateAsync.mockReset();
  deleteProviderMutateAsync.mockReset();
  switchProviderMutateAsync.mockReset();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();
  toastInfoMock.mockReset();
  toastWarningMock.mockReset();
});

describe("useProviderActions", () => {
  it("delegates updateProvider to the update mutation", async () => {
    updateProviderMutateAsync.mockResolvedValueOnce(undefined);
    const { wrapper } = createWrapper();
    const provider = createProvider();

    const { result } = renderHook(() => useProviderActions("claude"), {
      wrapper,
    });

    await act(async () => {
      await result.current.updateProvider(provider);
    });

    expect(updateProviderMutateAsync).toHaveBeenCalledWith({
      provider,
      originalId: undefined,
      editorSave: undefined,
    });
  });

  it("propagates updateProvider errors", async () => {
    updateProviderMutateAsync.mockRejectedValueOnce(new Error("update failed"));
    const { wrapper } = createWrapper();
    const provider = createProvider();

    const { result } = renderHook(() => useProviderActions("claude"), {
      wrapper,
    });

    await expect(
      act(async () => {
        await result.current.updateProvider(provider);
      }),
    ).rejects.toThrow("update failed");
  });

  it("shows restart hint when switching Codex directly", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce(undefined);
    const { wrapper } = createWrapper();
    const provider = createProvider({ category: "custom" });

    const { result } = renderHook(() => useProviderActions("codex"), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(provider);
    });

    expect(switchProviderMutateAsync).toHaveBeenCalledWith(provider.id);
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "切换成功，请重启客户端以生效",
      { closeButton: true },
    );
  });

  it("reports a routed switch without restart when client config is unchanged", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce({
      warnings: [],
      route: { kind: "route", clientConfigChanged: false },
    });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex", true), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(
        createProvider({ category: "custom" }),
      );
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "路由已切换至 Test Provider，后续新请求将使用该供应商。",
      { closeButton: true },
    );
  });

  it("keeps a reload hint when a routed switch rewrites Codex configuration", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce({
      warnings: [],
      route: { kind: "route", clientConfigChanged: true },
    });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex", true), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(
        createProvider({ category: "custom" }),
      );
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "路由目标已设为 Test Provider。客户端配置也已更新；重启 Codex 以加载更新后的配置。",
      { closeButton: true },
    );
  });

  it("describes the aggregation default without claiming to reroute selected aggregated models", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce({
      warnings: [],
      route: { kind: "stack", clientConfigChanged: false },
    });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex", true), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(
        createProvider({ category: "custom" }),
      );
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "聚合默认供应商已设为 Test Provider；已选聚合模型仍使用各自的供应商。",
      { closeButton: true },
    );
  });

  it("surfaces codex_auth_cleanup_failed and backfill warnings separately", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce({
      warnings: ["codex_auth_cleanup_failed: EACCES", "backfill: boom"],
    });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex"), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(
        createProvider({ category: "custom" }),
      );
    });

    expect(toastWarningMock).toHaveBeenCalledTimes(2);
    expect(toastWarningMock.mock.calls[0]?.[0]).toContain("auth.json");
    expect(toastWarningMock.mock.calls[1]?.[0]).toContain("回填失败");
  });

  it("warns but still switches Claude providers that require proxy when proxy is not running", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce(undefined);
    const { wrapper } = createWrapper();
    const provider = createProvider({
      category: "custom",
      meta: { apiFormat: "openai_chat" },
    });

    const { result } = renderHook(() => useProviderActions("claude"), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(provider);
    });

    expect(toastWarningMock).toHaveBeenCalledTimes(1);
    expect(switchProviderMutateAsync).toHaveBeenCalledWith(provider.id);
  });

  it("warns when switching Codex full URL or Anthropic-format providers without proxy", async () => {
    switchProviderMutateAsync.mockResolvedValue(undefined);
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex"), {
      wrapper,
    });

    await act(async () => {
      await result.current.switchProvider(
        createProvider({
          id: "full-url",
          category: "custom",
          meta: { isFullUrl: true },
        }),
      );
      await result.current.switchProvider(
        createProvider({
          id: "anthropic",
          category: "custom",
          meta: { apiFormat: "anthropic" },
        }),
      );
    });

    expect(toastWarningMock).toHaveBeenCalledTimes(2);
    expect(toastWarningMock.mock.calls[1]?.[0]).toContain("Anthropic Messages");
    expect(switchProviderMutateAsync).toHaveBeenCalledTimes(2);
  });

  it("allows the native Codex official provider during takeover but blocks Claude official", async () => {
    switchProviderMutateAsync.mockResolvedValueOnce(undefined);
    const { wrapper } = createWrapper();

    const codexHook = renderHook(() => useProviderActions("codex", true), {
      wrapper,
    });
    await act(async () => {
      await codexHook.result.current.switchProvider(
        createProvider({ id: "codex-official", category: "official" }),
      );
    });
    expect(switchProviderMutateAsync).toHaveBeenCalledWith("codex-official");
    expect(toastErrorMock).not.toHaveBeenCalled();

    const claudeHook = renderHook(() => useProviderActions("claude", true), {
      wrapper,
    });
    await act(async () => {
      await claudeHook.result.current.switchProvider(
        createProvider({ id: "claude-official", category: "official" }),
      );
    });
    expect(switchProviderMutateAsync).toHaveBeenCalledTimes(1);
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
  });

  it("swallows switch mutation rejections after mutation error handling", async () => {
    switchProviderMutateAsync.mockRejectedValueOnce(new Error("switch failed"));
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("codex"), {
      wrapper,
    });

    await expect(
      result.current.switchProvider(createProvider()),
    ).resolves.toBeUndefined();
  });

  it("calls delete mutation when calling deleteProvider", async () => {
    deleteProviderMutateAsync.mockResolvedValueOnce(undefined);
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useProviderActions("claude"), {
      wrapper,
    });

    await act(async () => {
      await result.current.deleteProvider("provider-2");
    });

    expect(deleteProviderMutateAsync).toHaveBeenCalledWith("provider-2");
  });
});
