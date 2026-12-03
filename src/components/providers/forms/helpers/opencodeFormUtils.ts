import type { OpenCodeModel } from "@/types";
import { PI_THINKING_LEVELS } from "@/config/piThinkingProfiles";
import { isPlainObject } from "@/lib/requestOverrides";

export { REQUEST_HEADER_DRAFT_PREFIX as OPENCODE_HEADER_DRAFT_PREFIX } from "./requestHeaders";
export const OPENCODE_EXTRA_OPTION_DRAFT_PREFIX = "draft-option:";

export const OPENCODE_KNOWN_MODEL_KEYS = ["name", "limit", "options"] as const;

export function isKnownModelKey(key: string): boolean {
  return OPENCODE_KNOWN_MODEL_KEYS.includes(
    key as (typeof OPENCODE_KNOWN_MODEL_KEYS)[number],
  );
}

/**
 * 模型字段的方言：DeepSeek Harness 走 pi-ai 适配器，多认 `reasoningEfforts`（档位 → 上游值）和 `compat`。
 */
export type OpenCodeModelDialect = "opencode" | "dsh";

type Modalities = { input: string[]; output?: string[] };

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isModalities(value: unknown): value is Modalities {
  return (
    isPlainObject(value) &&
    isStringList(value.input) &&
    (value.output === undefined || isStringList(value.output))
  );
}

const REASONING_EFFORT_LEVEL_SET = new Set<string>(PI_THINKING_LEVELS);

export function isReasoningEffortMap(
  value: unknown,
): value is Record<string, string | null> {
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(
      ([key, item]) =>
        REASONING_EFFORT_LEVEL_SET.has(key) &&
        (item === null || typeof item === "string"),
    )
  );
}

/** 展开区有专门控件的字段不在「模型属性」里重复；形状认不出的照旧留在那里，免得藏起来改不了。 */
function hasDedicatedControl(
  key: string,
  value: unknown,
  dialect: OpenCodeModelDialect,
): boolean {
  switch (key) {
    case "reasoning":
      return typeof value === "boolean";
    case "modalities":
      return isModalities(value);
    case "reasoningEfforts":
      return (
        dialect === "dsh" && (value === false || isReasoningEffortMap(value))
      );
    case "compat":
      return dialect === "dsh" && isPlainObject(value);
    default:
      return false;
  }
}

export function modelSupportsReasoning(
  model: OpenCodeModel,
  dialect: OpenCodeModelDialect,
): boolean {
  if (typeof model.reasoning === "boolean") return model.reasoning;
  return dialect === "dsh" && isReasoningEffortMap(model.reasoningEfforts);
}

const DSH_DEFAULT_REASONING_EFFORTS = {
  off: null,
  low: "low",
  medium: "medium",
  high: "high",
};

export function withModelReasoning(
  model: OpenCodeModel,
  enabled: boolean,
  dialect: OpenCodeModelDialect,
): OpenCodeModel {
  const next = { ...model };
  if (dialect === "dsh") {
    next.reasoning = enabled;
    next.reasoningEfforts = enabled
      ? isReasoningEffortMap(model.reasoningEfforts)
        ? model.reasoningEfforts
        : { ...DSH_DEFAULT_REASONING_EFFORTS }
      : false;
  } else if (enabled) {
    next.reasoning = true;
  } else {
    delete next.reasoning;
  }
  return next;
}

export function modelSupportsImageInput(model: OpenCodeModel): boolean {
  return (
    isModalities(model.modalities) && model.modalities.input.includes("image")
  );
}

export function withModelImageInput(
  model: OpenCodeModel,
  enabled: boolean,
): OpenCodeModel {
  const current = isModalities(model.modalities) ? model.modalities : null;
  const input = (current?.input ?? ["text"]).filter((item) => item !== "image");
  return {
    ...model,
    modalities: {
      ...current,
      input: enabled ? [...input, "image"] : input,
      output: current?.output ?? ["text"],
    },
  };
}

export function getModelExtraFields(
  model: OpenCodeModel,
  dialect: OpenCodeModelDialect = "opencode",
): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(model)) {
    if (!isKnownModelKey(k) && !hasDedicatedControl(k, v, dialect)) {
      extra[k] = typeof v === "string" ? v : JSON.stringify(v);
    }
  }
  return extra;
}
