/**
 * Local model metadata helpers for Codex context-window hints.
 */
export const GPT_CONTEXT_WINDOW_CAP = 272_000;

export function normalizeModelId(modelId: string): string {
  const afterSlash = modelId.slice(modelId.lastIndexOf("/") + 1);
  const beforeColon = afterSlash.split(":")[0] ?? "";
  let normalized = beforeColon.trim().replace(/@/g, "-").toLowerCase();
  if (normalized.endsWith("[1m]")) {
    normalized = normalized.slice(0, -"[1m]".length).trim();
  }
  return normalized;
}

/** 是不是 OpenAI 的 GPT 模型（`gpt-5.4`、`openai/gpt-5.4` 等）。 */
export function isGptModelId(modelId: string): boolean {
  return /(?:^|[^a-z0-9])gpt-/.test(normalizeModelId(modelId));
}

/** GPT 模型的窗口按 {@link GPT_CONTEXT_WINDOW_CAP} 封顶，本来就小的不动。 */
export function capGptContextWindow(
  modelId: string,
  contextWindow: number,
): number {
  return isGptModelId(modelId)
    ? Math.min(contextWindow, GPT_CONTEXT_WINDOW_CAP)
    : contextWindow;
}

/** 把表单里的窗口值解析成正整数；空串 / 非法值返回 undefined。 */
export function positiveInteger(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
  }
  if (typeof value === "string") {
    const digits = value.replace(/[^\d]/g, "");
    if (!digits) return undefined;
    const parsed = Number.parseInt(digits, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}
