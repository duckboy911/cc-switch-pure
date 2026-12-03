import { describe, expect, it } from "vitest";
import { extractErrorMessage } from "@/utils/errorUtils";

describe("error utilities", () => {
  it("extracts Tauri string errors", () => {
    expect(extractErrorMessage("backend failed")).toBe("backend failed");
  });

  it("extracts Error instances and structured error payloads", () => {
    expect(extractErrorMessage(new Error("boom"))).toBe("boom");
    expect(extractErrorMessage({ message: "bad request" })).toBe("bad request");
    expect(extractErrorMessage({ error: "unauthorized" })).toBe("unauthorized");
    expect(extractErrorMessage({ payload: { detail: "timeout" } })).toBe(
      "timeout",
    );
    expect(extractErrorMessage(null)).toBe("");
    expect(extractErrorMessage(undefined)).toBe("");
  });
});
