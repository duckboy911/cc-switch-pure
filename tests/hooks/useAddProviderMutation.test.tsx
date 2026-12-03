import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAddProviderMutation } from "@/lib/query/mutations";

const apiMocks = vi.hoisted(() => ({
  add: vi.fn(),
}));

const uuidMocks = vi.hoisted(() => ({
  generateUUID: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  providersApi: {
    add: (...args: unknown[]) => apiMocks.add(...args),
  },
  settingsApi: {},
}));

vi.mock("@/utils/uuid", () => ({
  generateUUID: () => uuidMocks.generateUUID(),
}));

vi.mock("sonner", () => ({
  toast: toastMocks,
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return { wrapper, queryClient };
}

beforeEach(() => {
  apiMocks.add.mockReset().mockResolvedValue(true);
  uuidMocks.generateUUID.mockReset().mockReturnValue("generated-uuid");
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
  toastMocks.warning.mockReset();
  toastMocks.info.mockReset();
});

describe("useAddProviderMutation", () => {
  it("adds a Claude provider with a generated UUID and invalidates cache", async () => {
    const { wrapper, queryClient } = createWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useAddProviderMutation("claude"), {
      wrapper,
    });

    const added = await act(async () =>
      result.current.mutateAsync({
        name: "Relay",
        settingsConfig: { env: { ANTHROPIC_API_KEY: "sk-test" } },
        category: "third_party",
      }),
    );

    expect(apiMocks.add).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "generated-uuid",
        name: "Relay",
        category: "third_party",
      }),
      "claude",
      undefined,
      undefined,
    );
    expect(added.provider.id).toBe("generated-uuid");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["providers", "claude"],
    });
    expect(toastMocks.success).toHaveBeenCalledTimes(1);
  });

  it("adds each Codex Official provider as an independent row", async () => {
    uuidMocks.generateUUID
      .mockReset()
      .mockReturnValueOnce("codex-official-1")
      .mockReturnValueOnce("codex-official-2");
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useAddProviderMutation("codex"), {
      wrapper,
    });

    const first = await act(async () =>
      result.current.mutateAsync({
        name: "OpenAI Official 1",
        settingsConfig: { auth: {}, config: "" },
        category: "official",
      }),
    );
    const second = await act(async () =>
      result.current.mutateAsync({
        name: "OpenAI Official 2",
        settingsConfig: { auth: {}, config: "" },
        category: "official",
      }),
    );

    expect(apiMocks.add).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: "codex-official-1", category: "official" }),
      "codex",
      undefined,
      undefined,
    );
    expect(apiMocks.add).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: "codex-official-2", category: "official" }),
      "codex",
      undefined,
      undefined,
    );
    expect(first.provider.id).toBe("codex-official-1");
    expect(second.provider.id).toBe("codex-official-2");
  });

  it("reports a toast error when adding a provider fails", async () => {
    apiMocks.add.mockRejectedValueOnce(new Error("provider add failed"));
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useAddProviderMutation("codex"), {
      wrapper,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          name: "Broken Provider",
          settingsConfig: { auth: {}, config: "" },
        }),
      ).rejects.toThrow("provider add failed");
    });

    expect(toastMocks.error).toHaveBeenCalledTimes(1);
    expect(toastMocks.success).not.toHaveBeenCalled();
  });
});
