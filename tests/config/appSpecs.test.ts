import { describe, expect, it } from "vitest";
import {
  APP_IDS,
  APP_IDS_WITH,
  APP_SPECS,
  ROUTE_MODE_APP_IDS,
  appHas,
  isAppId,
} from "@/config/appSpecs";

describe("appSpecs", () => {
  it("exposes all 5 supported target apps in default order", () => {
    expect(APP_IDS).toEqual(["claude", "codex", "pi", "dsh", "zcode"]);
    expect(ROUTE_MODE_APP_IDS).toEqual(["claude", "codex"]);
    expect(APP_IDS_WITH.localProxy).toEqual(["claude", "codex"]);
    expect(APP_IDS_WITH.additive).toEqual(["pi", "dsh", "zcode"]);
    expect(APP_IDS_WITH.piFamily).toEqual(["pi"]);
    expect(isAppId("claude")).toBe(true);
    expect(isAppId("codex")).toBe(true);
    expect(isAppId("pi")).toBe(true);
    expect(isAppId("dsh")).toBe(true);
    expect(isAppId("zcode")).toBe(true);
    expect(isAppId("other")).toBe(false);
  });

  it("marks claude and codex as switchable apps with local proxy, route mode, stack, and editor view", () => {
    for (const app of ["claude", "codex"] as const) {
      expect(APP_SPECS[app]).toMatchObject({
        localProxy: true,
        routeMode: true,
        stack: true,
        additive: false,
        editorView: true,
        piFamily: false,
      });
    }
  });

  it("marks pi, dsh, and zcode as additive apps", () => {
    for (const app of ["pi", "dsh", "zcode"] as const) {
      expect(APP_SPECS[app]).toMatchObject({
        localProxy: false,
        routeMode: false,
        stack: false,
        additive: true,
        editorView: false,
      });
      expect(appHas(app, "additive")).toBe(true);
      expect(appHas(app, "piFamily")).toBe(app === "pi");
    }
  });
});
