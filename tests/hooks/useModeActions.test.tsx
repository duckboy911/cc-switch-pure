import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useModeActions } from "@/hooks/useModeActions";
import { proxyKeys } from "@/lib/query/proxy";
import { server } from "../msw/server";
import { createTestQueryClient } from "../utils/testQueryClient";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

describe("useModeActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exits routing to direct, switches provider if changed, and invalidates caches", async () => {
    const takeoverCalls: unknown[] = [];
    const switchCalls: unknown[] = [];

    server.use(
      http.post(
        "http://tauri.local/set_proxy_takeover_for_app",
        async ({ request }) => {
          takeoverCalls.push(await request.json());
          return HttpResponse.json(null);
        },
      ),
      http.post("http://tauri.local/switch_provider", async ({ request }) => {
        switchCalls.push(await request.json());
        return HttpResponse.json({ warnings: [] });
      }),
    );

    const client = createTestQueryClient();
    client.setQueryData(proxyKeys.status, { running: true });
    client.setQueryData(proxyKeys.takeoverStatus, { claude: true, codex: false });
    client.setQueryData(["providers", "claude"], {});

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useModeActions("claude"), { wrapper });

    await act(async () => {
      await result.current.exitToDirect({
        directProviderId: "p1",
        useProviderId: "p2",
        providerName: "Provider 2",
      });
    });

    expect(takeoverCalls).toEqual([
      { appType: "claude", enabled: false, stack: false, route: null },
    ]);
    expect(switchCalls).toEqual([{ id: "p2", app: "claude" }]);
    expect(client.getQueryState(proxyKeys.status)?.isInvalidated).toBe(true);
    expect(client.getQueryState(proxyKeys.takeoverStatus)?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(["providers", "claude"])?.isInvalidated).toBe(
      true,
    );
    client.clear();
  });

  it("enters route and stack modes for codex with takeover flags", async () => {
    const takeoverCalls: unknown[] = [];
    server.use(
      http.post(
        "http://tauri.local/set_proxy_takeover_for_app",
        async ({ request }) => {
          takeoverCalls.push(await request.json());
          return HttpResponse.json(null);
        },
      ),
    );

    const client = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useModeActions("codex"), { wrapper });

    await act(async () => {
      await result.current.enter("route", "p1", "Provider 1");
      await result.current.enter("stack", "p2", "Provider 2");
    });

    expect(takeoverCalls).toEqual([
      { appType: "codex", enabled: true, stack: false, route: "p1" },
      { appType: "codex", enabled: true, stack: true, route: "p2" },
    ]);
    client.clear();
  });
});
