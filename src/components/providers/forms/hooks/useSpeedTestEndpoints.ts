import { useMemo } from "react";
import type { AppId } from "@/lib/api";
import type { ProviderPreset } from "@/config/claudeProviderPresets";
import type { CodexProviderPreset } from "@/config/codexProviderPresets";
import type { ZCodeProviderPreset } from "@/config/zcodeProviderPresets";
import type { ProviderMeta, EndpointCandidate } from "@/types";
import { extractCodexBaseUrl } from "@/utils/codexConfigUtils";

type PresetEntry = {
  id: string;
  preset: ProviderPreset | CodexProviderPreset | ZCodeProviderPreset;
};

interface UseSpeedTestEndpointsProps {
  appId: AppId;
  selectedPresetId: string | null;
  presetEntries: PresetEntry[];
  baseUrl: string;
  codexBaseUrl: string;
  zcodeBaseUrl?: string;
  initialData?: {
    settingsConfig?: Record<string, unknown>;
    meta?: ProviderMeta;
  };
}

/**
 * 收集端点测速弹窗的初始端点列表
 */
export function useSpeedTestEndpoints({
  appId,
  selectedPresetId,
  presetEntries,
  baseUrl,
  codexBaseUrl,
  zcodeBaseUrl = "",
  initialData,
}: UseSpeedTestEndpointsProps) {
  const claudeEndpoints = useMemo<EndpointCandidate[]>(() => {
    if (appId !== "claude") return [];

    const map = new Map<string, EndpointCandidate>();
    const add = (url?: string, isCustom = false) => {
      if (!url) return;
      const sanitized = url.trim().replace(/\/+$/, "");
      if (!sanitized || map.has(sanitized)) return;
      map.set(sanitized, { url: sanitized, isCustom });
    };

    if (baseUrl) {
      add(baseUrl);
    }

    if (initialData && typeof initialData.settingsConfig === "object") {
      const configEnv = initialData.settingsConfig as {
        env?: { ANTHROPIC_BASE_URL?: string };
      };
      if (typeof configEnv.env?.ANTHROPIC_BASE_URL === "string") {
        add(configEnv.env.ANTHROPIC_BASE_URL);
      }
    }

    if (selectedPresetId && selectedPresetId !== "custom") {
      const entry = presetEntries.find((item) => item.id === selectedPresetId);
      if (entry) {
        const preset = entry.preset as ProviderPreset;
        const presetEnv = preset.settingsConfig as {
          env?: { ANTHROPIC_BASE_URL?: string };
        };
        add(presetEnv?.env?.ANTHROPIC_BASE_URL);
        if (preset.endpointCandidates) {
          preset.endpointCandidates.forEach((url) => add(url));
        }
      }
    }

    return Array.from(map.values());
  }, [appId, baseUrl, initialData, selectedPresetId, presetEntries]);

  const codexEndpoints = useMemo<EndpointCandidate[]>(() => {
    if (appId !== "codex") return [];

    const map = new Map<string, EndpointCandidate>();
    const add = (url?: string, isCustom = false) => {
      if (!url) return;
      const sanitized = url.trim().replace(/\/+$/, "");
      if (!sanitized || map.has(sanitized)) return;
      map.set(sanitized, { url: sanitized, isCustom });
    };

    if (codexBaseUrl) {
      add(codexBaseUrl);
    }

    const initialCodexConfig = initialData?.settingsConfig as
      | { config?: string }
      | undefined;
    const configStr = initialCodexConfig?.config ?? "";
    const extractedBaseUrl = extractCodexBaseUrl(configStr);
    if (extractedBaseUrl) {
      add(extractedBaseUrl);
    }

    if (selectedPresetId && selectedPresetId !== "custom") {
      const entry = presetEntries.find((item) => item.id === selectedPresetId);
      if (entry) {
        const preset = entry.preset as CodexProviderPreset;
        const presetConfig = preset.config || "";
        const presetBaseUrl = extractCodexBaseUrl(presetConfig);
        if (presetBaseUrl) {
          add(presetBaseUrl);
        }
        if (preset.endpointCandidates) {
          preset.endpointCandidates.forEach((url) => add(url));
        }
      }
    }

    return Array.from(map.values());
  }, [appId, codexBaseUrl, initialData, selectedPresetId, presetEntries]);

  const zcodeEndpoints = useMemo<EndpointCandidate[]>(() => {
    if (appId !== "zcode") return [];

    const map = new Map<string, EndpointCandidate>();
    const add = (url?: string, isCustom = false) => {
      if (!url) return;
      const sanitized = url.trim().replace(/\/+$/, "");
      if (!sanitized || map.has(sanitized)) return;
      map.set(sanitized, { url: sanitized, isCustom });
    };

    if (zcodeBaseUrl) {
      add(zcodeBaseUrl);
    }

    if (initialData && typeof initialData.settingsConfig === "object") {
      const options = (
        initialData.settingsConfig as { options?: { baseURL?: string } }
      ).options;
      if (typeof options?.baseURL === "string") {
        add(options.baseURL);
      }
    }

    if (selectedPresetId && selectedPresetId !== "custom") {
      const entry = presetEntries.find((item) => item.id === selectedPresetId);
      if (entry) {
        const preset = entry.preset as ZCodeProviderPreset;
        add(preset.settingsConfig?.options?.baseURL);
      }
    }

    return Array.from(map.values());
  }, [appId, zcodeBaseUrl, initialData, selectedPresetId, presetEntries]);

  if (appId === "codex") return codexEndpoints;
  if (appId === "zcode") return zcodeEndpoints;
  return claudeEndpoints;
}
