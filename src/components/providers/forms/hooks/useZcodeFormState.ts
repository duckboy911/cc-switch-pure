import { useState, useCallback, useRef } from "react";
import type { ZCodeModel, ZCodeProviderConfig } from "@/types";
import {
  ZCODE_DEFAULT_KIND,
  ZCODE_DEFAULT_CONFIG,
  extractZcodeConfigExtras,
  extractZcodeOptionExtras,
  parseZcodeConfig,
} from "../helpers/zcodeFormUtils";

interface UseZcodeFormStateParams {
  initialData?: {
    settingsConfig?: Record<string, unknown>;
  };
  appId: string;
  providerId?: string;
  onSettingsConfigChange: (config: string) => void;
}

export interface ZcodeFormState {
  zcodeProviderKey: string;
  setZcodeProviderKey: (key: string) => void;
  zcodeKind: string;
  zcodeName: string;
  zcodeApiKey: string;
  zcodeBaseUrl: string;
  zcodeModels: Record<string, ZCodeModel>;
  zcodeApiKeyRequired: boolean;
  handleZcodeKindChange: (kind: string) => void;
  handleZcodeNameChange: (name: string) => void;
  handleZcodeApiKeyChange: (apiKey: string) => void;
  handleZcodeBaseUrlChange: (baseUrl: string) => void;
  handleZcodeModelsChange: (models: Record<string, ZCodeModel>) => void;
  resetZcodeState: (config?: ZCodeProviderConfig) => void;
  hydrateFromJson: (json: string) => void;
}

interface ZcodeFieldState {
  kind: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  models: Record<string, ZCodeModel>;
  enabled: boolean | null;
  source: string | undefined;
}

export function useZcodeFormState({
  initialData,
  appId,
  providerId,
  onSettingsConfigChange,
}: UseZcodeFormStateParams): ZcodeFormState {
  const initialZcodeConfig =
    appId === "zcode" ? parseZcodeConfig(initialData?.settingsConfig) : null;
  const initialZcodeOptions = initialZcodeConfig?.options || {};

  const initialExtras =
    appId === "zcode"
      ? extractZcodeConfigExtras(initialData?.settingsConfig)
      : {};

  const initialFields: ZcodeFieldState = {
    kind: initialZcodeConfig?.kind || ZCODE_DEFAULT_KIND,
    name: initialZcodeConfig?.name || "",
    apiKey:
      typeof initialZcodeOptions.apiKey === "string"
        ? initialZcodeOptions.apiKey
        : "",
    baseUrl:
      typeof initialZcodeOptions.baseURL === "string"
        ? initialZcodeOptions.baseURL
        : "",
    models: initialZcodeConfig?.models || {},
    enabled:
      initialZcodeConfig?.enabled === undefined
        ? null
        : initialZcodeConfig.enabled,
    source: initialZcodeConfig?.source,
  };

  const [zcodeProviderKey, setZcodeProviderKey] = useState<string>(
    appId === "zcode" ? providerId || "" : "",
  );
  const [fields, setFields] = useState<ZcodeFieldState>(
    appId === "zcode"
      ? initialFields
      : {
          kind: ZCODE_DEFAULT_KIND,
          name: "",
          apiKey: "",
          baseUrl: "",
          models: {},
          enabled: null,
          source: undefined,
        },
  );

  const [zcodeApiKeyRequired] = useState<boolean>(() => {
    if (appId !== "zcode") return false;
    if (!initialData?.settingsConfig) return false;
    return Object.prototype.hasOwnProperty.call(initialZcodeOptions, "apiKey");
  });

  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  const lastEmittedRef = useRef<string | null>(null);
  const extrasRef = useRef(initialExtras);
  const optionExtrasRef = useRef(
    appId === "zcode" ? extractZcodeOptionExtras(initialZcodeOptions) : {},
  );

  const emitConfig = useCallback(
    (next: ZcodeFieldState) => {
      const options: Record<string, unknown> = {
        ...optionExtrasRef.current,
        baseURL: next.baseUrl.trim().replace(/\/+$/, ""),
        apiKey: next.apiKey,
      };

      const config: ZCodeProviderConfig = {
        ...extrasRef.current,
        kind: next.kind,
        options: options as ZCodeProviderConfig["options"],
        models: next.models,
      };
      if (next.name) config.name = next.name;
      config.enabled = next.enabled === null ? true : next.enabled;
      config.source = next.source ?? "custom";

      const emitted = JSON.stringify(config, null, 2);
      lastEmittedRef.current = emitted;
      onSettingsConfigChange(emitted);
    },
    [onSettingsConfigChange],
  );

  const hydrateFromJson = useCallback((json: string) => {
    if (lastEmittedRef.current === json) return;
    lastEmittedRef.current = json;
    try {
      const parsed = JSON.parse(json) as ZCodeProviderConfig;
      const options = parsed.options || {};
      setFields((prev) => ({
        ...prev,
        kind: parsed.kind || ZCODE_DEFAULT_KIND,
        name: parsed.name || "",
        baseUrl: typeof options.baseURL === "string" ? options.baseURL : "",
        apiKey: typeof options.apiKey === "string" ? options.apiKey : "",
        models: parsed.models || {},
        enabled: parsed.enabled === undefined ? null : parsed.enabled,
        source: parsed.source,
      }));
      extrasRef.current = extractZcodeConfigExtras(parsed);
      optionExtrasRef.current = extractZcodeOptionExtras(options);
    } catch {
      // Partial JSON while editing
    }
  }, []);

  const updateFields = useCallback(
    (patch: Partial<ZcodeFieldState>) => {
      const next: ZcodeFieldState = { ...fieldsRef.current, ...patch };
      fieldsRef.current = next;
      setFields(next);
      emitConfig(next);
    },
    [emitConfig],
  );

  const handleZcodeKindChange = useCallback(
    (kind: string) => updateFields({ kind }),
    [updateFields],
  );
  const handleZcodeNameChange = useCallback(
    (name: string) => updateFields({ name }),
    [updateFields],
  );
  const handleZcodeApiKeyChange = useCallback(
    (apiKey: string) => updateFields({ apiKey }),
    [updateFields],
  );
  const handleZcodeBaseUrlChange = useCallback(
    (baseUrl: string) => updateFields({ baseUrl }),
    [updateFields],
  );
  const handleZcodeModelsChange = useCallback(
    (models: Record<string, ZCodeModel>) => updateFields({ models }),
    [updateFields],
  );

  const resetZcodeState = useCallback((config?: ZCodeProviderConfig) => {
    const next: ZcodeFieldState = {
      kind: config?.kind || ZCODE_DEFAULT_KIND,
      name: config?.name || "",
      baseUrl: config?.options?.baseURL || "",
      apiKey: config?.options?.apiKey || "",
      models: config?.models || {},
      enabled: config?.enabled === undefined ? null : config.enabled,
      source: config?.source,
    };
    extrasRef.current = extractZcodeConfigExtras(config);
    optionExtrasRef.current = extractZcodeOptionExtras(config?.options);
    fieldsRef.current = next;
    setZcodeProviderKey("");
    setFields(next);
  }, []);

  return {
    zcodeProviderKey,
    setZcodeProviderKey,
    zcodeKind: fields.kind,
    zcodeName: fields.name,
    zcodeApiKey: fields.apiKey,
    zcodeBaseUrl: fields.baseUrl,
    zcodeModels: fields.models,
    zcodeApiKeyRequired,
    handleZcodeKindChange,
    handleZcodeNameChange,
    handleZcodeApiKeyChange,
    handleZcodeBaseUrlChange,
    handleZcodeModelsChange,
    resetZcodeState,
    hydrateFromJson,
  };
}

export { ZCODE_DEFAULT_CONFIG };
