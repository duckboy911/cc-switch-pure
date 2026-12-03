// 从拉取列表选中模型后，把查到的已知参数换成各应用的字段格式补进这一行。
// 统一规则：只补空着的字段，用户填过的值一律不动；布尔和模态只往「支持」方向补。

import type { KnownModelMetadata } from "@/lib/modelMetadata";
import type {
  CodexCatalogModel,
  OpenCodeModel,
  ZCodeModel,
} from "@/types";
import {
  PI_THINKING_LEVELS,
  type PiThinkingLevelMap,
} from "@/config/piThinkingProfiles";

/** 补全前后是否不同：没补上任何字段时不提示用户。 */
export const metadataFilledAnything = (before: unknown, after: unknown) =>
  JSON.stringify(before) !== JSON.stringify(after);

const isBlank = (value: unknown) =>
  value === undefined || value === null || String(value).trim() === "";

function textImageModalities(
  modalities: string[] | undefined,
): string[] | undefined {
  if (!modalities) return undefined;
  return modalities.includes("image") ? ["text", "image"] : ["text"];
}

export function fillCodexCatalogModel<T extends CodexCatalogModel>(
  row: T,
  metadata: KnownModelMetadata,
  knownLevels: readonly string[],
): T {
  const next = { ...row };
  if (isBlank(row.contextWindow) && metadata.contextWindow) {
    next.contextWindow = String(metadata.contextWindow);
  }
  if (!row.reasoningLevels?.length && metadata.reasoningEfforts) {
    const levels = knownLevels.filter((level) =>
      metadata.reasoningEfforts?.includes(level),
    );
    if (levels.length > 0) next.reasoningLevels = levels;
  }
  if (!row.inputModalities && metadata.inputModalities?.includes("image")) {
    next.inputModalities = textImageModalities(metadata.inputModalities);
  }
  return next;
}

export function fillOpenCodeModel(
  model: OpenCodeModel,
  metadata: KnownModelMetadata,
): OpenCodeModel {
  const next = { ...model };
  const limit = { ...(model.limit ?? {}) };
  if (isBlank(limit.context) && metadata.contextWindow) {
    limit.context = metadata.contextWindow;
  }
  if (isBlank(limit.output) && metadata.maxOutputTokens) {
    limit.output = metadata.maxOutputTokens;
  }
  if (Object.keys(limit).length > 0) next.limit = limit;
  if (model.modalities === undefined && metadata.inputModalities) {
    next.modalities = {
      input: metadata.inputModalities,
      output: metadata.outputModalities ?? ["text"],
    };
  }
  if (model.reasoning === undefined && metadata.reasoning === true) {
    next.reasoning = true;
  }
  return next;
}

export function fillZCodeModel(
  model: ZCodeModel,
  metadata: KnownModelMetadata,
): ZCodeModel {
  const next = { ...model };
  const limit = { ...(model.limit ?? {}) };
  if (isBlank(limit.context) && metadata.contextWindow) {
    limit.context = metadata.contextWindow;
  }
  if (isBlank(limit.output) && metadata.maxOutputTokens) {
    limit.output = metadata.maxOutputTokens;
  }
  if (Object.keys(limit).length > 0) next.limit = limit;
  if (model.modalities === undefined && metadata.inputModalities) {
    next.modalities = {
      input: metadata.inputModalities,
      output: metadata.outputModalities ?? ["text"],
    };
  }
  if (model.reasoning === undefined && metadata.reasoning === true) {
    next.reasoning = { enabled: true };
  }
  return next;
}

const PI_EFFORT_LEVELS = PI_THINKING_LEVELS.filter((level) => level !== "off");

export function piThinkingLevelMapFromEfforts(
  efforts: readonly string[] | undefined,
): PiThinkingLevelMap | undefined {
  const supported = new Set(efforts);
  if (
    !PI_EFFORT_LEVELS.some((level) => supported.has(level)) &&
    !supported.has("none")
  ) {
    return undefined;
  }
  const map: PiThinkingLevelMap = {
    off: supported.has("none") ? "none" : null,
  };
  for (const level of PI_EFFORT_LEVELS) {
    map[level] = supported.has(level) ? level : null;
  }
  return map;
}

export interface PiProviderProtocol {
  api: string;
  baseUrl: string;
  providerId: string;
  compat: Record<string, unknown>;
}

function piCompletionsThinking({
  baseUrl,
  providerId,
  compat,
}: Omit<PiProviderProtocol, "api">): { format: string; effort: boolean } {
  const url = baseUrl.toLowerCase();
  const is = (ids: string[], hosts: string[]) =>
    ids.includes(providerId) || hosts.some((host) => url.includes(host));
  const isDeepSeek = is(["deepseek"], ["deepseek.com"]);
  const isZai = is(["zai", "zai-coding-cn"], ["api.z.ai", "open.bigmodel.cn"]);
  const isTogether = is(["together"], ["api.together.ai", "api.together.xyz"]);
  const isAntLing = is(["ant-ling"], ["api.ant-ling.com"]);
  const isOpenRouter = is(["openrouter"], ["openrouter.ai"]);
  const detectedFormat = isDeepSeek
    ? "deepseek"
    : isZai
      ? "zai"
      : isTogether
        ? "together"
        : isAntLing
          ? "ant-ling"
          : isOpenRouter
            ? "openrouter"
            : "openai";
  const detectedEffort =
    !is(["xai"], ["api.x.ai"]) &&
    !isZai &&
    !is(["moonshotai", "moonshotai-cn"], ["api.moonshot."]) &&
    !isTogether &&
    !is(["cloudflare-ai-gateway"], ["gateway.ai.cloudflare.com"]) &&
    !is(["nvidia"], ["integrate.api.nvidia.com"]) &&
    !isAntLing;
  return {
    format:
      typeof compat.thinkingFormat === "string"
        ? compat.thinkingFormat
        : detectedFormat,
    effort:
      typeof compat.supportsReasoningEffort === "boolean"
        ? compat.supportsReasoningEffort
        : detectedEffort,
  };
}

export function piSendsReasoningEffort(protocol: PiProviderProtocol): boolean {
  if (protocol.api === "openai-responses") return true;
  if (protocol.api === "mistral-conversations") return true;
  if (protocol.api !== "openai-completions") return false;
  const { format, effort } = piCompletionsThinking(protocol);
  return format === "openai" && effort;
}

export function piPresetThinkingFor(
  piThinking: KnownModelMetadata["piThinking"],
  effective: PiProviderProtocol,
): { map: PiThinkingLevelMap; missingCompat: Record<string, unknown> } | null {
  if (!piThinking || piThinking.api !== effective.api) {
    return null;
  }
  const missingCompat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(piThinking.compat ?? {})) {
    if (effective.compat[key] === undefined) missingCompat[key] = value;
    else if (JSON.stringify(effective.compat[key]) !== JSON.stringify(value)) {
      return null;
    }
  }
  if (piThinking.api === "openai-completions") {
    const preset = piCompletionsThinking({
      baseUrl: piThinking.baseUrl,
      providerId: "",
      compat: piThinking.compat ?? {},
    });
    const actual = piCompletionsThinking({
      ...effective,
      compat: { ...effective.compat, ...missingCompat },
    });
    if (preset.format !== actual.format || preset.effort !== actual.effort) {
      return null;
    }
  }
  return { map: { ...piThinking.thinkingLevelMap }, missingCompat };
}
