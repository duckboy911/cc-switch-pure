import { CheckCircle2, Cpu, Globe, KeyRound } from "lucide-react";

import { maskApiKey } from "@/lib/masking";
import type { ClaudeAuthField, ClaudeModelConfig, Provider } from "@/types/provider";

interface ProviderCardProps {
  provider: Provider;
  isActive: boolean;
  isSwitching: boolean;
  onSwitch: (provider: Provider) => void;
}

function authFieldLabel(field: ClaudeAuthField): string {
  return field === "anthropic_auth_token" ? "ANTHROPIC_AUTH_TOKEN" : "ANTHROPIC_API_KEY";
}

function collectModelEntries(models: ClaudeModelConfig): Array<{ label: string; value: string }> {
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

export function ProviderCard({
  provider,
  isActive,
  isSwitching,
  onSwitch,
}: ProviderCardProps) {
  const settings = provider.spec.settings;
  const modelEntries = collectModelEntries(settings.models);

  return (
    <article
      data-testid={`provider-card-${provider.id}`}
      className={`rounded-xl border p-4 transition-colors ${
        isActive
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
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              第三方中转
            </span>
            {isActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                当前生效
              </span>
            )}
          </div>

          <div className="space-y-1.5 text-sm text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="truncate font-mono text-xs">{settings.base_url}</span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="font-mono text-xs">{maskApiKey(settings.api_key)}</span>
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {authFieldLabel(settings.auth_field)}
              </span>
            </div>

            {modelEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Cpu className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                {modelEntries.map((entry) => (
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

        <div className="shrink-0">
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
        </div>
      </div>
    </article>
  );
}
