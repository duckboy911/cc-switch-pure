import { describe, expect, it } from "vitest";
import {
  APP_IDS,
  APP_SPECS,
  ROUTE_MODE_APP_IDS,
  isAppId,
} from "@/config/appSpecs";

describe("appSpecs", () => {
  it("exposes strictly claude and codex", () => {
    expect(APP_IDS).toEqual(["claude", "codex"]);
    expect(ROUTE_MODE_APP_IDS).toEqual(["claude", "codex"]);
    expect(isAppId("claude")).toBe(true);
    expect(isAppId("codex")).toBe(true);
    expect(isAppId("other")).toBe(false);
  });

  it("marks both target apps with local proxy, route mode, stack, and editor view", () => {
    for (const app of APP_IDS) {
      expect(APP_SPECS[app]).toMatchObject({
        additive: false,
        localProxy: true,
        routeMode: true,
        stack: true,
        editorView: true,
      });
    }
  });
});
