import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, X } from "lucide-react";

import { targetAgentLabel } from "@/lib/agent";
import {
  normalizeOptionalText,
  validateClaudeProviderForm,
  validateCodexProviderForm,
  type ProviderFormErrors,
} from "@/lib/validation";
import type {
  ClaudeAuthField,
  ClaudeModelConfig,
  ClaudeProviderSettings,
  CodexProviderSettings,
  CreateProviderInput,
  Provider,
  ProviderMode,
  ProviderSpec,
  TargetAgent,
  UpdateProviderInput,
} from "@/types/provider";

interface ProviderFormModalProps {
  isOpen: boolean;
  targetAgent: TargetAgent;
  editingProvider: Provider | null;
  isEditingActive: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  onClose: () => void;
  onCreate: (input: CreateProviderInput) => Promise<void>;
  onUpdate: (input: UpdateProviderInput) => Promise<void>;
}

interface ProviderFormState {
  mode: ProviderMode;
  name: string;
  baseUrl: string;
  apiKey: string;
  authField: ClaudeAuthField;
  wireApi: string;
  model: string;
  sonnetModel: string;
  opusModel: string;
  haikuModel: string;
  smallFastModel: string;
  modelReasoningEffort: string;
}

const STANDARD_WIRE_APIS = ["responses", "chat"] as const;
const STANDARD_REASONING_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;

const INITIAL_VALUES: ProviderFormState = {
  mode: "third_party_relay",
  name: "",
  baseUrl: "",
  apiKey: "",
  authField: "anthropic_auth_token",
  wireApi: "responses",
  model: "",
  sonnetModel: "",
  opusModel: "",
  haikuModel: "",
  smallFastModel: "",
  modelReasoningEffort: "",
};

function formValuesFromProvider(provider: Provider | null): ProviderFormState {
  if (!provider) {
    return INITIAL_VALUES;
  }

  if (provider.spec.target_agent === "claude_code") {
    const settings = provider.spec.settings;
    const models = settings.models;

    if (settings.mode === "official_api_key") {
      return {
        ...INITIAL_VALUES,
        mode: "official_api_key",
        name: provider.name,
        apiKey: settings.api_key,
        model: models.model ?? "",
        sonnetModel: models.sonnet_model ?? "",
        opusModel: models.opus_model ?? "",
        haikuModel: models.haiku_model ?? "",
        smallFastModel: models.small_fast_model ?? "",
      };
    }

    return {
      ...INITIAL_VALUES,
      mode: "third_party_relay",
      name: provider.name,
      baseUrl: settings.base_url,
      apiKey: settings.api_key,
      authField: settings.auth_field,
      model: models.model ?? "",
      sonnetModel: models.sonnet_model ?? "",
      opusModel: models.opus_model ?? "",
      haikuModel: models.haiku_model ?? "",
      smallFastModel: models.small_fast_model ?? "",
    };
  }

  const settings = provider.spec.settings;
  if (settings.mode === "official_api_key") {
    return {
      ...INITIAL_VALUES,
      mode: "official_api_key",
      name: provider.name,
      apiKey: settings.api_key,
      model: settings.model ?? "",
      modelReasoningEffort: settings.model_reasoning_effort ?? "",
    };
  }

  return {
    ...INITIAL_VALUES,
    mode: "third_party_relay",
    name: provider.name,
    baseUrl: settings.base_url,
    apiKey: settings.api_key,
    wireApi: settings.wire_api || "responses",
    model: settings.model ?? "",
    modelReasoningEffort: settings.model_reasoning_effort ?? "",
  };
}

function buildClaudeModelsPayload(values: ProviderFormState): ClaudeModelConfig {
  const models: ClaudeModelConfig = {};
  const model = normalizeOptionalText(values.model);
  const sonnet = normalizeOptionalText(values.sonnetModel);
  const opus = normalizeOptionalText(values.opusModel);
  const haiku = normalizeOptionalText(values.haikuModel);
  const smallFast = normalizeOptionalText(values.smallFastModel);

  if (model) {
    models.model = model;
  }
  if (sonnet) {
    models.sonnet_model = sonnet;
  }
  if (opus) {
    models.opus_model = opus;
  }
  if (haiku) {
    models.haiku_model = haiku;
  }
  if (smallFast) {
    models.small_fast_model = smallFast;
  }

  return models;
}

function buildClaudeSettingsPayload(values: ProviderFormState): ClaudeProviderSettings {
  const models = buildClaudeModelsPayload(values);
  if (values.mode === "official_api_key") {
    return {
      mode: "official_api_key",
      api_key: values.apiKey.trim(),
      models,
    };
  }

  return {
    mode: "third_party_relay",
    base_url: values.baseUrl.trim(),
    api_key: values.apiKey.trim(),
    auth_field: values.authField,
    models,
  };
}

function buildCodexSettingsPayload(values: ProviderFormState): CodexProviderSettings {
  const model = normalizeOptionalText(values.model);
  const reasoningEffort = normalizeOptionalText(values.modelReasoningEffort);

  if (values.mode === "official_api_key") {
    const payload: CodexProviderSettings = {
      mode: "official_api_key",
      api_key: values.apiKey.trim(),
    };
    if (model) {
      payload.model = model;
    }
    if (reasoningEffort) {
      payload.model_reasoning_effort = reasoningEffort;
    }
    return payload;
  }

  const wireApi = values.wireApi.trim() || "responses";
  const payload: CodexProviderSettings = {
    mode: "third_party_relay",
    base_url: values.baseUrl.trim(),
    api_key: values.apiKey.trim(),
    wire_api: wireApi,
  };
  if (model) {
    payload.model = model;
  }
  if (reasoningEffort) {
    payload.model_reasoning_effort = reasoningEffort;
  }
  return payload;
}

function buildProviderSpec(agent: TargetAgent, values: ProviderFormState): ProviderSpec {
  if (agent === "claude_code") {
    return {
      target_agent: "claude_code",
      settings: buildClaudeSettingsPayload(values),
    };
  }

  return {
    target_agent: "codex",
    settings: buildCodexSettingsPayload(values),
  };
}

export function ProviderFormModal({
  isOpen,
  targetAgent,
  editingProvider,
  isEditingActive,
  isSubmitting,
  submitError,
  onClose,
  onCreate,
  onUpdate,
}: ProviderFormModalProps) {
  const [values, setValues] = useState<ProviderFormState>(() =>
    formValuesFromProvider(editingProvider),
  );
  const [errors, setErrors] = useState<ProviderFormErrors>({});
  const [showApiKey, setShowApiKey] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setValues(formValuesFromProvider(editingProvider));
      setErrors({});
      setShowApiKey(false);
    }
  }, [isOpen, editingProvider, targetAgent]);

  if (!isOpen) {
    return null;
  }

  const effectiveAgent: TargetAgent = editingProvider
    ? editingProvider.spec.target_agent
    : targetAgent;
  const agentLabel = targetAgentLabel(effectiveAgent);
  const isEditMode = editingProvider !== null;
  const dialogTitle = isEditMode ? `编辑 ${agentLabel} Provider` : `添加 ${agentLabel} Provider`;
  const subtitle = isEditMode
    ? isEditingActive
      ? "当前为生效 Provider，保存后将立即更新实时配置中的核心连接字段"
      : "仅更新本地保存的配置，不会修改当前实时配置"
    : "仅保存至本地，切换时才会写入实时配置";

  const hasCustomWireApi =
    values.wireApi.length > 0 &&
    !STANDARD_WIRE_APIS.includes(values.wireApi as (typeof STANDARD_WIRE_APIS)[number]);
  const hasCustomReasoningEffort =
    values.modelReasoningEffort.length > 0 &&
    !STANDARD_REASONING_EFFORTS.includes(
      values.modelReasoningEffort as (typeof STANDARD_REASONING_EFFORTS)[number],
    );

  const handleModeChange = (nextMode: ProviderMode) => {
    setValues((prev) => ({ ...prev, mode: nextMode }));
    if (nextMode === "official_api_key") {
      setErrors((prev) => {
        if (!prev.baseUrl && !prev.wireApi) {
          return prev;
        }
        const next = { ...prev };
        delete next.baseUrl;
        delete next.wireApi;
        return next;
      });
    }
  };

  const handleClose = () => {
    setValues(INITIAL_VALUES);
    setErrors({});
    setShowApiKey(false);
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationErrors =
      effectiveAgent === "claude_code"
        ? validateClaudeProviderForm(values)
        : validateCodexProviderForm(values);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    const spec = buildProviderSpec(effectiveAgent, values);

    try {
      if (editingProvider) {
        await onUpdate({
          id: editingProvider.id,
          name: values.name.trim(),
          spec,
        });
      } else {
        await onCreate({
          name: values.name.trim(),
          spec,
        });
      }
      setValues(INITIAL_VALUES);
      setShowApiKey(false);
    } catch {
      // Backend error is surfaced through submitError prop; preserve user edits.
    }
  };

  const namePlaceholder =
    effectiveAgent === "claude_code"
      ? values.mode === "official_api_key"
        ? "例如：Anthropic 官方"
        : "例如：主力中转站"
      : values.mode === "official_api_key"
        ? "例如：OpenAI 官方"
        : "例如：主力 Codex 中转";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-form-modal-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2
              id="provider-form-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              {dialogTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="关闭对话框"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {submitError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
          >
            {submitError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              连接模式
            </span>
            <div
              role="radiogroup"
              aria-label="连接模式"
              className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
            >
              <button
                type="button"
                role="radio"
                aria-checked={values.mode === "third_party_relay"}
                onClick={() => handleModeChange("third_party_relay")}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                  values.mode === "third_party_relay"
                    ? "bg-white text-indigo-700 shadow-sm dark:bg-slate-950 dark:text-indigo-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                第三方中转
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={values.mode === "official_api_key"}
                onClick={() => handleModeChange("official_api_key")}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                  values.mode === "official_api_key"
                    ? "bg-white text-amber-700 shadow-sm dark:bg-slate-950 dark:text-amber-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                官方 API Key
              </button>
            </div>
            {effectiveAgent === "claude_code" && values.mode === "official_api_key" && (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                官方直连模式将写入 ANTHROPIC_API_KEY，并自动清除 ANTHROPIC_BASE_URL 与
                ANTHROPIC_AUTH_TOKEN。
              </p>
            )}
            {effectiveAgent === "codex" && values.mode === "official_api_key" && (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                官方直连模式将清除 model_provider 与 [model_providers.custom]，并将 OPENAI_API_KEY
                写入 auth.json（保留其余字段）。
              </p>
            )}
            {effectiveAgent === "codex" && values.mode === "third_party_relay" && (
              <p className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-300">
                第三方中转模式将写入 [model_providers.custom]（使用
                experimental_bearer_token），不会修改 auth.json。
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="provider-name"
              className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              名称
            </label>
            <input
              id="provider-name"
              type="text"
              value={values.name}
              onChange={(e) => setValues((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={namePlaceholder}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.name}</p>
            )}
          </div>

          {values.mode === "third_party_relay" && (
            <div>
              <label
                htmlFor="provider-base-url"
                className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                接口地址 (Base URL)
              </label>
              <input
                id="provider-base-url"
                type="url"
                value={values.baseUrl}
                onChange={(e) => setValues((prev) => ({ ...prev, baseUrl: e.target.value }))}
                placeholder={
                  effectiveAgent === "codex"
                    ? "https://api.example.com/v1"
                    : "https://api.example.com"
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {errors.baseUrl && (
                <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.baseUrl}</p>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="provider-api-key"
              className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              API 密钥
            </label>
            <div className="relative">
              <input
                id="provider-api-key"
                type={showApiKey ? "text" : "password"}
                value={values.apiKey}
                onChange={(e) => setValues((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder={effectiveAgent === "codex" ? "sk-..." : "sk-ant-..."}
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-10 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((prev) => !prev)}
                aria-label={showApiKey ? "隐藏 API 密钥" : "显示 API 密钥"}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showApiKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {errors.apiKey && (
              <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.apiKey}</p>
            )}
          </div>

          {effectiveAgent === "claude_code" ? (
            <>
              {values.mode === "third_party_relay" && (
                <div>
                  <label
                    htmlFor="provider-auth-field"
                    className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    鉴权字段
                  </label>
                  <select
                    id="provider-auth-field"
                    value={values.authField}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        authField: e.target.value as ClaudeAuthField,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="anthropic_auth_token">ANTHROPIC_AUTH_TOKEN（默认）</option>
                    <option value="anthropic_api_key">ANTHROPIC_API_KEY</option>
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="provider-model"
                  className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  主模型 (ANTHROPIC_MODEL)
                </label>
                <input
                  id="provider-model"
                  type="text"
                  value={values.model}
                  onChange={(e) => setValues((prev) => ({ ...prev, model: e.target.value }))}
                  placeholder="可选，例如 claude-sonnet-4-5"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                <legend className="px-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  分级模型覆盖（可选）
                </legend>

                <div>
                  <label
                    htmlFor="provider-sonnet-model"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Sonnet 模型 (ANTHROPIC_DEFAULT_SONNET_MODEL)
                  </label>
                  <input
                    id="provider-sonnet-model"
                    type="text"
                    value={values.sonnetModel}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, sonnetModel: e.target.value }))
                    }
                    placeholder="可选"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="provider-opus-model"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Opus 模型 (ANTHROPIC_DEFAULT_OPUS_MODEL)
                  </label>
                  <input
                    id="provider-opus-model"
                    type="text"
                    value={values.opusModel}
                    onChange={(e) => setValues((prev) => ({ ...prev, opusModel: e.target.value }))}
                    placeholder="可选"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="provider-haiku-model"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Haiku 模型 (ANTHROPIC_DEFAULT_HAIKU_MODEL)
                  </label>
                  <input
                    id="provider-haiku-model"
                    type="text"
                    value={values.haikuModel}
                    onChange={(e) => setValues((prev) => ({ ...prev, haikuModel: e.target.value }))}
                    placeholder="可选"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="provider-small-fast-model"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    轻量快速模型 (ANTHROPIC_SMALL_FAST_MODEL)
                  </label>
                  <input
                    id="provider-small-fast-model"
                    type="text"
                    value={values.smallFastModel}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, smallFastModel: e.target.value }))
                    }
                    placeholder="可选"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </fieldset>
            </>
          ) : (
            <>
              {values.mode === "third_party_relay" && (
                <div>
                  <label
                    htmlFor="codex-wire-api"
                    className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    协议类型 (wire_api)
                  </label>
                  <select
                    id="codex-wire-api"
                    value={values.wireApi}
                    onChange={(e) => setValues((prev) => ({ ...prev, wireApi: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="responses">responses（默认）</option>
                    <option value="chat">chat</option>
                    {hasCustomWireApi && <option value={values.wireApi}>{values.wireApi}</option>}
                  </select>
                  {errors.wireApi && (
                    <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                      {errors.wireApi}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="codex-model"
                  className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  模型 (model)
                </label>
                <input
                  id="codex-model"
                  type="text"
                  value={values.model}
                  onChange={(e) => setValues((prev) => ({ ...prev, model: e.target.value }))}
                  placeholder="可选，例如 gpt-5.4"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="codex-reasoning-effort"
                  className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  推理强度 (model_reasoning_effort)
                </label>
                <select
                  id="codex-reasoning-effort"
                  value={values.modelReasoningEffort}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, modelReasoningEffort: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">默认（不设置）</option>
                  {STANDARD_REASONING_EFFORTS.map((level) => (
                    <option key={level} value={level}>
                      {level}
                    </option>
                  ))}
                  {hasCustomReasoningEffort && (
                    <option value={values.modelReasoningEffort}>
                      {values.modelReasoningEffort}
                    </option>
                  )}
                </select>
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? "保存中..." : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
