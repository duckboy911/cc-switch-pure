import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Globe,
  KeyRound,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";

import { maskApiKey } from "@/lib/masking";
import type {
  ClaudeAuthField,
  ClaudeModelConfig,
  CodexProviderSettings,
  ConfigDrift,
  Provider,
} from "@/types/provider";

interface ProviderCardProps {
  provider: Provider;
  isActive: boolean;
  configDrift: ConfigDrift | null;
  isSwitching: boolean;
  isDuplicating: boolean;
  isReapplying: boolean;
  onSwitch: (provider: Provider) => void;
  onReapply: () => void;
  onEdit: (provider: Provider) => void;
  onDuplicate: (provider: Provider) => void;
  onDeleteRequest: (provider: Provider) => void;
}

interface CardPresentation {
  isOfficial: boolean;
  endpointText: string;
  apiKey: string;
  credentialBadges: string[];
  modelEntries: Array<{ label: string; value: string }>;
}

function authFieldLabel(field: ClaudeAuthField): string {
  return field === "anthropic_auth_token" ? "ANTHROPIC_AUTH_TOKEN" : "ANTHROPIC_API_KEY";
}

function collectClaudeModelEntries(
  models: ClaudeModelConfig,
): Array<{ label: string; value: string }> {
  const entries: Array<{ label: string; value: string }> = [];
  if (models.model) {
    entries.push({ label: "主模型", value: models.model });
  }
  if (models.sonnet_model) {
    entries.push({ label: "Sonnet", value: models.sonnet_model });
  }
  if (models.opus_model) {
    entries.push({ label: "Opus", value: models.opus_model });
  }
  if (models.haiku_model) {
    entries.push({ label: "Haiku", value: models.haiku_model });
  }
  if (models.small_fast_model) {
    entries.push({ label: "Small/Fast", value: models.small_fast_model });
  }
  return entries;
}

function collectCodexModelEntries(
  settings: CodexProviderSettings,
): Array<{ label: string; value: string }> {
  const entries: Array<{ label: string; value: string }> = [];
  if (settings.model) {
    entries.push({ label: "模型", value: settings.model });
  }
  if (settings.model_reasoning_effort) {
    entries.push({ label: "推理强度", value: settings.model_reasoning_effort });
  }
  return entries;
}

function describeProvider(provider: Provider): CardPresentation {
  if (provider.spec.target_agent === "claude_code") {
    const settings = provider.spec.settings;
    const isOfficial = settings.mode === "official_api_key";
    return {
      isOfficial,
      endpointText: isOfficial ? "Anthropic 官方接口（默认）" : settings.base_url,
      apiKey: settings.api_key,
      credentialBadges: [
        isOfficial ? "ANTHROPIC_API_KEY" : authFieldLabel(settings.auth_field),
      ],
      modelEntries: collectClaudeModelEntries(settings.models),
    };
  }

  const settings = provider.spec.settings;
  if (settings.mode === "official_api_key") {
    return {
      isOfficial: true,
      endpointText: "OpenAI 官方接口（内置 openai）",
      apiKey: settings.api_key,
      credentialBadges: ["OPENAI_API_KEY (auth.json)"],
      modelEntries: collectCodexModelEntries(settings),
    };
  }

  return {
    isOfficial: false,
    endpointText: settings.base_url,
    apiKey: settings.api_key,
    credentialBadges: ["experimental_bearer_token", `wire_api: ${settings.wire_api}`],
    modelEntries: collectCodexModelEntries(settings),
  };
}

export function ProviderCard({
  provider,
  isActive,
  configDrift,
  isSwitching,
  isDuplicating,
  isReapplying,
  onSwitch,
  onReapply,
  onEdit,
  onDuplicate,
  onDeleteRequest,
}: ProviderCardProps) {
  const presentation = describeProvider(provider);
  const hasDrift = isActive && configDrift !== null;

  return (
    <article
      data-testid={`provider-card-${provider.id}`}
      className={`rounded-xl border p-4 transition-colors ${
        hasDrift
          ? "border-amber-500/80 bg-amber-50/40 dark:border-amber-500/60 dark:bg-amber-950/20"
          : isActive
            ? "border-emerald-500/70 bg-emerald-50/50 dark:border-emerald-500/50 dark:bg-emerald-950/20"
            : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
              {provider.name}
            </h3>
            {presentation.isOfficial ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                官方 API Key
              </span>
            ) : (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                第三方中转
              </span>
            )}
            {isActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                当前生效
              </span>
            )}
            {hasDrift && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                检测到外部修改
              </span>
            )}
          </div>

          <div className="space-y-1.5 text-sm text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span className={presentation.isOfficial ? "text-xs" : "truncate font-mono text-xs"}>
                {presentation.endpointText}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="font-mono text-xs">{maskApiKey(presentation.apiKey)}</span>
              </span>
              {presentation.credentialBadges.map((badge) => (
                <span
                  key={badge}
                  className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  {badge}
                </span>
              ))}
            </div>

            {presentation.modelEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Cpu className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                {presentation.modelEntries.map((entry) => (
                  <span
                    key={entry.label}
                    className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {entry.label}: <span className="font-mono">{entry.value}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          {isActive ? (
            <span className="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
              已生效
            </span>
          ) : (
            <button
              type="button"
              disabled={isSwitching}
              onClick={() => onSwitch(provider)}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSwitching ? "切换中..." : "切换"}
            </button>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onEdit(provider)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              编辑
            </button>
            <button
              type="button"
              disabled={isDuplicating}
              onClick={() => onDuplicate(provider)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {isDuplicating ? "复制中..." : "复制"}
            </button>
            <button
              type="button"
              aria-disabled={isActive}
              title={
                isActive
                  ? "无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除"
                  : "删除该 Provider"
              }
              onClick={() => onDeleteRequest(provider)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                isActive
                  ? "cursor-not-allowed text-slate-400 dark:text-slate-600"
                  : "text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              删除
            </button>
          </div>
        </div>
      </div>

      {hasDrift && configDrift && (
        <div
          role="region"
          aria-label="配置漂移提醒"
          data-testid="config-drift-banner"
          className="mt-3 flex flex-col gap-2.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 space-y-1">
            <p className="font-medium">{configDrift.summary}</p>
            <p className="text-amber-800/90 dark:text-amber-300/90">
              本地保存的 Provider 配置不会被外部修改覆盖；可一键重新应用核心连接字段。
            </p>
            {configDrift.changed_fields.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-amber-700 dark:text-amber-300">差异字段：</span>
                {configDrift.changed_fields.map((field) => (
                  <span
                    key={field}
                    className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] text-amber-900 dark:bg-amber-900/60 dark:text-amber-200"
                  >
                    {field}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={isReapplying}
            onClick={onReapply}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {isReapplying ? "应用中..." : "重新应用"}
          </button>
        </div>
      )}
    </article>
  );
}
