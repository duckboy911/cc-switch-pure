import {
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
  type ComponentProps,
} from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Form, FormField, FormItem, FormMessage } from "@/components/ui/form";
import { ImeSafeInput } from "@/components/ui/ime-safe-input";
import { Label } from "@/components/ui/label";
import JsonEditor from "@/components/JsonEditor";
import { appHas } from "@/config/appSpecs";
import { useDarkMode } from "@/hooks/useDarkMode";
import { useZcodeLiveProviderIds } from "@/hooks/useZcode";
import { useProvidersQuery } from "@/lib/query/queries";
import { providerSchema, type ProviderFormData } from "@/lib/schemas/provider";
import {
  buildLocalProxyRequestOverrides,
  formatRequestOverrideObject,
} from "@/lib/requestOverrides";
import type { AppId } from "@/lib/api";
import type { ProviderEditorInactiveField } from "@/lib/api/providers";
import {
  overlayClaudeProviderFields,
  withClaudeGatewayDefaults,
} from "@/utils/claudeEditorOverlay";
import type {
  ProviderCategory,
  ProviderMeta,
  ClaudeApiFormat,
  ClaudeStackModel,
  CodexApiFormat,
  CodexCatalogModel,
  CodexChatReasoning,
  PromptCacheRoutingMode,
  ClaudeApiKeyField,
} from "@/types";
import {
  providerPresets,
  type ProviderPreset,
} from "@/config/claudeProviderPresets";
import {
  codexProviderPresets,
  type CodexProviderPreset,
} from "@/config/codexProviderPresets";
import {
  zcodeProviderPresets,
  type ZCodeProviderPreset,
} from "@/config/zcodeProviderPresets";
import {
  applyTemplateValues,
  getApiKeyFromConfig,
  hasApiKeyField,
} from "@/utils/providerConfigUtils";
import { mergeProviderMeta } from "@/utils/providerMetaUtils";
import {
  codexApiFormatFromWireApi,
  extractCodexWireApi,
  setCodexWireApi,
  extractCodexModelName,
  setCodexModelName as setCodexModelNameInConfig,
} from "@/utils/codexConfigUtils";
import { getCodexCustomTemplate } from "@/config/codexTemplates";
import CodexConfigEditor from "./CodexConfigEditor";
import { CommonConfigEditor } from "./CommonConfigEditor";
import { ProviderPresetSelector } from "./ProviderPresetSelector";
import { BasicFormFields } from "./BasicFormFields";
import { ClaudeFormFields } from "./ClaudeFormFields";
import {
  toClaudeReasoningEffortChoice,
  type ClaudeReasoningEffortChoice,
} from "./ClaudeReasoningEffortField";
import type { DirectModeFormatNotice } from "./shared";
import {
  claudeStackModelsFromEnv,
  createClaudeStackModelRow,
  normalizeClaudeStackModels,
  type ClaudeStackModelRow,
} from "./ClaudeStackModelsField";
import { setClaudeOneMMarker } from "./hooks/useModelState";
import { useAppMode } from "@/lib/query/proxy";
import { CodexFormFields } from "./CodexFormFields";
import { ZCodeFormFields } from "./ZCodeFormFields";
import { PiProviderForm } from "./PiProviderForm";
import { DshProviderForm } from "./DshProviderForm";
import type { AppMode } from "@/types/proxy";
import {
  useProviderCategory,
  useDraftEditorProjection,
  type EditorBaseChange,
  useApiKeyState,
  useBaseUrlState,
  useModelState,
  useCodexConfigState,
  useApiKeyLink,
  useTemplateValues,
  useSpeedTestEndpoints,
  useCodexTomlValidation,
  useZcodeFormState,
  ZCODE_DEFAULT_CONFIG,
} from "./hooks";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { resolveCodexOfficialIdentity } from "@/utils/providerCapabilities";
import { normalizeEnabledCodexChatEffortParam } from "./helpers/codexChatReasoning";

const CLAUDE_DEFAULT_CONFIG = JSON.stringify({ env: {} }, null, 2);
const CODEX_DEFAULT_CONFIG = JSON.stringify({ auth: {}, config: "" }, null, 2);

type PresetEntry = {
  id: string;
  preset: ProviderPreset | CodexProviderPreset | ZCodeProviderPreset;
};

export const normalizeCodexCatalogModelsForSave = (
  models: CodexCatalogModel[],
): CodexCatalogModel[] => {
  const seen = new Set<string>();
  const normalized: CodexCatalogModel[] = [];

  for (const item of models) {
    const model = item.model.trim();
    if (!model || seen.has(model)) continue;
    seen.add(model);

    const displayName = item.displayName?.trim();
    const rawContextWindow = String(item.contextWindow ?? "").replace(
      /[^\d]/g,
      "",
    );
    const contextWindow = rawContextWindow
      ? Number.parseInt(rawContextWindow, 10)
      : undefined;

    const inputModalities = item.inputModalities?.filter(
      (m) => typeof m === "string" && m.trim(),
    );

    const baseInstructions = item.baseInstructions?.trim();
    const reasoningLevels = item.reasoningLevels
      ?.filter((level) => typeof level === "string" && level.trim())
      .map((level) => level.trim());
    const defaultReasoningLevel = item.defaultReasoningLevel?.trim();

    normalized.push({
      model,
      ...(displayName ? { displayName } : {}),
      ...(contextWindow && contextWindow > 0 ? { contextWindow } : {}),
      ...(typeof item.fast === "boolean" ? { fast: item.fast } : {}),
      ...(typeof item.lite === "boolean" ? { lite: item.lite } : {}),
      ...(typeof item.supportsParallelToolCalls === "boolean"
        ? { supportsParallelToolCalls: item.supportsParallelToolCalls }
        : {}),
      ...(inputModalities && inputModalities.length > 0
        ? { inputModalities }
        : {}),
      ...(baseInstructions ? { baseInstructions } : {}),
      ...(reasoningLevels && reasoningLevels.length > 0
        ? { reasoningLevels }
        : {}),
      ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    });
  }

  return normalized;
};

const normalizeCodexChatReasoningForSave = (
  value?: CodexChatReasoning,
): CodexChatReasoning | undefined => {
  const supportsEffort = value?.supportsEffort === true;
  const supportsThinking = value?.supportsThinking === true || supportsEffort;
  const hasExplicitConfig = value && Object.keys(value).length > 0;

  if (!supportsThinking && !supportsEffort) {
    return hasExplicitConfig
      ? {
          supportsThinking: false,
          supportsEffort: false,
          thinkingParam: "none",
          effortParam: "none",
          outputFormat: value?.outputFormat ?? "auto",
        }
      : undefined;
  }

  return {
    supportsThinking,
    supportsEffort,
    thinkingParam: supportsThinking
      ? (value?.thinkingParam ?? "thinking")
      : "none",
    effortParam: supportsEffort
      ? normalizeEnabledCodexChatEffortParam(value?.effortParam)
      : "none",
    effortValueMode: supportsEffort
      ? (value?.effortValueMode ?? "passthrough")
      : undefined,
    outputFormat: value?.outputFormat ?? "auto",
  };
};

const initialClaudeStackRows = (
  models: ClaudeStackModel[] | undefined,
): ClaudeStackModelRow[] | null =>
  models ? models.map((model) => createClaudeStackModelRow(model)) : null;

const claudeStackDefaultModel = (
  rows: ClaudeStackModel[],
): string | undefined => {
  const first = normalizeClaudeStackModels(rows)[0];
  return first && setClaudeOneMMarker(first.model, first.oneM === true);
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

type LocalProxyRequestOverridesBuildResult = ReturnType<
  typeof buildLocalProxyRequestOverrides
>;

export interface ProviderFormProps {
  appId: AppId;
  providerId?: string;
  submitLabel: string;
  onSubmit: (values: ProviderFormValues) => Promise<void> | void;
  onCancel: () => void;
  onSubmittingChange?: (isSubmitting: boolean) => void;
  onSubmitReadyChange?: (ready: boolean) => void;
  onAccountLoginChange?: (isAccountLogin: boolean) => void;
  initialData?: {
    name?: string;
    websiteUrl?: string;
    notes?: string;
    settingsConfig?: Record<string, unknown>;
    category?: ProviderCategory;
    meta?: ProviderMeta;
    icon?: string;
    iconColor?: string;
  };
  showButtons?: boolean;
  isProxyTakeover?: boolean;
  /** 编辑器里行保存着、但不随切换生效的字段（Claude Code、Codex）。 */
  inactiveFields?: ProviderEditorInactiveField[];
  /**
   * Claude 新增：当前 live 去掉当前供应商的关键字段后的样子。
   */
  claudeLiveBase?: Record<string, unknown>;
  /**
   * Codex 新增：预设或模板投影到当前配置文件上之后的内容。
   */
  onEditorBaseChange?: EditorBaseChange;
  modeView?: AppMode;
  onStackLayoutChange?: (stackLayout: boolean) => void;
}

function CodexConfigEditorWithName({
  control,
  ...props
}: Omit<ComponentProps<typeof CodexConfigEditor>, "providerName"> & {
  control: Control<ProviderFormData>;
}) {
  const providerName = useWatch({ control, name: "name" });
  return <CodexConfigEditor {...props} providerName={providerName} />;
}

export function ProviderForm(props: ProviderFormProps) {
  if (appHas(props.appId, "piFamily")) {
    return <PiProviderForm {...props} />;
  }
  if (props.appId === "dsh") {
    return <DshProviderForm {...props} />;
  }
  return <StandardProviderForm {...props} />;
}

function StandardProviderForm({
  appId,
  providerId,
  submitLabel,
  onSubmit,
  onCancel,
  onSubmittingChange,
  initialData,
  showButtons = true,
  isProxyTakeover = false,
  inactiveFields,
  claudeLiveBase,
  onEditorBaseChange,
  modeView,
  onStackLayoutChange,
}: ProviderFormProps) {
  const { t } = useTranslation();
  const isDarkMode = useDarkMode();
  const isEditMode = Boolean(initialData);
  const initialCodexOfficialIdentity =
    appId === "codex" && initialData
      ? resolveCodexOfficialIdentity(appId, {
          id: providerId ?? "",
          category: initialData.category,
          meta: initialData.meta,
          settingsConfig: initialData.settingsConfig ?? {},
        })
      : null;
  const hasExistingCodexOfficialIdentity =
    initialCodexOfficialIdentity !== null &&
    initialCodexOfficialIdentity !== "api_key";

  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    initialData ? null : "custom",
  );
  const [activePreset, setActivePreset] = useState<{
    id: string;
    category?: ProviderCategory;
  } | null>(null);
  const [isEndpointModalOpen, setIsEndpointModalOpen] = useState(false);
  const [isCodexEndpointModalOpen, setIsCodexEndpointModalOpen] =
    useState(false);

  const [draftCustomEndpoints, setDraftCustomEndpoints] = useState<string[]>(
    [],
  );
  const [endpointAutoSelect, setEndpointAutoSelect] = useState<boolean>(
    () => initialData?.meta?.endpointAutoSelect ?? true,
  );
  const [localIsFullUrl, setLocalIsFullUrl] = useState<boolean>(
    () => initialData?.meta?.isFullUrl ?? false,
  );

  const { category } = useProviderCategory({
    appId,
    selectedPresetId,
    isEditMode,
    initialCategory:
      initialData?.category ??
      (hasExistingCodexOfficialIdentity ? "official" : undefined),
  });

  const [codexChatReasoning, setCodexChatReasoning] =
    useState<CodexChatReasoning>(
      () => initialData?.meta?.codexChatReasoning ?? {},
    );
  const [claudeReasoningEffort, setClaudeReasoningEffort] =
    useState<ClaudeReasoningEffortChoice>(() =>
      toClaudeReasoningEffortChoice(initialData?.meta?.claudeReasoningEffort),
    );
  const [promptCacheRouting, setPromptCacheRouting] =
    useState<PromptCacheRoutingMode>(
      () => initialData?.meta?.promptCacheRouting ?? "auto",
    );
  const [customUserAgent, setCustomUserAgent] = useState<string>(
    () => initialData?.meta?.customUserAgent ?? "",
  );
  const [localProxyHeadersOverride, setLocalProxyHeadersOverride] =
    useState<string>(() =>
      formatRequestOverrideObject(
        initialData?.meta?.localProxyRequestOverrides?.headers,
      ),
    );
  const [localProxyBodyOverride, setLocalProxyBodyOverride] = useState<string>(
    () =>
      formatRequestOverrideObject(
        initialData?.meta?.localProxyRequestOverrides?.body,
      ),
  );
  const [claudeStackRows, setClaudeStackRows] = useState<
    ClaudeStackModelRow[] | null
  >(() => initialClaudeStackRows(initialData?.meta?.stackModels));

  const stateSyncedFor = useRef({ appId, initialData });
  useEffect(() => {
    const synced = stateSyncedFor.current;
    if (synced.appId === appId && synced.initialData === initialData) {
      return;
    }
    stateSyncedFor.current = { appId, initialData };
    setSelectedPresetId(initialData ? null : "custom");
    setActivePreset(null);

    if (!initialData) {
      setDraftCustomEndpoints([]);
    }
    setEndpointAutoSelect(initialData?.meta?.endpointAutoSelect ?? true);
    setLocalIsFullUrl(initialData?.meta?.isFullUrl ?? false);
    setCodexChatReasoning(initialData?.meta?.codexChatReasoning ?? {});
    setClaudeReasoningEffort(
      toClaudeReasoningEffortChoice(initialData?.meta?.claudeReasoningEffort),
    );
    setPromptCacheRouting(initialData?.meta?.promptCacheRouting ?? "auto");
    setCustomUserAgent(initialData?.meta?.customUserAgent ?? "");
    setLocalProxyHeadersOverride(
      formatRequestOverrideObject(
        initialData?.meta?.localProxyRequestOverrides?.headers,
      ),
    );
    setLocalProxyBodyOverride(
      formatRequestOverrideObject(
        initialData?.meta?.localProxyRequestOverrides?.body,
      ),
    );
    setClaudeStackRows(initialClaudeStackRows(initialData?.meta?.stackModels));
  }, [appId, initialData]);

  const defaultValues: ProviderFormData = useMemo(
    () => ({
      name: initialData?.name ?? "",
      websiteUrl: initialData?.websiteUrl ?? "",
      notes: initialData?.notes ?? "",
      settingsConfig: initialData?.settingsConfig
        ? JSON.stringify(initialData.settingsConfig, null, 2)
        : appId === "claude"
          ? JSON.stringify(
              overlayClaudeProviderFields(
                claudeLiveBase ?? {},
                withClaudeGatewayDefaults(
                  JSON.parse(CLAUDE_DEFAULT_CONFIG) as Record<string, unknown>,
                  "custom",
                ),
              ),
              null,
              2,
            )
          : appId === "zcode"
            ? ZCODE_DEFAULT_CONFIG
            : CODEX_DEFAULT_CONFIG,
      icon: initialData?.icon ?? "",
      iconColor: initialData?.iconColor ?? "",
    }),
    [initialData, appId, claudeLiveBase],
  );

  const form = useForm<ProviderFormData>({
    resolver: zodResolver(providerSchema),
    defaultValues,
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  const handleSettingsConfigChange = useCallback(
    (config: string) => {
      if (form.getValues("settingsConfig") === config) {
        return;
      }
      form.setValue("settingsConfig", config);
    },
    [form],
  );

  const getSettingsConfig = useCallback(
    () => form.getValues("settingsConfig"),
    [form],
  );

  const [localApiKeyField, setLocalApiKeyField] = useState<ClaudeApiKeyField>(
    () => {
      if (appId !== "claude") return "ANTHROPIC_AUTH_TOKEN";
      if (initialData?.meta?.apiKeyField) return initialData.meta.apiKeyField;
      const env = (initialData?.settingsConfig as Record<string, unknown>)
        ?.env as Record<string, unknown> | undefined;
      if (env?.ANTHROPIC_API_KEY !== undefined) return "ANTHROPIC_API_KEY";
      return "ANTHROPIC_AUTH_TOKEN";
    },
  );

  const [softIssues, setSoftIssues] = useState<string[] | null>(null);
  const [pendingFormValues, setPendingFormValues] =
    useState<ProviderFormData | null>(null);
  const [
    pendingLocalProxyRequestOverridesResult,
    setPendingLocalProxyRequestOverridesResult,
  ] = useState<LocalProxyRequestOverridesBuildResult | null>(null);
  const [isConfirmSubmitting, setIsConfirmSubmitting] = useState(false);

  useEffect(() => {
    onSubmittingChange?.(isSubmitting || isConfirmSubmitting);
  }, [isSubmitting, isConfirmSubmitting, onSubmittingChange]);

  const {
    apiKey,
    handleApiKeyChange,
    showApiKey: shouldShowApiKey,
  } = useApiKeyState({
    initialConfig: form.getValues("settingsConfig"),
    onConfigChange: handleSettingsConfigChange,
    getConfig: getSettingsConfig,
    selectedPresetId,
    category,
    appType: appId,
    apiKeyField: appId === "claude" ? localApiKeyField : undefined,
  });

  const { baseUrl, handleClaudeBaseUrlChange } = useBaseUrlState({
    appType: appId,
    category,
    settingsConfig: form.getValues("settingsConfig"),
    codexConfig: "",
    onSettingsConfigChange: handleSettingsConfigChange,
    onCodexConfigChange: () => {},
    getSettingsConfig,
  });

  const {
    claudeModel,
    defaultHaikuModel,
    defaultHaikuModelName,
    defaultSonnetModel,
    defaultSonnetModelName,
    defaultOpusModel,
    defaultOpusModelName,
    defaultFableModel,
    defaultFableModelName,
    subagentModel,
    handleModelChange,
  } = useModelState({
    settingsConfig: form.getValues("settingsConfig"),
    onConfigChange: handleSettingsConfigChange,
    getSettingsConfig,
  });

  const readSubmitTimeCredentials = useCallback(() => {
    const raw = getSettingsConfig() || "{}";
    let parsedBaseUrl: string | null = null;
    try {
      const parsed = JSON.parse(raw) as { env?: Record<string, unknown> };
      const candidate = parsed.env?.ANTHROPIC_BASE_URL;
      parsedBaseUrl = typeof candidate === "string" ? candidate.trim() : "";
    } catch {
      parsedBaseUrl = null;
    }
    return {
      baseUrl: parsedBaseUrl ?? baseUrl,
      apiKey: parsedBaseUrl === null ? apiKey : getApiKeyFromConfig(raw, appId),
    };
  }, [apiKey, appId, baseUrl, getSettingsConfig]);

  const [localApiFormat, setLocalApiFormat] = useState<ClaudeApiFormat>(() => {
    if (appId !== "claude") return "anthropic";
    return initialData?.meta?.apiFormat ?? "anthropic";
  });

  const handleApiFormatChange = useCallback((format: ClaudeApiFormat) => {
    setLocalApiFormat(format);
  }, []);

  const handleApiKeyFieldChange = useCallback(
    (field: ClaudeApiKeyField) => {
      const prev = localApiKeyField;
      setLocalApiKeyField(field);

      try {
        const raw = form.getValues("settingsConfig");
        const config = JSON.parse(raw || "{}");
        if (config?.env && prev in config.env) {
          const value = config.env[prev];
          delete config.env[prev];
          config.env[field] = value;
          const updated = JSON.stringify(config, null, 2);
          handleSettingsConfigChange(updated);
        }
      } catch {
        // ignore parse errors during editing
      }
    },
    [localApiKeyField, form, handleSettingsConfigChange],
  );

  const claudeSettingsConfig =
    appId === "claude" ? form.watch("settingsConfig") : "";
  const mappedClaudeStackRows = useMemo(() => {
    let env: Record<string, unknown> | undefined;
    try {
      env = asRecord(JSON.parse(claudeSettingsConfig || "{}").env);
    } catch {
      env = undefined;
    }
    return claudeStackModelsFromEnv(env).map((model) =>
      createClaudeStackModelRow(model),
    );
  }, [claudeSettingsConfig]);
  const shownClaudeStackRows = claudeStackRows ?? mappedClaudeStackRows;

  const handleClaudeStackRowsChange = (rows: ClaudeStackModelRow[]) => {
    setClaudeStackRows(rows);
    const next = claudeStackDefaultModel(rows);
    if (next && next !== claudeStackDefaultModel(shownClaudeStackRows)) {
      handleModelChange("ANTHROPIC_MODEL", next);
    }
  };

  const { data: appModeView } = useAppMode(
    appId,
    appHas(appId, "routeMode"),
  );
  const directModeFormatNotice: DirectModeFormatNotice | undefined =
    appModeView?.mode === "direct"
      ? providerId && providerId === appModeView.directProviderId
        ? "inUse"
        : "switch"
      : undefined;

  const {
    codexAuth,
    codexConfig,
    codexApiKey,
    codexBaseUrl,
    codexModel,
    codexSubagentModel,
    codexSubagentReasoningEffort,
    codexAgentMaxThreads,
    codexMultiAgentV2Total,
    codexCatalogModels,
    codexAutoReviewModel,
    codexAuthError,
    setCodexAuth,
    setCodexConfig,
    setCodexCatalogModels,
    setCodexAutoReviewModel,
    handleCodexApiKeyChange,
    handleCodexBaseUrlChange,
    handleCodexModelChange,
    handleCodexSubagentModelChange,
    handleCodexSubagentReasoningEffortChange,
    handleCodexAgentMaxThreadsChange,
    handleCodexConfigChange: originalHandleCodexConfigChange,
    resetCodexConfig,
  } = useCodexConfigState({ initialData });

  const initialCodexApiFormat: CodexApiFormat =
    initialData?.meta?.apiFormat === "openai_chat"
      ? "openai_chat"
      : initialData?.meta?.apiFormat === "anthropic"
        ? "anthropic"
        : initialData?.meta?.apiFormat === "openai_responses"
          ? "openai_responses"
          : (codexApiFormatFromWireApi(
              extractCodexWireApi(
                typeof initialData?.settingsConfig?.config === "string"
                  ? initialData.settingsConfig.config
                  : "",
              ),
            ) ?? "openai_responses");

  const [localCodexApiFormat, setLocalCodexApiFormat] =
    useState<CodexApiFormat>(initialCodexApiFormat);

  const initialCodexAnthropicAuthField: ClaudeApiKeyField =
    initialData?.meta?.apiKeyField === "ANTHROPIC_API_KEY"
      ? "ANTHROPIC_API_KEY"
      : "ANTHROPIC_AUTH_TOKEN";
  const [localCodexAnthropicAuthField, setLocalCodexAnthropicAuthField] =
    useState<ClaudeApiKeyField>(initialCodexAnthropicAuthField);

  const [localCodexImpersonateClaudeCode, setLocalCodexImpersonateClaudeCode] =
    useState<boolean>(initialData?.meta?.impersonateClaudeCode === true);

  const [localCodexMaxOutputTokens, setLocalCodexMaxOutputTokens] =
    useState<string>(
      typeof initialData?.meta?.maxOutputTokens === "number" &&
        initialData.meta.maxOutputTokens > 0
        ? String(initialData.meta.maxOutputTokens)
        : "",
    );

  const { configError: codexConfigError, debouncedValidate } =
    useCodexTomlValidation();

  const handleCodexConfigChange = useCallback(
    (value: string) => {
      originalHandleCodexConfigChange(value);
      debouncedValidate(value);
    },
    [originalHandleCodexConfigChange, debouncedValidate],
  );

  const ensureCodexResponsesWireApi = useCallback(() => {
    setCodexConfig((prev) => {
      const updated = setCodexWireApi(prev, "responses");
      debouncedValidate(updated);
      return updated;
    });
  }, [setCodexConfig, debouncedValidate]);

  const handleCodexApiFormatChange = useCallback(
    (format: CodexApiFormat) => {
      setLocalCodexApiFormat(format);
      ensureCodexResponsesWireApi();
    },
    [ensureCodexResponsesWireApi],
  );

  const { projectDraft } = useDraftEditorProjection(appId, onEditorBaseChange);
  const projectCodexDraft = useCallback(
    (
      auth: Record<string, unknown>,
      config: string,
      presetCategory?: string,
      meta?: ProviderMeta,
    ) =>
      projectDraft(
        { auth, config },
        presetCategory,
        (shown) =>
          setCodexConfig(typeof shown.config === "string" ? shown.config : ""),
        meta,
      ),
    [projectDraft, setCodexConfig],
  );

  useEffect(() => {
    if (appId === "codex" && !initialData && selectedPresetId === "custom") {
      const template = getCodexCustomTemplate();
      resetCodexConfig(template.auth, template.config);
      setCodexChatReasoning({});
      setPromptCacheRouting("auto");
      projectCodexDraft(template.auth, template.config);
    }
  }, [
    appId,
    initialData,
    selectedPresetId,
    resetCodexConfig,
    projectCodexDraft,
  ]);

  const formResetFor = useRef(defaultValues);
  useEffect(() => {
    if (formResetFor.current === defaultValues) return;
    formResetFor.current = defaultValues;
    form.reset(defaultValues);
  }, [defaultValues, form]);

  const presetCategoryLabels: Record<string, string> = useMemo(
    () => ({
      official: t("providerForm.categoryOfficial", {
        defaultValue: "官方",
      }),
      cn_official: t("providerForm.categoryCnOfficial", {
        defaultValue: "国内官方",
      }),
      aggregator: t("providerForm.categoryAggregation", {
        defaultValue: "聚合服务",
      }),
      third_party: t("providerForm.categoryThirdParty", {
        defaultValue: "第三方",
      }),
    }),
    [t],
  );

  const zcodeForm = useZcodeFormState({
    initialData,
    appId,
    providerId,
    onSettingsConfigChange: handleSettingsConfigChange,
  });

  const {
    data: zcodeLiveProviderIds = [],
    isLoading: isZcodeLiveProviderIdsLoading,
  } = useZcodeLiveProviderIds(appId === "zcode");

  const zcodeSettingsValue = form.watch("settingsConfig");
  useEffect(() => {
    if (appId === "zcode" && zcodeSettingsValue) {
      zcodeForm.hydrateFromJson(zcodeSettingsValue);
    }
  }, [appId, zcodeSettingsValue, zcodeForm]);

  const { data: zcodeProvidersData } = useProvidersQuery("zcode", {
    enabled: appId === "zcode",
  });
  const existingZcodeKeys = useMemo(() => {
    if (appId !== "zcode" || !zcodeProvidersData?.providers) return [];
    return Object.keys(zcodeProvidersData.providers).filter(
      (key) => key !== providerId,
    );
  }, [appId, zcodeProvidersData?.providers, providerId]);

  const additiveExistingProviderKeys = useMemo(() => {
    if (appId !== "zcode") return [];
    return Array.from(
      new Set(
        [...existingZcodeKeys, ...zcodeLiveProviderIds].filter(
          (key) => key !== providerId,
        ),
      ),
    );
  }, [appId, existingZcodeKeys, zcodeLiveProviderIds, providerId]);

  const isZcodeProviderKeyLocked = appId === "zcode" && isEditMode;

  const presetEntries = useMemo(() => {
    if (appId === "codex") {
      return codexProviderPresets
        .map<PresetEntry>((preset, index) => ({
          id: `codex-${index}`,
          preset,
        }))
        .filter((entry) => !(entry.preset as CodexProviderPreset).hidden);
    }
    if (appId === "zcode") {
      return zcodeProviderPresets.map<PresetEntry>((preset, index) => ({
        id: `zcode-${index}`,
        preset,
      }));
    }
    return providerPresets
      .map<PresetEntry>((preset, index) => ({
        id: `claude-${index}`,
        preset,
      }))
      .filter((entry) => !(entry.preset as ProviderPreset).hidden);
  }, [appId]);

  const isCodexChatFormat = localCodexApiFormat === "openai_chat";
  const isCodexOfficialProvider =
    appId === "codex" &&
    (hasExistingCodexOfficialIdentity || category === "official");

  const useStackLayout =
    (modeView ?? appModeView?.mode) === "stack" &&
    category !== "official" &&
    !isCodexOfficialProvider;
  useEffect(() => {
    onStackLayoutChange?.(useStackLayout);
    return () => onStackLayoutChange?.(false);
  }, [useStackLayout, onStackLayoutChange]);

  const {
    templateValues,
    templateValueEntries,
    selectedPreset: templatePreset,
    handleTemplateValueChange,
    validateTemplateValues,
  } = useTemplateValues({
    selectedPresetId: appId === "claude" ? selectedPresetId : null,
    presetEntries: appId === "claude" ? presetEntries : [],
    settingsConfig: form.getValues("settingsConfig"),
    getSettingsConfig,
    onConfigChange: handleSettingsConfigChange,
  });

  const shouldApplyLocalProxyRequestOverrides = category !== "official";

  const handleSubmit = async (values: ProviderFormData) => {
    const overridesResult = shouldApplyLocalProxyRequestOverrides
      ? buildLocalProxyRequestOverrides(
          localProxyHeadersOverride,
          localProxyBodyOverride,
        )
      : {};
    if (overridesResult.error) {
      toast.error(
        t("providerForm.localProxyRequestOverridesInvalid", {
          defaultValue: `本地代理请求覆盖格式错误：${overridesResult.error}`,
          error: overridesResult.error,
        }),
      );
      return;
    }

    const issues: string[] = [];

    if (appId === "zcode") {
      const zcodeKeyPattern = /^[a-zA-Z0-9:_-]+$/;
      if (!zcodeForm.zcodeProviderKey.trim()) {
        toast.error(t("zcode.providerKeyRequired"));
        return;
      }
      if (!zcodeKeyPattern.test(zcodeForm.zcodeProviderKey.trim())) {
        toast.error(t("zcode.providerKeyInvalid"));
        return;
      }
      if (!isZcodeProviderKeyLocked && isZcodeLiveProviderIdsLoading) {
        toast.error(t("zcode.providerKeyStatusLoading"));
        return;
      }
      if (
        !isZcodeProviderKeyLocked &&
        additiveExistingProviderKeys.includes(zcodeForm.zcodeProviderKey)
      ) {
        toast.error(t("zcode.providerKeyDuplicate"));
        return;
      }
      if (zcodeForm.zcodeApiKeyRequired && !zcodeForm.zcodeApiKey.trim()) {
        issues.push(t("zcode.apiKeyRequired"));
      }
      if (!zcodeForm.zcodeBaseUrl.trim()) {
        issues.push(t("zcode.baseUrlRequired"));
      }
    }

    if (appId === "claude" && templateValueEntries.length > 0) {
      const validation = validateTemplateValues();
      if (!validation.isValid && validation.missingField) {
        issues.push(
          t("providerForm.fillParameter", {
            label: validation.missingField.label,
            defaultValue: `请填写 ${validation.missingField.label}`,
          }),
        );
      }
    }

    if (!values.name.trim()) {
      issues.push(
        t("providerForm.fillSupplierName", {
          defaultValue: "请填写供应商名称",
        }),
      );
    }

    const { baseUrl: submitBaseUrl, apiKey: submitApiKey } =
      readSubmitTimeCredentials();

    if (category !== "official" && category !== "cloud_provider") {
      if (appId === "claude") {
        if (!submitBaseUrl.trim()) {
          issues.push(
            t("providerForm.endpointRequired", {
              defaultValue: "非官方供应商请填写 API 端点",
            }),
          );
        }
        if (!submitApiKey.trim()) {
          issues.push(
            t("providerForm.apiKeyRequired", {
              defaultValue: "非官方供应商请填写 API Key",
            }),
          );
        }
      } else if (appId === "codex") {
        if (!codexBaseUrl.trim()) {
          issues.push(
            t("providerForm.endpointRequired", {
              defaultValue: "非官方供应商请填写 API 端点",
            }),
          );
        }
        if (!codexApiKey.trim()) {
          issues.push(
            t("providerForm.apiKeyRequired", {
              defaultValue: "非官方供应商请填写 API Key",
            }),
          );
        }
      }

      if (useStackLayout) {
        const hasNoModels =
          appId === "claude"
            ? normalizeClaudeStackModels(shownClaudeStackRows).length === 0
            : normalizeCodexCatalogModelsForSave(codexCatalogModels).length ===
                0 && !extractCodexModelName(codexConfig ?? "");
        if (hasNoModels) {
          issues.push(
            t("providerForm.stackLayout.noModels", {
              defaultValue:
                "模型列表为空：把这家加入聚合后，模型选择器里不会多出它的模型",
            }),
          );
        }
      }
    }

    if (issues.length > 0) {
      setSoftIssues(issues);
      setPendingFormValues(values);
      setPendingLocalProxyRequestOverridesResult(overridesResult);
      return;
    }

    await performSubmit(values, overridesResult);
  };

  const performSubmit = async (
    values: ProviderFormData,
    overridesResult: LocalProxyRequestOverridesBuildResult,
  ) => {
    if (overridesResult.error) {
      toast.error(
        t("providerForm.localProxyRequestOverridesInvalid", {
          defaultValue: `本地代理请求覆盖格式错误：${overridesResult.error}`,
          error: overridesResult.error,
        }),
      );
      return;
    }

    let settingsConfig: string;

    if (appId === "codex") {
      try {
        const authJson = JSON.parse(codexAuth || "{}");
        const codexConfigForSave = codexConfig ?? "";
        let normalizedCodexConfig =
          category !== "official" && codexConfigForSave.trim()
            ? setCodexWireApi(codexConfigForSave, "responses")
            : codexConfigForSave;
        const normalizedCatalogModels =
          category !== "official"
            ? normalizeCodexCatalogModelsForSave(codexCatalogModels)
            : [];
        if (
          normalizedCatalogModels.length > 0 &&
          !extractCodexModelName(normalizedCodexConfig)
        ) {
          normalizedCodexConfig = setCodexModelNameInConfig(
            normalizedCodexConfig,
            normalizedCatalogModels[0].model,
          );
        }
        const configObj = {
          auth: authJson,
          config: normalizedCodexConfig,
        } as {
          auth: unknown;
          config: string;
          modelCatalog?: {
            models: CodexCatalogModel[];
            autoReviewModel?: string;
          };
        };
        if (normalizedCatalogModels.length > 0) {
          configObj.modelCatalog = { models: normalizedCatalogModels };
          const autoReviewModel = codexAutoReviewModel.trim();
          if (
            autoReviewModel &&
            normalizedCatalogModels.some(
              (model) => model.model === autoReviewModel,
            )
          ) {
            configObj.modelCatalog.autoReviewModel = autoReviewModel;
          }
        }
        settingsConfig = JSON.stringify(configObj);
      } catch {
        settingsConfig = values.settingsConfig.trim();
      }
    } else {
      settingsConfig = values.settingsConfig.trim();
    }

    const payload: ProviderFormValues = {
      ...values,
      name: values.name.trim(),
      websiteUrl: values.websiteUrl?.trim() ?? "",
      settingsConfig,
    };

    if (isCodexOfficialProvider) {
      payload.presetCategory = "official";
    }

    if (appId === "zcode") {
      payload.providerKey = zcodeForm.zcodeProviderKey;
    }

    if (activePreset) {
      payload.presetId = activePreset.id;
      if (activePreset.category) {
        payload.presetCategory = activePreset.category;
      }
    }

    if (!isEditMode && draftCustomEndpoints.length > 0) {
      const customEndpointsToSave: Record<
        string,
        import("@/types").CustomEndpoint
      > = draftCustomEndpoints.reduce(
        (acc, url) => {
          const now = Date.now();
          acc[url] = { url, addedAt: now, lastUsed: undefined };
          return acc;
        },
        {} as Record<string, import("@/types").CustomEndpoint>,
      );

      const mergedMeta = mergeProviderMeta(
        initialData?.meta,
        customEndpointsToSave,
      );
      if (mergedMeta !== undefined) {
        payload.meta = mergedMeta;
      }
    }

    const metaSource = payload.meta ?? initialData?.meta;
    const baseMeta: ProviderMeta | undefined = metaSource
      ? { ...metaSource }
      : undefined;
    if (isEditMode && baseMeta) {
      delete baseMeta.custom_endpoints;
    }

    const stackModels =
      appId === "claude" && category !== "official" && claudeStackRows
        ? normalizeClaudeStackModels(claudeStackRows)
        : undefined;

    const nextMeta: ProviderMeta = {
      ...(baseMeta ?? {}),
      commonConfigEnabled: initialData?.meta?.commonConfigEnabled,
      endpointAutoSelect,
      codexChatReasoning:
        appId === "codex" && category !== "official" && isCodexChatFormat
          ? normalizeCodexChatReasoningForSave(codexChatReasoning)
          : undefined,
      promptCacheRouting:
        appId === "codex" &&
        category !== "official" &&
        isCodexChatFormat &&
        promptCacheRouting !== "auto"
          ? promptCacheRouting
          : undefined,
      claudeReasoningEffort:
        appId === "claude" &&
        category !== "official" &&
        (localApiFormat === "openai_chat" ||
          localApiFormat === "openai_responses") &&
        claudeReasoningEffort !== "auto"
          ? claudeReasoningEffort
          : undefined,
      customUserAgent:
        category !== "official" ? customUserAgent.trim() || undefined : undefined,
      localProxyRequestOverrides: shouldApplyLocalProxyRequestOverrides
        ? overridesResult.overrides
        : undefined,
      apiFormat:
        appId === "claude" && category !== "official"
          ? localApiFormat
          : appId === "codex" && category !== "official"
            ? localCodexApiFormat
            : undefined,
      apiKeyField:
        appId === "claude" &&
        category !== "official" &&
        localApiKeyField !== "ANTHROPIC_AUTH_TOKEN"
          ? localApiKeyField
          : appId === "codex" &&
              category !== "official" &&
              localCodexApiFormat === "anthropic" &&
              localCodexAnthropicAuthField !== "ANTHROPIC_AUTH_TOKEN"
            ? localCodexAnthropicAuthField
            : undefined,
      impersonateClaudeCode:
        appId === "codex" &&
        category !== "official" &&
        localCodexApiFormat === "anthropic" &&
        localCodexImpersonateClaudeCode
          ? true
          : undefined,
      maxOutputTokens:
        appId === "codex" &&
        category !== "official" &&
        localCodexApiFormat === "anthropic" &&
        localCodexMaxOutputTokens.trim() !== "" &&
        Number(localCodexMaxOutputTokens) > 0
          ? Number(localCodexMaxOutputTokens)
          : undefined,
      isFullUrl:
        category !== "official" && localIsFullUrl ? true : undefined,
      stackModels,
    };

    payload.meta = nextMeta;

    await onSubmit(payload);
  };

  const shouldShowSpeedTest =
    category !== "official" && category !== "cloud_provider";

  const {
    shouldShowApiKeyLink: shouldShowClaudeApiKeyLink,
    websiteUrl: claudeWebsiteUrl,
  } = useApiKeyLink({
    appId: "claude",
    category,
    selectedPresetId,
    presetEntries,
    formWebsiteUrl: form.watch("websiteUrl") || "",
    formBaseUrl: baseUrl,
  });

  const {
    shouldShowApiKeyLink: shouldShowCodexApiKeyLink,
    websiteUrl: codexWebsiteUrl,
  } = useApiKeyLink({
    appId: "codex",
    category,
    selectedPresetId,
    presetEntries,
    formWebsiteUrl: form.watch("websiteUrl") || "",
    formBaseUrl: codexBaseUrl,
  });

  const {
    shouldShowApiKeyLink: shouldShowZcodeApiKeyLink,
    websiteUrl: zcodeWebsiteUrl,
  } = useApiKeyLink({
    appId: "zcode",
    category,
    selectedPresetId,
    presetEntries,
    formWebsiteUrl: form.watch("websiteUrl") || "",
    formBaseUrl: zcodeForm.zcodeBaseUrl,
  });

  const speedTestEndpoints = useSpeedTestEndpoints({
    appId,
    selectedPresetId,
    presetEntries,
    baseUrl,
    codexBaseUrl,
    zcodeBaseUrl: zcodeForm.zcodeBaseUrl,
    initialData,
  });

  const handlePresetChange = (value: string) => {
    setSelectedPresetId(value);
    setClaudeStackRows(null);
    if (value === "custom") {
      setActivePreset(null);
      form.reset(defaultValues);

      if (appId === "codex") {
        const template = getCodexCustomTemplate();
        resetCodexConfig(template.auth, template.config);
        setCodexChatReasoning({});
        setPromptCacheRouting("auto");
        setLocalCodexApiFormat(
          codexApiFormatFromWireApi(extractCodexWireApi(template.config)) ??
            "openai_responses",
        );
        projectCodexDraft(template.auth, template.config);
      } else if (appId === "zcode") {
        zcodeForm.resetZcodeState();
      }
      return;
    }

    const entry = presetEntries.find((item) => item.id === value);
    if (!entry) {
      return;
    }

    setActivePreset({
      id: value,
      category: entry.preset.category,
    });

    if (appId === "codex") {
      const preset = entry.preset as CodexProviderPreset;
      const auth = preset.auth ?? {};
      const config = preset.config ?? "";

      resetCodexConfig(auth, config, preset.modelCatalog ?? []);
      setCodexChatReasoning(preset.codexChatReasoning ?? {});
      setPromptCacheRouting(preset.promptCacheRouting ?? "auto");
      setLocalCodexApiFormat(
        preset.apiFormat ??
          codexApiFormatFromWireApi(extractCodexWireApi(config)) ??
          "openai_responses",
      );

      form.reset({
        name: preset.nameKey ? t(preset.nameKey) : preset.name,
        websiteUrl: preset.websiteUrl ?? "",
        settingsConfig: JSON.stringify({ auth, config }, null, 2),
        icon: preset.icon ?? "",
        iconColor: preset.iconColor ?? "",
      });
      projectCodexDraft(auth, config, preset.category);
      return;
    }

    if (appId === "zcode") {
      const preset = entry.preset as ZCodeProviderPreset;
      const config = preset.settingsConfig;

      zcodeForm.resetZcodeState(config);

      form.reset({
        name: preset.name,
        websiteUrl: preset.websiteUrl ?? "",
        settingsConfig: JSON.stringify(config, null, 2),
        icon: preset.icon ?? "",
        iconColor: preset.iconColor ?? "",
      });
      return;
    }

    const preset = entry.preset as ProviderPreset;
    const templated = applyTemplateValues(
      preset.settingsConfig,
      preset.templateValues,
    );
    const config = overlayClaudeProviderFields(
      claudeLiveBase ?? {},
      withClaudeGatewayDefaults(
        templated as Record<string, unknown>,
        preset.category,
      ),
    );

    if (preset.apiFormat) {
      setLocalApiFormat(preset.apiFormat);
    } else {
      setLocalApiFormat("anthropic");
    }
    setClaudeReasoningEffort("auto");
    setLocalApiKeyField(preset.apiKeyField ?? "ANTHROPIC_AUTH_TOKEN");
    setLocalIsFullUrl(false);

    form.reset({
      name: preset.nameKey ? t(preset.nameKey) : preset.name,
      websiteUrl: preset.websiteUrl ?? "",
      settingsConfig: JSON.stringify(config, null, 2),
      icon: preset.icon ?? "",
      iconColor: preset.iconColor ?? "",
    });
  };

  const settingsConfigErrorField = (
    <FormField
      control={form.control}
      name="settingsConfig"
      render={() => (
        <FormItem className="space-y-0">
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <>
      <Form {...form}>
        <form
          id="provider-form"
          onSubmit={form.handleSubmit(handleSubmit)}
          className="space-y-6"
        >
          {!initialData && (
            <ProviderPresetSelector
              selectedPresetId={selectedPresetId}
              presetEntries={presetEntries}
              presetCategoryLabels={presetCategoryLabels}
              onPresetChange={handlePresetChange}
              category={category}
            />
          )}

          <BasicFormFields
            form={form}
            beforeNameSlot={
              appId === "zcode" ? (
                <div className="space-y-2">
                  <Label htmlFor="zcode-key">
                    {t("zcode.providerKey", {
                      defaultValue: "Provider Key",
                    })}
                    <span className="ml-1 text-destructive">*</span>
                  </Label>
                  <ImeSafeInput
                    id="zcode-key"
                    value={zcodeForm.zcodeProviderKey}
                    onValueChange={zcodeForm.setZcodeProviderKey}
                    normalize={(v) => v.replace(/[^a-zA-Z0-9:_-]/g, "")}
                    placeholder={t("zcode.providerKeyPlaceholder", {
                      defaultValue: "my-provider",
                    })}
                    disabled={
                      isZcodeProviderKeyLocked || isZcodeLiveProviderIdsLoading
                    }
                    className={
                      (additiveExistingProviderKeys.includes(
                        zcodeForm.zcodeProviderKey,
                      ) &&
                        !isZcodeProviderKeyLocked) ||
                      (zcodeForm.zcodeProviderKey.trim() !== "" &&
                        !/^[a-zA-Z0-9:_-]+$/.test(zcodeForm.zcodeProviderKey))
                        ? "border-destructive"
                        : ""
                    }
                  />
                  {additiveExistingProviderKeys.includes(
                    zcodeForm.zcodeProviderKey,
                  ) &&
                    !isZcodeProviderKeyLocked && (
                      <p className="text-xs text-destructive">
                        {t("zcode.providerKeyDuplicate")}
                      </p>
                    )}
                  {zcodeForm.zcodeProviderKey.trim() !== "" &&
                    !/^[a-zA-Z0-9:_-]+$/.test(zcodeForm.zcodeProviderKey) && (
                      <p className="text-xs text-destructive">
                        {t("zcode.providerKeyInvalid")}
                      </p>
                    )}
                  {!(
                    additiveExistingProviderKeys.includes(
                      zcodeForm.zcodeProviderKey,
                    ) && !isZcodeProviderKeyLocked
                  ) &&
                    (zcodeForm.zcodeProviderKey.trim() === "" ||
                      /^[a-zA-Z0-9:_-]+$/.test(zcodeForm.zcodeProviderKey)) && (
                      <p className="text-xs text-fg-2">
                        {isZcodeProviderKeyLocked
                          ? t("zcode.providerKeyLockedHint")
                          : t("zcode.providerKeyHint")}
                      </p>
                    )}
                </div>
              ) : undefined
            }
          />

          {appId === "claude" && (
            <ClaudeFormFields
              providerId={providerId}
              shouldShowApiKey={
                (category !== "cloud_provider" ||
                  hasApiKeyField(form.getValues("settingsConfig"), "claude")) &&
                shouldShowApiKey(form.getValues("settingsConfig"), isEditMode)
              }
              apiKey={apiKey}
              onApiKeyChange={handleApiKeyChange}
              category={category}
              shouldShowApiKeyLink={shouldShowClaudeApiKeyLink}
              websiteUrl={claudeWebsiteUrl}
              templateValueEntries={templateValueEntries}
              templateValues={templateValues}
              templatePresetName={templatePreset?.name || ""}
              onTemplateValueChange={handleTemplateValueChange}
              shouldShowSpeedTest={shouldShowSpeedTest}
              baseUrl={baseUrl}
              onBaseUrlChange={handleClaudeBaseUrlChange}
              isEndpointModalOpen={isEndpointModalOpen}
              onEndpointModalToggle={setIsEndpointModalOpen}
              onCustomEndpointsChange={
                isEditMode ? undefined : setDraftCustomEndpoints
              }
              autoSelect={endpointAutoSelect}
              onAutoSelectChange={setEndpointAutoSelect}
              showEndpointTools
              shouldShowModelSelector={category !== "official"}
              claudeModel={claudeModel}
              defaultHaikuModel={defaultHaikuModel}
              defaultHaikuModelName={defaultHaikuModelName}
              defaultSonnetModel={defaultSonnetModel}
              defaultSonnetModelName={defaultSonnetModelName}
              defaultOpusModel={defaultOpusModel}
              defaultOpusModelName={defaultOpusModelName}
              defaultFableModel={defaultFableModel}
              defaultFableModelName={defaultFableModelName}
              subagentModel={subagentModel}
              onModelChange={handleModelChange}
              speedTestEndpoints={speedTestEndpoints}
              apiFormat={localApiFormat}
              onApiFormatChange={handleApiFormatChange}
              reasoningEffort={claudeReasoningEffort}
              onReasoningEffortChange={setClaudeReasoningEffort}
              apiKeyField={localApiKeyField}
              onApiKeyFieldChange={handleApiKeyFieldChange}
              isFullUrl={localIsFullUrl}
              onFullUrlChange={setLocalIsFullUrl}
              customUserAgent={customUserAgent}
              onCustomUserAgentChange={setCustomUserAgent}
              localProxyHeadersOverride={localProxyHeadersOverride}
              onLocalProxyHeadersOverrideChange={setLocalProxyHeadersOverride}
              localProxyBodyOverride={localProxyBodyOverride}
              onLocalProxyBodyOverrideChange={setLocalProxyBodyOverride}
              variant={useStackLayout ? "stack" : "classic"}
              directModeFormatNotice={directModeFormatNotice}
              stackModelRows={shownClaudeStackRows}
              onStackModelRowsChange={handleClaudeStackRowsChange}
            />
          )}

          {appId === "codex" && (
            <CodexFormFields
              providerId={providerId}
              codexApiKey={codexApiKey}
              onApiKeyChange={handleCodexApiKeyChange}
              category={category}
              shouldShowApiKeyLink={shouldShowCodexApiKeyLink}
              websiteUrl={codexWebsiteUrl}
              shouldShowSpeedTest={shouldShowSpeedTest}
              codexBaseUrl={codexBaseUrl}
              onBaseUrlChange={handleCodexBaseUrlChange}
              isFullUrl={localIsFullUrl}
              onFullUrlChange={setLocalIsFullUrl}
              isEndpointModalOpen={isCodexEndpointModalOpen}
              onEndpointModalToggle={setIsCodexEndpointModalOpen}
              onCustomEndpointsChange={
                isEditMode ? undefined : setDraftCustomEndpoints
              }
              autoSelect={endpointAutoSelect}
              onAutoSelectChange={setEndpointAutoSelect}
              codexModel={codexModel}
              onModelChange={handleCodexModelChange}
              subagentModel={codexSubagentModel}
              onSubagentModelChange={handleCodexSubagentModelChange}
              subagentReasoningEffort={codexSubagentReasoningEffort}
              onSubagentReasoningEffortChange={
                handleCodexSubagentReasoningEffortChange
              }
              agentMaxThreads={codexAgentMaxThreads}
              multiAgentV2Total={codexMultiAgentV2Total}
              onAgentMaxThreadsChange={handleCodexAgentMaxThreadsChange}
              apiFormat={localCodexApiFormat}
              onApiFormatChange={handleCodexApiFormatChange}
              anthropicAuthField={localCodexAnthropicAuthField}
              onAnthropicAuthFieldChange={setLocalCodexAnthropicAuthField}
              impersonateClaudeCode={localCodexImpersonateClaudeCode}
              onImpersonateClaudeCodeChange={setLocalCodexImpersonateClaudeCode}
              maxOutputTokens={localCodexMaxOutputTokens}
              onMaxOutputTokensChange={setLocalCodexMaxOutputTokens}
              codexChatReasoning={codexChatReasoning}
              onCodexChatReasoningChange={setCodexChatReasoning}
              promptCacheRouting={promptCacheRouting}
              onPromptCacheRoutingChange={setPromptCacheRouting}
              catalogModels={codexCatalogModels}
              onCatalogModelsChange={setCodexCatalogModels}
              autoReviewModel={codexAutoReviewModel}
              onAutoReviewModelChange={setCodexAutoReviewModel}
              speedTestEndpoints={speedTestEndpoints}
              customUserAgent={customUserAgent}
              onCustomUserAgentChange={setCustomUserAgent}
              localProxyHeadersOverride={localProxyHeadersOverride}
              onLocalProxyHeadersOverrideChange={setLocalProxyHeadersOverride}
              localProxyBodyOverride={localProxyBodyOverride}
              onLocalProxyBodyOverrideChange={setLocalProxyBodyOverride}
              variant={useStackLayout ? "stack" : "classic"}
              directModeFormatNotice={directModeFormatNotice}
            />
          )}

          {appId === "zcode" && (
            <ZCodeFormFields
              kind={zcodeForm.zcodeKind}
              onKindChange={zcodeForm.handleZcodeKindChange}
              name={zcodeForm.zcodeName}
              onNameChange={zcodeForm.handleZcodeNameChange}
              apiKey={zcodeForm.zcodeApiKey}
              onApiKeyChange={zcodeForm.handleZcodeApiKeyChange}
              category={category}
              shouldShowApiKeyLink={shouldShowZcodeApiKeyLink}
              websiteUrl={zcodeWebsiteUrl}
              baseUrl={zcodeForm.zcodeBaseUrl}
              onBaseUrlChange={zcodeForm.handleZcodeBaseUrlChange}
              providerId={providerId}
              speedTestEndpoints={speedTestEndpoints}
              isEndpointModalOpen={isEndpointModalOpen}
              onEndpointModalToggle={setIsEndpointModalOpen}
              onCustomEndpointsChange={
                isEditMode ? undefined : setDraftCustomEndpoints
              }
              autoSelect={endpointAutoSelect}
              onAutoSelectChange={setEndpointAutoSelect}
              models={zcodeForm.zcodeModels}
              onModelsChange={zcodeForm.handleZcodeModelsChange}
            />
          )}

          {useStackLayout ? (
            settingsConfigErrorField
          ) : appId === "codex" ? (
            <>
              <CodexConfigEditorWithName
                control={form.control}
                authValue={codexAuth}
                configValue={codexConfig}
                showRemoteCompaction={category !== "official"}
                isProxyTakeover={isProxyTakeover}
                onAuthChange={setCodexAuth}
                onConfigChange={handleCodexConfigChange}
                authError={codexAuthError}
                configError={codexConfigError}
                inactiveFields={inactiveFields}
              />
              {settingsConfigErrorField}
            </>
          ) : appId === "zcode" ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="settingsConfig">
                  {t("provider.configJson")}
                </Label>
                <JsonEditor
                  value={form.getValues("settingsConfig")}
                  onChange={handleSettingsConfigChange}
                  placeholder={`{
  "name": "my-provider",
  "kind": "anthropic",
  "enabled": true,
  "source": "custom",
  "options": {
    "baseURL": "https://api.example.com/anthropic",
    "apiKey": "your-api-key-here"
  },
  "models": {}
}`}
                  darkMode={isDarkMode}
                  rows={14}
                  showValidation={true}
                  language="json"
                />
              </div>
              {settingsConfigErrorField}
            </>
          ) : (
            <>
              <CommonConfigEditor
                value={form.getValues("settingsConfig")}
                onChange={handleSettingsConfigChange}
                inactiveFields={inactiveFields}
              />
              {settingsConfigErrorField}
            </>
          )}

          {showButtons && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={onCancel}>
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || isConfirmSubmitting}
              >
                {submitLabel}
              </Button>
            </div>
          )}
        </form>
      </Form>

      <ConfirmDialog
        isOpen={softIssues !== null && softIssues.length > 0}
        variant="info"
        title={t("providerForm.softValidation.title", {
          defaultValue: "配置存在以下问题",
        })}
        message={
          (softIssues ?? []).map((issue) => `• ${issue}`).join("\n") +
          "\n\n" +
          t("providerForm.softValidation.hint", {
            defaultValue:
              "仍要保存吗？保存后切换此供应商时可能失败，可以之后再补全。",
          })
        }
        confirmText={t("providerForm.softValidation.saveAnyway", {
          defaultValue: "仍要保存",
        })}
        cancelText={t("common.cancel")}
        onConfirm={async () => {
          if (isConfirmSubmitting) return;
          const values = pendingFormValues;
          const overridesResult = pendingLocalProxyRequestOverridesResult;
          if (!values || !overridesResult) {
            setSoftIssues(null);
            setPendingFormValues(null);
            setPendingLocalProxyRequestOverridesResult(null);
            return;
          }
          setIsConfirmSubmitting(true);
          try {
            await performSubmit(values, overridesResult);
            setSoftIssues(null);
            setPendingFormValues(null);
            setPendingLocalProxyRequestOverridesResult(null);
          } catch (error) {
            console.error("[ProviderForm] soft-confirm submit failed:", error);
          } finally {
            setIsConfirmSubmitting(false);
          }
        }}
        onCancel={() => {
          if (isConfirmSubmitting) return;
          setSoftIssues(null);
          setPendingFormValues(null);
          setPendingLocalProxyRequestOverridesResult(null);
        }}
      />
    </>
  );
}

export type ProviderFormValues = ProviderFormData & {
  presetId?: string;
  presetCategory?: ProviderCategory;
  meta?: ProviderMeta;
  providerKey?: string;
};
