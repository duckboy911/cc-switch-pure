import type { ClaudeAuthField, ClaudeProviderMode } from "@/types/provider";

export interface ClaudeProviderFormValues {
  mode: ClaudeProviderMode;
  name: string;
  baseUrl: string;
  apiKey: string;
  authField: ClaudeAuthField;
  model: string;
  sonnetModel: string;
  opusModel: string;
  haikuModel: string;
  smallFastModel: string;
}

export interface ClaudeProviderFormErrors {
  name?: string;
  baseUrl?: string;
  apiKey?: string;
}

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0 &&
      !parsed.hostname.startsWith(".") &&
      !parsed.hostname.endsWith(".")
    );
  } catch {
    return false;
  }
}

export function validateClaudeProviderForm(
  values: ClaudeProviderFormValues,
): ClaudeProviderFormErrors {
  const errors: ClaudeProviderFormErrors = {};

  if (!values.name.trim()) {
    errors.name = "请输入 Provider 名称";
  }

  if (values.mode === "third_party_relay" && !isValidHttpUrl(values.baseUrl)) {
    errors.baseUrl = "请输入有效的 HTTP(S) 接口地址";
  }

  if (!values.apiKey.trim()) {
    errors.apiKey = "请输入 API 密钥";
  }

  return errors;
}

export function normalizeOptionalText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
