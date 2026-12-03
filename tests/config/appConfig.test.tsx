import { describe, expect, it } from "vitest";
import { orderAppIds } from "@/config/appConfig";
import { APP_IDS } from "@/config/appSpecs";

describe("orderAppIds", () => {
  it("falls back to the default order when nothing is saved", () => {
    expect(orderAppIds(undefined)).toEqual(APP_IDS);
    expect(orderAppIds([])).toEqual(APP_IDS);
  });

  it("keeps the saved order and drops unknown or repeated ids", () => {
    const saved = [...APP_IDS].reverse();
    expect(orderAppIds(["future-app", ...saved, "claude"])).toEqual(saved);
  });

  it("appends missing apps relative to their default order", () => {
    expect(orderAppIds(["codex"])).toEqual(APP_IDS);
    expect(orderAppIds(["claude"])).toEqual(APP_IDS);
    expect(orderAppIds(["zcode", "claude"])).toEqual([
      "zcode",
      "claude",
      "codex",
      "pi",
      "dsh",
    ]);
  });
});
