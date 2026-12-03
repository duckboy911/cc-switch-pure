export type TargetAgent = "claude_code" | "codex";

export type ClaudeAuthField = "anthropic_auth_token" | "anthropic_api_key";

export type ClaudeProviderMode = "third_party_relay" | "official_api_key";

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

export type ProviderSpec = ClaudeProviderSpec;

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

export interface TargetAgentSnapshot {
  target_agent: TargetAgent;
  live_config_path: string;
  active_provider_id: string | null;
  providers: Provider[];
}
