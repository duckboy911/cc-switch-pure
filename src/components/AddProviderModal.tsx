import { useState, type FormEvent } from "react";
import { Eye, EyeOff, X } from "lucide-react";

import {
  normalizeOptionalText,
  validateClaudeRelayForm,
  type ClaudeRelayFormErrors,
  type ClaudeRelayFormValues,
} from "@/lib/validation";
import type { ClaudeAuthField, ClaudeModelConfig, CreateProviderInput } from "@/types/provider";

interface AddProviderModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  onClose: () => void;
  onSubmit: (input: CreateProviderInput) => Promise<void>;
}

const INITIAL_VALUES: ClaudeRelayFormValues = {
  name: "",
  baseUrl: "",
  apiKey: "",
  authField: "anthropic_auth_token",
  model: "",
  sonnetModel: "",
  opusModel: "",
  haikuModel: "",
  smallFastModel: "",
};

export function AddProviderModal({
  isOpen,
  isSubmitting,
  submitError,
  onClose,
  onSubmit,
}: AddProviderModalProps) {
  const [values, setValues] = useState<ClaudeRelayFormValues>(INITIAL_VALUES);
  const [errors, setErrors] = useState<ClaudeRelayFormErrors>({});
  const [showApiKey, setShowApiKey] = useState(false);

  if (!isOpen) {
    return null;
  }

  const handleClose = () => {
    setValues(INITIAL_VALUES);
    setErrors({});
    setShowApiKey(false);
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationErrors = validateClaudeRelayForm(values);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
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

    const payload: CreateProviderInput = {
      name: values.name.trim(),
      spec: {
        target_agent: "claude_code",
        settings: {
          mode: "third_party_relay",
          base_url: values.baseUrl.trim(),
          api_key: values.apiKey.trim(),
          auth_field: values.authField,
          models,
        },
      },
    };

    try {
      await onSubmit(payload);
      setValues(INITIAL_VALUES);
      setShowApiKey(false);
    } catch {
      // Backend error is surfaced through submitError prop.
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-provider-modal-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2
              id="add-provider-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              添加 Claude Code Provider
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              当前模式：第三方中转（仅保存至本地，切换时才会写入实时配置）
            </p>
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
              placeholder="例如：主力中转站"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.name}</p>
            )}
          </div>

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
              placeholder="https://api.example.com"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.baseUrl && (
              <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.baseUrl}</p>
            )}
          </div>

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
                placeholder="sk-ant-..."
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
                onChange={(e) => setValues((prev) => ({ ...prev, sonnetModel: e.target.value }))}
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
