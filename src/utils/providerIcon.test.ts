import { describe, expect, it } from "vitest";
import { resolveProviderIcon } from "./providerIcon";

describe("resolveProviderIcon", () => {
  it("preserves a non-empty icon name", () => {
    expect(resolveProviderIcon("claude", "anthropic", "")).toBe("anthropic");
    expect(resolveProviderIcon("codex", "openai", "currentColor")).toBe(
      "openai",
    );
  });

  it("normalizes an empty or whitespace icon to undefined", () => {
    expect(resolveProviderIcon("claude", "", "")).toBeUndefined();
    expect(resolveProviderIcon("codex", "  ", "")).toBeUndefined();
    expect(resolveProviderIcon("codex", undefined, "")).toBeUndefined();
  });
});
