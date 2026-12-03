/**
 * Local model metadata helpers for preset-backed form autofill and context-window hints.
 */
export const GPT_CONTEXT_WINDOW_CAP = 272_000;

export interface KnownModelMetadata {
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoning?: boolean;
  reasoningEfforts?: string[];
  piThinking?: {
    thinkingLevelMap: Readonly<Record<string, string | null>>;
    api: string;
    baseUrl: string;
    compat?: Readonly<Record<string, unknown>>;
  };
  inputModalities?: string[];
  outputModalities?: string[];
  cost?: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
}

export type ModelMetadataSource = "preset";

export interface ResolvedModelMetadata extends KnownModelMetadata {
  sources: ModelMetadataSource[];
}

export interface PresetModelSource {
  baseUrl: string;
  models: ReadonlyMap<string, KnownModelMetadata>;
}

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

/** 去空、小写、去重后的字符串列表；空列表返回 undefined。 */
export function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return list.length > 0 ? [...new Set(list)] : undefined;
}

const VERSION_SEGMENT = /^v\d+(?:(?:alpha|beta)\d*)?$/;
const REQUEST_SEGMENTS = new Set(["responses", "messages"]);

function endpointKey(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    return null;
  }
  const segments = parsed.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());
  for (;;) {
    const last = segments[segments.length - 1];
    if (last === "completions" && segments[segments.length - 2] === "chat") {
      segments.length -= 2;
    } else if (REQUEST_SEGMENTS.has(last) || VERSION_SEGMENT.test(last)) {
      segments.length -= 1;
    } else {
      break;
    }
  }
  return [parsed.hostname.toLowerCase(), ...segments].join("/");
}

function findModelInMap<T>(
  models: ReadonlyMap<string, T>,
  modelId: string,
): T | undefined {
  const exact = models.get(modelId);
  if (exact !== undefined) return exact;
  const lower = modelId.toLowerCase();
  const normalized = normalizeModelId(modelId);
  let normalizedMatch: T | undefined;
  for (const [id, value] of models) {
    if (id.toLowerCase() === lower) return value;
    if (
      normalizedMatch === undefined &&
      normalizeModelId(id) === normalized
    ) {
      normalizedMatch = value;
    }
  }
  return normalizedMatch;
}

/**
 * Resolve known model metadata from same-endpoint curated presets.
 */
export function resolveModelMetadata(
  modelId: string,
  options: {
    baseUrl: string;
    presets?: readonly PresetModelSource[];
  },
): ResolvedModelMetadata | null {
  const id = modelId.trim();
  if (!id) return null;

  const target = endpointKey(options.baseUrl);
  if (!target) return null;

  for (const preset of options.presets ?? []) {
    if (endpointKey(preset.baseUrl) !== target) continue;
    const presetModel = findModelInMap(preset.models, id);
    if (presetModel) {
      return { ...presetModel, sources: ["preset"] };
    }
  }

  return null;
}
