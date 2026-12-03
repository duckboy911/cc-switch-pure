export type TargetAgent = "claude_code" | "codex";

export type ProviderMode = "third_party_relay" | "official_api_key";

export type ClaudeAuthField = "anthropic_auth_token" | "anthropic_api_key";

export type ClaudeProviderMode = ProviderMode;

export type CodexProviderMode = ProviderMode;

export interface ClaudeModelConfig {
  model?: string;
  sonnet_model?: string;
  opus_model?: string;
  haiku_model?: string;
  small_fast_model?: string;
}

export interface ClaudeThirdPartyRelaySettings {
  mode: "third_party_relay";
  base_url: string;
  api_key: string;
  auth_field: ClaudeAuthField;
  models: ClaudeModelConfig;
}

export interface ClaudeOfficialApiKeySettings {
  mode: "official_api_key";
  api_key: string;
  models: ClaudeModelConfig;
}

export type ClaudeProviderSettings =
  | ClaudeThirdPartyRelaySettings
  | ClaudeOfficialApiKeySettings;

export interface ClaudeProviderSpec {
  target_agent: "claude_code";
  settings: ClaudeProviderSettings;
}

export interface CodexThirdPartyRelaySettings {
  mode: "third_party_relay";
  base_url: string;
  api_key: string;
  wire_api: string;
  model?: string;
  model_reasoning_effort?: string;
}

export interface CodexOfficialApiKeySettings {
  mode: "official_api_key";
  api_key: string;
  model?: string;
  model_reasoning_effort?: string;
}

export type CodexProviderSettings =
  | CodexThirdPartyRelaySettings
  | CodexOfficialApiKeySettings;

export interface CodexProviderSpec {
  target_agent: "codex";
  settings: CodexProviderSettings;
}

export type ProviderSpec = ClaudeProviderSpec | CodexProviderSpec;

export interface Provider {
  id: string;
  name: string;
  spec: ProviderSpec;
}

export interface CreateProviderInput {
  name: string;
  spec: ProviderSpec;
}

export interface UpdateProviderInput {
  id: string;
  name: string;
  spec: ProviderSpec;
}

export type ConfigDriftKind =
  | "owned_fields_mismatch"
  | "live_config_missing"
  | "live_config_unreadable";

export interface ConfigDrift {
  kind: ConfigDriftKind;
  summary: string;
  changed_fields: string[];
}

export interface TargetAgentSnapshot {
  target_agent: TargetAgent;
  live_config_path: string;
  active_provider_id: string | null;
  providers: Provider[];
  config_drift: ConfigDrift | null;
}
