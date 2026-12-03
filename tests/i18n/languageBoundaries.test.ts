import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("system language subtag boundaries", () => {
  it.each([
    ["zh", "zh"],
    ["zh-CN", "zh"],
    ["zh-Hans-CN", "zh"],
    ["zh-TW", "zh"],
    ["en", "en"],
    ["en-US", "en"],
    ["fr-FR", "en"],
    ["zha", "en"],
    ["zhb-CN", "en"],
  ])("maps %s to %s on first launch", async (language, expected) => {
    vi.stubGlobal("navigator", { language });
    const { default: i18n, i18nReady } = await import("@/i18n");
    await i18nReady;
    expect(i18n.language).toBe(expected);
  });
});
