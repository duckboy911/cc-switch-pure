export interface ClaudeRelayFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  authField: "anthropic_auth_token" | "anthropic_api_key";
  model: string;
  sonnetModel: string;
  opusModel: string;
  haikuModel: string;
  smallFastModel: string;
}

export interface ClaudeRelayFormErrors {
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
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export function validateClaudeRelayForm(
  values: ClaudeRelayFormValues,
): ClaudeRelayFormErrors {
  const errors: ClaudeRelayFormErrors = {};

  if (!values.name.trim()) {
    errors.name = "请输入 Provider 名称";
  }

  if (!isValidHttpUrl(values.baseUrl)) {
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
