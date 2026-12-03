import { describe, expect, it } from "vitest";
import { APP_IDS } from "@/config/appSpecs";
import {
  KNOWN_APP_TYPES,
  getCacheWriteAvailability,
  omitsCacheWrites,
} from "@/types/usage";

describe("KNOWN_APP_TYPES", () => {
  it("matches the default app order in APP_IDS", () => {
    expect(KNOWN_APP_TYPES).toEqual(
      APP_IDS.filter((app) =>
        (KNOWN_APP_TYPES as readonly string[]).includes(app),
      ),
    );
  });
});

describe("getCacheWriteAvailability", () => {
  it("distinguishes cache-write support across the supported apps", () => {
    expect(getCacheWriteAvailability(["claude"])).toBe("ok");
    expect(getCacheWriteAvailability(["codex"])).toBe("ok");
    expect(getCacheWriteAvailability(["claude", "codex"])).toBe("ok");
    expect(getCacheWriteAvailability(["dsh", "zcode"])).toBe("ok");
    expect(getCacheWriteAvailability(["pi"])).toBe("partial");
    expect(getCacheWriteAvailability(["codex", "pi"])).toBe("partial");
    expect(getCacheWriteAvailability([])).toBe("ok");
  });

  it("reports cache writes for all five supported apps", () => {
    expect(omitsCacheWrites("claude")).toBe(false);
    expect(omitsCacheWrites("codex")).toBe(false);
    expect(omitsCacheWrites("pi")).toBe(false);
    expect(omitsCacheWrites("dsh")).toBe(false);
    expect(omitsCacheWrites("zcode")).toBe(false);
  });
});
