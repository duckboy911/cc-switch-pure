import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { HoverTip } from "@/components/ui/hover-tip";
import { FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { toast } from "@/lib/toast";
import {
  ChevronDown,
  ChevronRight,
  Download,
  GripVertical,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import EndpointSpeedTest from "./EndpointSpeedTest";
import {
  ApiKeySection,
  DirectModeFormatWarning,
  EndpointField,
  FullUrlToggle,
  GptContextWindowHint,
  ModelDropdown,
  type DirectModeFormatNotice,
} from "./shared";
import {
  REASONING_LEVELS as CODEX_REASONING_LEVELS,
  ReasoningLevelsPicker,
} from "./shared/ReasoningLevelsPicker";
import {
  fetchModelsForConfig,
  modelFetchRequestHeaders,
  showFetchModelsError,
  type FetchedModel,
} from "@/lib/api/model-fetch";
import { CustomUserAgentField } from "./CustomUserAgentField";
import {
  FetchedModelPicker,
  type FetchedModelSelection,
} from "./FetchedModelPicker";
import { LocalProxyRequestOverridesField } from "./LocalProxyRequestOverridesField";
import { cn } from "@/lib/utils";
import { useCommittableRef } from "@/hooks/useLatestRef";
import { normalizeEnabledCodexChatEffortParam } from "./helpers/codexChatReasoning";
import type {
  ClaudeApiKeyField,
  CodexApiFormat,
  CodexCatalogModel,
  CodexChatReasoning,
  PromptCacheRoutingMode,
  ProviderCategory,
} from "@/types";
import type { AppId } from "@/lib/api";

interface EndpointCandidate {
  url: string;
}

interface CodexFormFieldsProps {
  appId?: AppId;
  providerId?: string;
  // API Key
  codexApiKey: string;
  onApiKeyChange: (key: string) => void;
  category?: ProviderCategory;
  shouldShowApiKeyLink: boolean;
  websiteUrl: string;

  // Base URL
  shouldShowSpeedTest: boolean;
  codexBaseUrl: string;
  onBaseUrlChange: (url: string) => void;
  isFullUrl: boolean;
  onFullUrlChange: (value: boolean) => void;
  isEndpointModalOpen: boolean;
  onEndpointModalToggle: (open: boolean) => void;
  onCustomEndpointsChange?: (endpoints: string[]) => void;
  autoSelect: boolean;
  onAutoSelectChange: (checked: boolean) => void;

  // Default model (config.toml top-level `model`)
  codexModel?: string;
  onModelChange?: (model: string) => void;

  // Subagent defaults (config.toml `[agents]`).
  subagentModel?: string;
  onSubagentModelChange?: (model: string) => void;
  subagentReasoningEffort?: string;
  onSubagentReasoningEffortChange?: (effort: string) => void;
  // Sub-agent concurrency limit (config.toml `[agents] max_threads`).
  agentMaxThreads?: string;
  multiAgentV2Total?: number;
  onAgentMaxThreadsChange?: (value: string) => void;

  // API Format
  apiFormat: CodexApiFormat;
  onApiFormatChange: (format: CodexApiFormat) => void;
  // Auth field for the Anthropic Messages upstream (only used when apiFormat === "anthropic")
  anthropicAuthField: ClaudeApiKeyField;
  onAnthropicAuthFieldChange: (value: ClaudeApiKeyField) => void;
  // Anthropic path: whether to emulate the Claude Code client
  impersonateClaudeCode: boolean;
  onImpersonateClaudeCodeChange: (value: boolean) => void;
  // Anthropic path: output ceiling override (empty string = use default). Digits only.
  maxOutputTokens: string;
  onMaxOutputTokensChange: (value: string) => void;
  codexChatReasoning?: CodexChatReasoning;
  onCodexChatReasoningChange?: (value: CodexChatReasoning) => void;
  promptCacheRouting: PromptCacheRoutingMode;
  onPromptCacheRoutingChange: (value: PromptCacheRoutingMode) => void;

  // Model Catalog
  catalogModels?: CodexCatalogModel[];
  onCatalogModelsChange?: (models: CodexCatalogModel[]) => void;
  autoReviewModel?: string;
  onAutoReviewModelChange?: (model: string) => void;

  // Speed Test Endpoints
  speedTestEndpoints: EndpointCandidate[];

  // Local proxy User-Agent & request overrides
  customUserAgent: string;
  onCustomUserAgentChange: (value: string) => void;
  localProxyHeadersOverride: string;
  onLocalProxyHeadersOverrideChange: (value: string) => void;
  localProxyBodyOverride: string;
  onLocalProxyBodyOverrideChange: (value: string) => void;

  variant?: "classic" | "stack";
  directModeFormatNotice?: DirectModeFormatNotice;
}

type CodexCatalogRow = CodexCatalogModel & { rowId: string };

function createCatalogRow(seed?: Partial<CodexCatalogModel>): CodexCatalogRow {
  return {
    rowId: crypto.randomUUID(),
    model: seed?.model ?? "",
    displayName: seed?.displayName ?? "",
    contextWindow: seed?.contextWindow ?? "",
    ...(typeof seed?.fast === "boolean" ? { fast: seed.fast } : {}),
    ...(typeof seed?.lite === "boolean" ? { lite: seed.lite } : {}),
    ...(seed?.supportsParallelToolCalls !== undefined
      ? { supportsParallelToolCalls: seed.supportsParallelToolCalls }
      : {}),
    ...(seed?.inputModalities ? { inputModalities: seed.inputModalities } : {}),
    ...(seed?.baseInstructions
      ? { baseInstructions: seed.baseInstructions }
      : {}),
    ...(seed?.reasoningLevels && seed.reasoningLevels.length > 0
      ? { reasoningLevels: seed.reasoningLevels }
      : {}),
    ...(seed?.defaultReasoningLevel
      ? { defaultReasoningLevel: seed.defaultReasoningLevel }
      : {}),
  };
}

function withDefaultModelFirst<T extends CodexCatalogModel>(
  models: T[],
  defaultModel: string,
): T[] {
  const target = defaultModel.trim();
  const index = target
    ? models.findIndex((model) => model.model.trim() === target)
    : -1;
  if (index <= 0) return models;
  return [models[index], ...models.filter((_, i) => i !== index)];
}

export function reorderCatalogRows<T extends { rowId: string; model: string }>(
  rows: T[],
  activeId: string,
  overId: string,
  currentDefault: string | null,
): { rows: T[]; defaultModel?: string } | null {
  const from = rows.findIndex((row) => row.rowId === activeId);
  const to = rows.findIndex((row) => row.rowId === overId);
  if (from === -1 || to === -1 || from === to) return null;
  const next = arrayMove(rows, from, to);
  if (currentDefault === null) return { rows: next };
  const first = next.map((row) => row.model.trim()).find(Boolean);
  return first && first !== currentDefault
    ? { rows: next, defaultModel: first }
    : { rows: next };
}

const verticalOnly: Modifier[] = [({ transform }) => ({ ...transform, x: 0 })];

function SortableCatalogRow({
  id,
  canDrag,
  children,
}: {
  id: string;
  canDrag: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !canDrag });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        position: "relative",
        zIndex: isDragging ? 10 : undefined,
      }}
      className={cn(
        "flex items-start gap-1",
        isDragging && "rounded-control bg-surface shadow-v7-md",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        disabled={!canDrag}
        className="flex h-8 w-4 shrink-0 cursor-grab items-center justify-center text-fg-3 hover:text-fg-1 active:cursor-grabbing disabled:invisible"
        aria-label={t("provider.dragHandle", { defaultValue: "拖拽排序" })}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function catalogRowsMatchModels(
  rows: CodexCatalogModel[],
  models: CodexCatalogModel[],
): boolean {
  if (rows.length !== models.length) return false;
  return rows.every((row, i) => {
    const incoming = models[i];
    return (
      row.model === (incoming.model ?? "") &&
      (row.displayName ?? "") === (incoming.displayName ?? "") &&
      String(row.contextWindow ?? "") ===
        String(incoming.contextWindow ?? "") &&
      (row.fast ?? null) === (incoming.fast ?? null) &&
      (row.lite ?? null) === (incoming.lite ?? null) &&
      (row.supportsParallelToolCalls ?? null) ===
        (incoming.supportsParallelToolCalls ?? null) &&
      (row.baseInstructions ?? "") === (incoming.baseInstructions ?? "") &&
      JSON.stringify(row.inputModalities ?? []) ===
        JSON.stringify(incoming.inputModalities ?? []) &&
      JSON.stringify(row.reasoningLevels ?? []) ===
        JSON.stringify(incoming.reasoningLevels ?? []) &&
      (row.defaultReasoningLevel ?? "") ===
        (incoming.defaultReasoningLevel ?? "")
    );
  });
}

const EFFORT_INHERIT = "__inherit__";
const CATALOG_TIERS = ["fast", "lite"] as const;
type CatalogTier = (typeof CATALOG_TIERS)[number];
const TIER_DEFAULT = "__default__";
const AUTO_REVIEW_DEFAULT = "__codex_default__";
const CODEX_AUTO_REVIEW_MODEL = "codex-auto-review";

export function CodexFormFields({
  appId = "codex",
  providerId,
  codexApiKey,
  onApiKeyChange,
  category,
  shouldShowApiKeyLink,
  websiteUrl,
  shouldShowSpeedTest,
  codexBaseUrl,
  onBaseUrlChange,
  isFullUrl,
  onFullUrlChange,
  isEndpointModalOpen,
  onEndpointModalToggle,
  onCustomEndpointsChange,
  autoSelect,
  onAutoSelectChange,
  codexModel = "",
  onModelChange,
  subagentModel = "",
  onSubagentModelChange,
  subagentReasoningEffort = "",
  onSubagentReasoningEffortChange,
  agentMaxThreads = "",
  multiAgentV2Total,
  onAgentMaxThreadsChange,
  apiFormat,
  onApiFormatChange,
  anthropicAuthField,
  onAnthropicAuthFieldChange,
  impersonateClaudeCode,
  onImpersonateClaudeCodeChange,
  maxOutputTokens,
  onMaxOutputTokensChange,
  codexChatReasoning = {},
  onCodexChatReasoningChange,
  promptCacheRouting,
  onPromptCacheRoutingChange,
  catalogModels = [],
  autoReviewModel = "",
  onAutoReviewModelChange,
  onCatalogModelsChange,
  speedTestEndpoints,
  customUserAgent,
  onCustomUserAgentChange,
  localProxyHeadersOverride,
  onLocalProxyHeadersOverrideChange,
  localProxyBodyOverride,
  onLocalProxyBodyOverrideChange,
  variant = "classic",
  directModeFormatNotice,
}: CodexFormFieldsProps) {
  const { t } = useTranslation();

  const [fetchedModels, setFetchedModels] = useState<FetchedModel[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const fetchModelsSeqRef = useRef(0);

  useEffect(() => {
    fetchModelsSeqRef.current += 1;
    setFetchedModels((prev) => (prev.length === 0 ? prev : []));
  }, [
    codexBaseUrl,
    isFullUrl,
    codexApiKey,
    customUserAgent,
    localProxyHeadersOverride,
  ]);

  const isChatFormat = apiFormat === "openai_chat";
  const isAnthropicFormat = apiFormat === "anthropic";
  const canEditCatalog = Boolean(onCatalogModelsChange);
  const firstRowIsDefault = canEditCatalog && category !== "official";
  const canEditReasoning = Boolean(onCodexChatReasoningChange);
  const supportsThinking =
    codexChatReasoning.supportsThinking === true ||
    codexChatReasoning.supportsEffort === true;
  const supportsEffort = codexChatReasoning.supportsEffort === true;

  const hasRequestOverrides = Boolean(
    localProxyHeadersOverride.trim() || localProxyBodyOverride.trim(),
  );
  const hasAnyAdvancedValue =
    !!customUserAgent ||
    hasRequestOverrides ||
    isAnthropicFormat ||
    supportsThinking ||
    supportsEffort ||
    promptCacheRouting !== "auto" ||
    !!maxOutputTokens ||
    isFullUrl;
  const [advancedExpanded, setAdvancedExpanded] = useState(hasAnyAdvancedValue);

  useEffect(() => {
    if (hasAnyAdvancedValue) {
      setAdvancedExpanded(true);
    }
  }, [hasAnyAdvancedValue]);

  const [stackAdvancedExpanded, setStackAdvancedExpanded] = useState(
    isFullUrl || !!customUserAgent || hasRequestOverrides,
  );

  const orderCatalogModels = (models: CodexCatalogModel[]) =>
    firstRowIsDefault ? withDefaultModelFirst(models, codexModel) : models;

  const [catalogRows, setCatalogRows] = useState<CodexCatalogRow[]>(() =>
    orderCatalogModels(catalogModels).map((m) => createCatalogRow(m)),
  );

  const lastSentModelsRef = useRef<CodexCatalogModel[]>(
    orderCatalogModels(catalogModels),
  );

  useEffect(() => {
    const models = orderCatalogModels(catalogModels);
    setCatalogRows((current) => {
      if (catalogRowsMatchModels(current, models)) return current;
      return models.map((m) => createCatalogRow(m));
    });
    lastSentModelsRef.current = models;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogModels]);

  useEffect(() => {
    if (!onCatalogModelsChange) return;
    const next: CodexCatalogModel[] = catalogRows.map(
      ({ rowId: _rowId, ...rest }) => rest,
    );
    if (catalogRowsMatchModels(catalogRows, lastSentModelsRef.current)) return;
    lastSentModelsRef.current = next;
    onCatalogModelsChange(next);
  }, [catalogRows, onCatalogModelsChange]);

  useEffect(() => {
    if (!firstRowIsDefault) return;
    const ordered = withDefaultModelFirst(catalogRows, codexModel);
    if (ordered === catalogRows) return;
    lastSentModelsRef.current = ordered.map(
      ({ rowId: _rowId, ...rest }) => rest,
    );
    setCatalogRows(ordered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codexModel, firstRowIsDefault]);

  const handleReasoningThinkingChange = useCallback(
    (checked: boolean) => {
      if (!onCodexChatReasoningChange) return;
      onCodexChatReasoningChange({
        ...codexChatReasoning,
        supportsThinking: checked,
        supportsEffort: checked ? codexChatReasoning.supportsEffort : false,
      });
    },
    [codexChatReasoning, onCodexChatReasoningChange],
  );

  const handleReasoningEffortChange = useCallback(
    (checked: boolean) => {
      if (!onCodexChatReasoningChange) return;
      onCodexChatReasoningChange({
        ...codexChatReasoning,
        supportsThinking: checked ? true : codexChatReasoning.supportsThinking,
        supportsEffort: checked,
        effortParam: checked
          ? normalizeEnabledCodexChatEffortParam(codexChatReasoning.effortParam)
          : "none",
      });
    },
    [codexChatReasoning, onCodexChatReasoningChange],
  );

  const receiveFetchedModels = useCallback((models: FetchedModel[]) => {
    setFetchedModels(models);
    return models.length;
  }, []);

  const runModelFetch = useCallback(
    <T,>(
      fetchModels: () => Promise<T>,
      receiveModels: (models: T) => number,
      errorLogMessage: string,
      getEmptyMessage?: (models: T) => string,
    ) => {
      const seq = ++fetchModelsSeqRef.current;
      setIsFetchingModels(true);
      fetchModels()
        .then((models) => {
          if (seq !== fetchModelsSeqRef.current) return;
          const count = receiveModels(models);
          if (count === 0) {
            toast.info(
              getEmptyMessage?.(models) ?? t("providerForm.fetchModelsEmpty"),
            );
          } else if (!canEditCatalog) {
            toast.success(t("providerForm.fetchModelsSuccess", { count }));
          }
        })
        .catch((err) => {
          if (seq !== fetchModelsSeqRef.current) return;
          console.warn(errorLogMessage, err);
          showFetchModelsError(err, t);
        })
        .finally(() => setIsFetchingModels(false));
    },
    [canEditCatalog, t],
  );

  const handleFetchModels = useCallback(() => {
    if (!codexBaseUrl || !codexApiKey) {
      showFetchModelsError(null, t, {
        hasApiKey: !!codexApiKey,
        hasBaseUrl: !!codexBaseUrl,
      });
      return;
    }
    runModelFetch(
      () =>
        fetchModelsForConfig(
          codexBaseUrl,
          codexApiKey,
          isFullUrl,
          undefined,
          customUserAgent,
          {
            requestHeaders: modelFetchRequestHeaders(localProxyHeadersOverride),
          },
        ),
      receiveFetchedModels,
      "[ModelFetch] Failed:",
    );
  }, [
    runModelFetch,
    receiveFetchedModels,
    codexBaseUrl,
    codexApiKey,
    isFullUrl,
    customUserAgent,
    localProxyHeadersOverride,
    t,
  ]);

  const [catalogRowsRef, commitCatalogRows] = useCommittableRef(
    catalogRows,
    setCatalogRows,
  );

  const trimmedDefaultModel = codexModel.trim();
  const defaultRowIndex = trimmedDefaultModel
    ? catalogRows.findIndex((row) => row.model.trim() === trimmedDefaultModel)
    : 0;
  const linkedDefaultIndex =
    firstRowIsDefault && trimmedDefaultModel ? defaultRowIndex : -1;

  const seedWithDefaultModel = useCallback(
    (additions: CodexCatalogRow[]): CodexCatalogRow[] => {
      if (!firstRowIsDefault || !trimmedDefaultModel) return additions;
      const ordered = withDefaultModelFirst(additions, trimmedDefaultModel);
      if (ordered[0]?.model.trim() === trimmedDefaultModel) return ordered;
      return [
        createCatalogRow({
          model: trimmedDefaultModel,
          displayName: trimmedDefaultModel,
        }),
        ...additions,
      ];
    },
    [firstRowIsDefault, trimmedDefaultModel],
  );

  const handleAddCatalogRow = useCallback(() => {
    if (!onCatalogModelsChange) return;
    const rows = catalogRowsRef.current;
    const added =
      rows.length === 0
        ? seedWithDefaultModel([createCatalogRow()])
        : [createCatalogRow()];
    commitCatalogRows([...rows, ...added]);
  }, [
    catalogRowsRef,
    commitCatalogRows,
    onCatalogModelsChange,
    seedWithDefaultModel,
  ]);

  const handleUpdateCatalogRow = useCallback(
    (index: number, patch: Partial<CodexCatalogModel>) => {
      if (patch.model !== undefined && index === linkedDefaultIndex) {
        onModelChange?.(patch.model);
      }
      setCatalogRows((current) =>
        current.map((row, i) => (i === index ? { ...row, ...patch } : row)),
      );
    },
    [linkedDefaultIndex, onModelChange],
  );

  const handleSelectFetchedCatalogModel = useCallback(
    (rowId: string, modelId: string) => {
      const rows = catalogRowsRef.current;
      if (rows.findIndex((row) => row.rowId === rowId) === linkedDefaultIndex) {
        onModelChange?.(modelId);
      }
      commitCatalogRows(
        rows.map((row) =>
          row.rowId === rowId
            ? {
                ...row,
                model: modelId,
                displayName: row.displayName?.trim()
                  ? row.displayName
                  : modelId,
              }
            : row,
        ),
      );
    },
    [catalogRowsRef, commitCatalogRows, linkedDefaultIndex, onModelChange],
  );

  const handleRemoveCatalogRow = useCallback(
    (index: number) => {
      if (index === linkedDefaultIndex) {
        const next = catalogRows
          .filter((_, i) => i !== index)
          .map((row) => row.model.trim())
          .find(Boolean);
        if (next) onModelChange?.(next);
      }
      setCatalogRows((current) => current.filter((_, i) => i !== index));
    },
    [catalogRows, linkedDefaultIndex, onModelChange],
  );

  const catalogDragSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleCatalogDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      if (!over) return;
      const result = reorderCatalogRows(
        catalogRowsRef.current,
        String(active.id),
        String(over.id),
        linkedDefaultIndex >= 0 ? trimmedDefaultModel : null,
      );
      if (!result) return;
      if (result.defaultModel) onModelChange?.(result.defaultModel);
      commitCatalogRows(result.rows);
    },
    [
      catalogRowsRef,
      commitCatalogRows,
      linkedDefaultIndex,
      onModelChange,
      trimmedDefaultModel,
    ],
  );

  const handleApplyFetchedCatalogRows = useCallback(
    ({ add, remove }: FetchedModelSelection) => {
      const current = catalogRowsRef.current;
      const removed = new Set(remove);
      const kept = current.filter((row) => !removed.has(row.model.trim()));
      const configured = new Set(kept.map((row) => row.model.trim()));
      const picked = add
        .filter((id) => !configured.has(id))
        .map((id) => createCatalogRow({ model: id, displayName: id }));
      const additions =
        current.length === 0 ? seedWithDefaultModel(picked) : picked;
      const next = [...kept, ...additions];
      if (linkedDefaultIndex >= 0 && removed.has(trimmedDefaultModel)) {
        const first = next.map((row) => row.model.trim()).find(Boolean);
        if (first) onModelChange?.(first);
      }
      commitCatalogRows(next);
    },
    [
      catalogRowsRef,
      commitCatalogRows,
      linkedDefaultIndex,
      onModelChange,
      seedWithDefaultModel,
      trimmedDefaultModel,
    ],
  );

  const defaultModelSuggestions = useMemo<FetchedModel[]>(() => {
    const seen = new Set<string>();
    const suggestions: FetchedModel[] = [];
    for (const row of catalogRows) {
      const id = row.model.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      suggestions.push({
        id,
        ownedBy: t("codexConfig.modelListTitle", {
          defaultValue: "模型列表",
        }),
      });
    }
    for (const model of fetchedModels) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      suggestions.push(model);
    }
    return suggestions;
  }, [catalogRows, fetchedModels, t]);

  const isDefaultModelOutsideCatalog =
    catalogRows.length > 0 &&
    !!trimmedDefaultModel &&
    !catalogRows.some((row) => row.model.trim() === trimmedDefaultModel);

  const handleAddDefaultModelToCatalog = useCallback(() => {
    if (!onCatalogModelsChange || !trimmedDefaultModel) return;
    const row = createCatalogRow({
      model: trimmedDefaultModel,
      displayName: trimmedDefaultModel,
    });
    const rows = catalogRowsRef.current;
    commitCatalogRows(firstRowIsDefault ? [row, ...rows] : [...rows, row]);
  }, [
    catalogRowsRef,
    commitCatalogRows,
    firstRowIsDefault,
    onCatalogModelsChange,
    trimmedDefaultModel,
  ]);

  const autoReviewChoices = useMemo(() => {
    const seen = new Set<string>();
    const choices: { model: string; label: string }[] = [];
    for (const row of catalogRows) {
      const model = row.model.trim();
      if (!model || seen.has(model)) continue;
      seen.add(model);
      choices.push({ model, label: row.displayName?.trim() || model });
    }
    return choices;
  }, [catalogRows]);
  const trimmedAutoReviewModel = autoReviewModel.trim();
  const autoReviewSelectValue = autoReviewChoices.some(
    (choice) => choice.model === trimmedAutoReviewModel,
  )
    ? trimmedAutoReviewModel
    : AUTO_REVIEW_DEFAULT;
  const autoReviewDefaultIsCodex =
    autoReviewChoices.length === 0 ||
    autoReviewChoices.some(
      (choice) => choice.model === CODEX_AUTO_REVIEW_MODEL,
    );

  const trimmedSubagentModel = subagentModel.trim();
  const isSubagentModelOutsideCatalog =
    !!trimmedSubagentModel &&
    (catalogRows.length > 0 || isChatFormat || isAnthropicFormat) &&
    !catalogRows.some((row) => row.model.trim() === trimmedSubagentModel);

  const handleAddSubagentModelToCatalog = useCallback(() => {
    if (!onCatalogModelsChange || !trimmedSubagentModel) return;
    const rows = catalogRowsRef.current;
    const added: CodexCatalogRow[] = [];
    if (
      rows.length === 0 &&
      trimmedDefaultModel &&
      trimmedDefaultModel !== trimmedSubagentModel
    ) {
      added.push(
        createCatalogRow({
          model: trimmedDefaultModel,
          displayName: trimmedDefaultModel,
        }),
      );
    }
    added.push(
      createCatalogRow({
        model: trimmedSubagentModel,
        displayName: trimmedSubagentModel,
      }),
    );
    commitCatalogRows([...rows, ...added]);
  }, [
    catalogRowsRef,
    commitCatalogRows,
    onCatalogModelsChange,
    trimmedDefaultModel,
    trimmedSubagentModel,
  ]);

  const renderCatalogActionButtons = (onAdd: () => void, addLabel: string) => (
    <div className="flex gap-1">
      <FetchedModelPicker
        models={fetchedModels}
        configuredModelIds={catalogRows.map((row) => row.model)}
        onApply={handleApplyFetchedCatalogRows}
        onFetch={handleFetchModels}
        isFetching={isFetchingModels}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        className="h-7 gap-1"
      >
        <Plus className="h-3.5 w-3.5" />
        {addLabel}
      </Button>
    </div>
  );

  const labelWithHelp = (label: string, help: ReactNode, htmlFor?: string) => (
    <div className="flex items-center gap-0.5">
      <FormLabel htmlFor={htmlFor}>{label}</FormLabel>
      <HelpTip title={label}>{help}</HelpTip>
    </div>
  );

  const upstreamFormatSelect = (
    <div className="space-y-1.5">
      {labelWithHelp(
        t("codexConfig.upstreamFormatLabel", { defaultValue: "上游格式" }),
        t("codexConfig.upstreamFormatHint", {
          defaultValue:
            "看供应商原生支持哪种协议：Responses 原样转发、不转换格式；Chat 或 Anthropic 由路由转成 Responses。",
        }),
        "codex-upstream-format",
      )}
      <Select
        value={apiFormat}
        onValueChange={(value) => {
          if (
            value === "openai_chat" ||
            value === "openai_responses" ||
            value === "anthropic"
          ) {
            onApiFormatChange(value);
          }
        }}
      >
        <SelectTrigger id="codex-upstream-format" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="openai_chat">
            {t("codexConfig.upstreamFormatChat", {
              defaultValue: "Chat Completions（需转换）",
            })}
          </SelectItem>
          <SelectItem value="openai_responses">
            {t("codexConfig.upstreamFormatResponses", {
              defaultValue: "Responses（原生）",
            })}
          </SelectItem>
          <SelectItem value="anthropic">
            {t("codexConfig.upstreamFormatAnthropic", {
              defaultValue: "Anthropic Messages（需转换）",
            })}
          </SelectItem>
        </SelectContent>
      </Select>
      {directModeFormatNotice && (isChatFormat || isAnthropicFormat) && (
        <DirectModeFormatWarning notice={directModeFormatNotice} />
      )}
    </div>
  );

  const anthropicAuthFieldSelect = (
    <div className="space-y-1.5">
      {labelWithHelp(
        t("codexConfig.anthropicAuthFieldLabel", { defaultValue: "认证字段" }),
        t("codexConfig.anthropicAuthFieldHint", {
          defaultValue: "按网关读取 API Key 的请求头选择，两者只发其一。",
        }),
        "codex-anthropic-auth-field",
      )}
      <Select
        value={anthropicAuthField}
        onValueChange={(value) =>
          onAnthropicAuthFieldChange(value as ClaudeApiKeyField)
        }
      >
        <SelectTrigger id="codex-anthropic-auth-field" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ANTHROPIC_AUTH_TOKEN">
            {t("codexConfig.anthropicAuthFieldAuthToken", {
              defaultValue: "ANTHROPIC_AUTH_TOKEN（Authorization）",
            })}
          </SelectItem>
          <SelectItem value="ANTHROPIC_API_KEY">
            {t("codexConfig.anthropicAuthFieldApiKey", {
              defaultValue: "ANTHROPIC_API_KEY（x-api-key）",
            })}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );

  const impersonateClaudeCodeToggle = (
    <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
      {labelWithHelp(
        t("codexConfig.impersonateClaudeCodeLabel", {
          defaultValue: "模拟 Claude Code 客户端",
        }),
        t("codexConfig.impersonateClaudeCodeHint", {
          defaultValue:
            "网关只允许 Claude Code 使用时打开：伪装 Claude Code 的请求头，并在系统提示首行注入它的身份。",
        }),
      )}
      <Switch
        checked={impersonateClaudeCode}
        onCheckedChange={onImpersonateClaudeCodeChange}
        aria-label={t("codexConfig.impersonateClaudeCodeLabel", {
          defaultValue: "模拟 Claude Code 客户端",
        })}
      />
    </div>
  );

  const maxOutputTokensField = (
    <div className="space-y-1.5 border-t border-border pt-3">
      {labelWithHelp(
        t("codexConfig.maxOutputTokensLabel", {
          defaultValue: "最大输出 tokens",
        }),
        t("codexConfig.maxOutputTokensHint", {
          defaultValue:
            "Codex 不带输出上限，默认按 32000 发出，思考也算在内。网关的输出上限更低时会报 400，在这里填它支持的值。这里的值会作为 Anthropic 的 max_tokens 发出。",
        }),
        "codex-anthropic-max-output-tokens",
      )}
      <Input
        id="codex-anthropic-max-output-tokens"
        type="number"
        min={1}
        inputMode="numeric"
        value={maxOutputTokens}
        onChange={(event) =>
          onMaxOutputTokensChange(event.target.value.replace(/[^\d]/g, ""))
        }
        placeholder={t("codexConfig.maxOutputTokensPlaceholder", {
          defaultValue: "留空则使用默认 32000",
        })}
      />
      <p className="text-xs leading-relaxed text-fg-2">
        {t("codexConfig.maxOutputTokensWarning", {
          defaultValue: "不要超过模型或网关的真实输出上限，否则会返回 400。",
        })}
      </p>
    </div>
  );

  const reasoningFields = (
    <>
      <div className="space-y-2">
        {labelWithHelp(
          t("codexConfig.promptCacheRoutingLabel", {
            defaultValue: "提示词缓存路由",
          }),
          t("codexConfig.promptCacheRoutingHint", {
            defaultValue:
              "自动：只对确认兼容的上游发送 prompt_cache_key。开启：用于其他兼容网关。关闭：避免严格网关因未知字段返回 400。",
          }),
        )}
        <Select
          value={promptCacheRouting}
          onValueChange={(value) =>
            onPromptCacheRoutingChange(value as PromptCacheRoutingMode)
          }
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">
              {t("codexConfig.promptCacheRoutingAuto", {
                defaultValue: "自动（推荐）",
              })}
            </SelectItem>
            <SelectItem value="enabled">
              {t("codexConfig.promptCacheRoutingEnabled", {
                defaultValue: "开启",
              })}
            </SelectItem>
            <SelectItem value="disabled">
              {t("codexConfig.promptCacheRoutingDisabled", {
                defaultValue: "关闭",
              })}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <FormLabel>
        {t("codexConfig.reasoningGroupTitle", {
          defaultValue: "思考能力",
        })}
      </FormLabel>

      <div className="flex items-center justify-between gap-4">
        {labelWithHelp(
          t("codexConfig.reasoningModeToggle", {
            defaultValue: "支持思考模式",
          }),
          t("codexConfig.reasoningModeHint", {
            defaultValue:
              "上游 Chat 接口能开关 thinking 时打开，Kimi、GLM、Qwen 等通常属于这一类。",
          }),
        )}
        <Switch
          checked={supportsThinking}
          onCheckedChange={handleReasoningThinkingChange}
          aria-label={t("codexConfig.reasoningModeToggle", {
            defaultValue: "支持思考模式",
          })}
        />
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
        {labelWithHelp(
          t("codexConfig.reasoningEffortToggle", {
            defaultValue: "支持思考等级",
          }),
          t("codexConfig.reasoningEffortHint", {
            defaultValue:
              "上游支持 low/high/max 等思考深度时打开。会同时打开思考模式，并把 Codex 的 reasoning.effort 转成上游 Chat 参数。",
          }),
        )}
        <Switch
          checked={supportsEffort}
          onCheckedChange={handleReasoningEffortChange}
          aria-label={t("codexConfig.reasoningEffortToggle", {
            defaultValue: "支持思考等级",
          })}
        />
      </div>
    </>
  );

  const userAgentAndOverrides = (
    <>
      <p className="text-xs leading-relaxed text-fg-2">
        {t("codexConfig.routeOnlySettingsHint", {
          defaultValue: "以下设置只在路由、聚合模式下生效。",
        })}
      </p>
      <CustomUserAgentField
        id="codex-custom-user-agent"
        value={customUserAgent}
        onChange={onCustomUserAgentChange}
        help={t("providerForm.customUserAgentHelp", {
          defaultValue: "替换转发到供应商的请求里的 User-Agent。",
        })}
      />
      <div className="border-t border-border pt-3">
        <LocalProxyRequestOverridesField
          headersJson={localProxyHeadersOverride}
          bodyJson={localProxyBodyOverride}
          onHeadersJsonChange={onLocalProxyHeadersOverrideChange}
          onBodyJsonChange={onLocalProxyBodyOverrideChange}
          help={t("providerForm.localProxyRequestOverridesHelp", {
            defaultValue: "作用于格式转换后发给上游的请求。",
          })}
        />
      </div>
    </>
  );

  const renderCatalogTierSelect = (
    row: CodexCatalogRow,
    index: number,
    tier: CatalogTier,
  ) => {
    const label =
      tier === "fast"
        ? t("codexConfig.catalogFastLabel", { defaultValue: "Fast" })
        : t("codexConfig.catalogLiteLabel", { defaultValue: "Lite" });
    const defaultLabel = t("codexConfig.tierDefaultOff", {
      defaultValue: "默认（关）",
    });
    const value = row[tier];
    return (
      <div key={tier} className="flex items-center gap-1.5">
        <div className="flex items-center gap-0.5">
          <span>{label}</span>
          <HelpTip title={label}>
            {tier === "fast"
              ? t("codexConfig.catalogFastHint", {
                  defaultValue:
                    "开启后这个模型在 Codex 里可以选 Fast 速度档，请求会带 service_tier=priority。",
                })
              : t("codexConfig.catalogLiteHint", {
                  defaultValue:
                    "开启后 Codex 用 Responses Lite 格式请求这个模型。",
                })}
          </HelpTip>
        </div>
        <Select
          value={value === undefined ? TIER_DEFAULT : String(value)}
          onValueChange={(next) =>
            handleUpdateCatalogRow(index, {
              [tier]: next === TIER_DEFAULT ? undefined : next === "true",
            })
          }
        >
          <SelectTrigger
            aria-label={label}
            className="h-7 w-auto gap-1.5 px-2 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TIER_DEFAULT}>{defaultLabel}</SelectItem>
            <SelectItem value="true">
              {t("codexConfig.tierEnabled", { defaultValue: "开启" })}
            </SelectItem>
            <SelectItem value="false">
              {t("codexConfig.tierDisabled", { defaultValue: "关闭" })}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    );
  };

  const renderCatalogRows = () => (
    <div className="space-y-2">
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_140px_minmax(0,1fr)_36px] gap-2 pe-1 ps-6 text-xs font-medium text-fg-2 md:grid">
        <span>
          {t("codexConfig.catalogColumnDisplay", {
            defaultValue: "菜单显示名",
          })}
        </span>
        <span>
          {t("codexConfig.catalogColumnModel", {
            defaultValue: "实际请求模型",
          })}
        </span>
        <span>
          {t("codexConfig.catalogColumnContext", {
            defaultValue: "上下文窗口",
          })}
        </span>
        <span>
          {t("codexConfig.catalogColumnReasoning", {
            defaultValue: "思考等级",
          })}
        </span>
        <span />
      </div>

      <DndContext
        sensors={catalogDragSensors}
        modifiers={verticalOnly}
        collisionDetection={closestCenter}
        onDragEnd={handleCatalogDragEnd}
      >
        <SortableContext
          items={catalogRows.map((row) => row.rowId)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2">
            {catalogRows.map((row, index) => (
              <SortableCatalogRow
                key={row.rowId}
                id={row.rowId}
                canDrag={catalogRows.length > 1}
              >
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_140px_minmax(0,1fr)_36px]">
                  <Input
                    value={row.displayName ?? ""}
                    onChange={(event) =>
                      handleUpdateCatalogRow(index, {
                        displayName: event.target.value,
                      })
                    }
                    placeholder={t(
                      "codexConfig.catalogDisplayNamePlaceholder",
                      {
                        defaultValue: "例如: DeepSeek V4 Flash",
                      },
                    )}
                    aria-label={t("codexConfig.catalogColumnDisplay", {
                      defaultValue: "菜单显示名",
                    })}
                  />
                  <div className="flex gap-1">
                    <Input
                      value={row.model}
                      onChange={(event) =>
                        handleUpdateCatalogRow(index, {
                          model: event.target.value,
                        })
                      }
                      placeholder={t("codexConfig.catalogModelPlaceholder", {
                        defaultValue: "例如: deepseek-v4-flash",
                      })}
                      aria-label={t("codexConfig.catalogColumnModel", {
                        defaultValue: "实际请求模型",
                      })}
                      className="flex-1"
                    />
                    {fetchedModels.length > 0 && (
                      <ModelDropdown
                        models={fetchedModels}
                        onSelect={(id) =>
                          handleSelectFetchedCatalogModel(row.rowId, id)
                        }
                      />
                    )}
                  </div>
                  <Input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={row.contextWindow ?? ""}
                    onChange={(event) =>
                      handleUpdateCatalogRow(index, {
                        contextWindow: event.target.value.replace(/[^\d]/g, ""),
                      })
                    }
                    placeholder={t("codexConfig.contextWindowPlaceholder", {
                      defaultValue: "例如: 128000",
                    })}
                    aria-label={t("codexConfig.catalogColumnContext", {
                      defaultValue: "上下文窗口",
                    })}
                  />
                  <ReasoningLevelsPicker
                    levels={row.reasoningLevels}
                    defaultLevel={row.defaultReasoningLevel}
                    onLevelsChange={(levels) =>
                      handleUpdateCatalogRow(index, {
                        reasoningLevels: levels,
                      })
                    }
                    onDefaultLevelChange={(level) =>
                      handleUpdateCatalogRow(index, {
                        defaultReasoningLevel: level,
                      })
                    }
                  />
                  <HoverTip
                    content={t("common.delete", { defaultValue: "删除" })}
                  >
                    <Button
                      aria-label={t("common.delete", { defaultValue: "删除" })}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-fg-2 hover:text-destructive"
                      onClick={() => handleRemoveCatalogRow(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </HoverTip>
                  {apiFormat === "openai_responses" && (
                    <div className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-fg-2">
                      {CATALOG_TIERS.map((tier) =>
                        renderCatalogTierSelect(row, index, tier),
                      )}
                    </div>
                  )}
                  <GptContextWindowHint
                    modelId={row.model}
                    contextWindow={row.contextWindow}
                    className="col-span-full px-1"
                  />
                </div>
              </SortableCatalogRow>
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );

  const apiKeySection = (
    <ApiKeySection
      id="codexApiKey"
      label="API Key"
      value={codexApiKey}
      onChange={onApiKeyChange}
      category={category}
      required
      shouldShowLink={shouldShowApiKeyLink}
      websiteUrl={websiteUrl}
      placeholder={{
        official: t("providerForm.codexOfficialNoApiKey", {
          defaultValue: "官方供应商无需 API Key",
        }),
        thirdParty: t("providerForm.codexApiKeyAutoFill", {
          defaultValue: "输入 API Key，将自动填充到配置",
        }),
      }}
    />
  );

  const endpointSection = (
    <>
      {shouldShowSpeedTest && (
        <EndpointField
          id="codexBaseUrl"
          label={t("codexConfig.apiUrlLabel")}
          value={codexBaseUrl}
          onChange={onBaseUrlChange}
          placeholder={t("providerForm.codexApiEndpointPlaceholder")}
          help={t("providerForm.codexApiHint")}
          onManageClick={() => onEndpointModalToggle(true)}
        />
      )}
    </>
  );

  const showFullUrlToggle = shouldShowSpeedTest;
  const fullUrlToggle = (
    <FullUrlToggle
      checked={isFullUrl}
      onCheckedChange={onFullUrlChange}
      className="border-t border-border pt-3"
    />
  );

  const speedTestModal = (
    <>
      {shouldShowSpeedTest && isEndpointModalOpen && (
        <EndpointSpeedTest
          appId={appId}
          providerId={providerId}
          value={codexBaseUrl}
          onChange={onBaseUrlChange}
          initialEndpoints={speedTestEndpoints}
          visible={isEndpointModalOpen}
          onClose={() => onEndpointModalToggle(false)}
          autoSelect={autoSelect}
          onAutoSelectChange={onAutoSelectChange}
          onCustomEndpointsChange={onCustomEndpointsChange}
        />
      )}
    </>
  );

  const defaultModelNotInListNotice = isDefaultModelOutsideCatalog && (
    <p className="flex flex-wrap items-center gap-x-2 text-xs leading-relaxed text-fg-2">
      {t("codexConfig.defaultModelNotInList", {
        model: trimmedDefaultModel,
        defaultValue:
          "默认模型 {{model}} 不在列表里：Codex 默认仍请求它，但 /model 里没有这一项。",
      })}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs"
        onClick={handleAddDefaultModelToCatalog}
      >
        {t("codexConfig.addToModelList", {
          defaultValue: "加入列表",
        })}
      </Button>
    </p>
  );

  const renderEffortSelect = (
    value: string,
    onChange: (effort: string) => void,
    ariaLabel: string,
    inheritLabel: string,
    className: string,
  ) => (
    <Select
      value={value || EFFORT_INHERIT}
      onValueChange={(next) => onChange(next === EFFORT_INHERIT ? "" : next)}
    >
      <SelectTrigger aria-label={ariaLabel} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EFFORT_INHERIT}>{inheritLabel}</SelectItem>
        {value &&
          !(CODEX_REASONING_LEVELS as readonly string[]).includes(value) && (
            <SelectItem value={value}>{value}</SelectItem>
          )}
        {CODEX_REASONING_LEVELS.map((level) => (
          <SelectItem key={level} value={level}>
            {level}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const defaultModelField = category !== "official" &&
    onModelChange &&
    (!firstRowIsDefault || catalogRows.length === 0) && (
      <div className="space-y-1.5">
        {labelWithHelp(
          t("codexConfig.defaultModelLabel", { defaultValue: "默认模型" }),
          t("codexConfig.defaultModelHint", {
            defaultValue:
              "Codex 默认请求的模型。添加模型列表后，列表第一行就是默认模型。",
          }),
          "codexDefaultModel",
        )}
        <div className="flex gap-1">
          <Input
            id="codexDefaultModel"
            value={codexModel}
            onChange={(event) => onModelChange(event.target.value)}
            placeholder={t("codexConfig.defaultModelPlaceholder", {
              defaultValue: "例如: gpt-5.6",
            })}
            className="flex-1"
          />
          {!canEditCatalog && (
            <HoverTip content={t("providerForm.fetchModels")}>
              <Button
                aria-label={t("providerForm.fetchModels")}
                type="button"
                variant="outline"
                size="icon"
                onClick={handleFetchModels}
                disabled={isFetchingModels}
                className="shrink-0"
              >
                {isFetchingModels ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </Button>
            </HoverTip>
          )}
          {defaultModelSuggestions.length > 0 && (
            <ModelDropdown
              models={defaultModelSuggestions}
              onSelect={(id) => onModelChange(id)}
            />
          )}
        </div>
      </div>
    );

  if (variant === "stack") {
    const showFormatFields = shouldShowSpeedTest;
    const showReasoning = isChatFormat && canEditReasoning;
    return (
      <>
        {showFormatFields && upstreamFormatSelect}
        {apiKeySection}
        {showFormatFields && isAnthropicFormat && anthropicAuthFieldSelect}
        {endpointSection}

        {canEditCatalog && (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-0.5">
                  <FormLabel>
                    {t("codexConfig.modelListTitle", {
                      defaultValue: "模型列表",
                    })}
                  </FormLabel>
                  <HelpTip
                    title={t("codexConfig.modelListTitle", {
                      defaultValue: "模型列表",
                    })}
                  >
                    {t("codexConfig.stackModelDefaultHelp", {
                      defaultValue:
                        "这些模型会出现在 Codex 的 /model 里，选中后请求直达这家。第一行是默认模型：这家被设为默认时，Codex 默认用它。",
                    })}
                  </HelpTip>
                </div>
                {renderCatalogActionButtons(
                  handleAddCatalogRow,
                  t("codexConfig.addCatalogModel", {
                    defaultValue: "手动添加",
                  }),
                )}
              </div>
              <p className="text-xs leading-relaxed text-fg-2">
                {t("codexConfig.modelListHint", {
                  defaultValue: "修改后需要重启 Codex。",
                })}
              </p>
            </div>
            {defaultModelNotInListNotice}
            {catalogRows.length > 0 ? (
              renderCatalogRows()
            ) : (
              <p className="text-xs leading-relaxed text-fg-2">
                {t("codexConfig.modelListEmpty", {
                  defaultValue: "未配置模型：聚合模式下只发布下面的默认模型。",
                })}
              </p>
            )}
          </div>
        )}
        {defaultModelField}

        <Collapsible
          open={stackAdvancedExpanded}
          onOpenChange={setStackAdvancedExpanded}
          className="rounded-lg border border-border p-4"
        >
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant={null}
              size="sm"
              className="h-8 w-full justify-start gap-1.5 px-0 text-sm font-medium text-fg-1 hover:opacity-70 active:scale-100"
            >
              {stackAdvancedExpanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              {t("providerForm.advancedOptionsToggle", {
                defaultValue: "高级选项",
              })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 pt-3">
            {showFullUrlToggle && (
              <FullUrlToggle
                checked={isFullUrl}
                onCheckedChange={onFullUrlChange}
              />
            )}
            {showFormatFields &&
              isAnthropicFormat &&
              impersonateClaudeCodeToggle}
            {showFormatFields && isAnthropicFormat && maxOutputTokensField}
            {showReasoning && (
              <div
                className={cn(
                  "space-y-3",
                  showFormatFields &&
                    isAnthropicFormat &&
                    "border-t border-border pt-3",
                )}
              >
                {reasoningFields}
              </div>
            )}
            <div
              className={cn(
                "space-y-3",
                (showFullUrlToggle ||
                  (showFormatFields && isAnthropicFormat) ||
                  showReasoning) &&
                  "border-t border-border pt-3",
              )}
            >
              {userAgentAndOverrides}
            </div>
          </CollapsibleContent>
        </Collapsible>

        {speedTestModal}
      </>
    );
  }

  return (
    <>
      {apiKeySection}
      {endpointSection}

      {firstRowIsDefault && (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-0.5">
                <FormLabel>
                  {t("codexConfig.modelListTitle", {
                    defaultValue: "模型列表",
                  })}
                </FormLabel>
                <HelpTip
                  title={t("codexConfig.modelListTitle", {
                    defaultValue: "模型列表",
                  })}
                >
                  {t("codexConfig.modelListDefaultHelp", {
                    defaultValue:
                      "这些模型会出现在 Codex 的 /model 里，第一行是默认模型。",
                  })}
                </HelpTip>
              </div>
              {renderCatalogActionButtons(
                handleAddCatalogRow,
                t("codexConfig.addCatalogModel", {
                  defaultValue: "手动添加",
                }),
              )}
            </div>
            <p className="text-xs leading-relaxed text-fg-2">
              {t("codexConfig.modelListHint", {
                defaultValue: "修改后需要重启 Codex。",
              })}
            </p>
          </div>

          {defaultModelNotInListNotice}
          {catalogRows.length > 0 && renderCatalogRows()}
        </div>
      )}

      {defaultModelField}

      {category !== "official" && onSubagentModelChange && (
        <div className="space-y-1.5">
          {labelWithHelp(
            t("codexConfig.subagentModelLabel", {
              defaultValue: "子代理模型",
            }),
            t("codexConfig.subagentModelHint", {
              defaultValue:
                "Codex 派出的子代理默认用的模型和推理强度。留空时沿用主代理的；只填模型时用该模型自己的默认强度。聚合模式下不生效，改用聚合页签「聚合设置」里的子代理模型。",
            }),
            "codexSubagentModel",
          )}
          <div className="flex gap-1">
            <Input
              id="codexSubagentModel"
              value={subagentModel}
              onChange={(event) => onSubagentModelChange(event.target.value)}
              placeholder={t("codexConfig.subagentModelPlaceholder", {
                defaultValue: "留空则跟随主模型",
              })}
              className="flex-1"
            />
            {defaultModelSuggestions.length > 0 && (
              <ModelDropdown
                models={defaultModelSuggestions}
                onSelect={(id) => onSubagentModelChange(id)}
              />
            )}
            {onSubagentReasoningEffortChange &&
              renderEffortSelect(
                subagentReasoningEffort,
                onSubagentReasoningEffortChange,
                t("codexConfig.subagentReasoningEffortLabel", {
                  defaultValue: "子代理推理强度",
                }),
                t("codexConfig.subagentReasoningEffortDefault", {
                  defaultValue: "默认强度",
                }),
                "w-36 shrink-0",
              )}
          </div>
          {isSubagentModelOutsideCatalog && (
            <p className="flex flex-wrap items-center gap-x-2 text-xs leading-relaxed text-fg-2">
              {t("codexConfig.subagentModelNotInCatalog", {
                defaultValue:
                  "该模型不在模型列表中：Codex 拿不到它的上下文窗口；经路由转成 Chat / Anthropic 协议时会被换成默认模型。",
              })}
              {onCatalogModelsChange && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={handleAddSubagentModelToCatalog}
                >
                  {t("codexConfig.addToModelList", {
                    defaultValue: "加入列表",
                  })}
                </Button>
              )}
            </p>
          )}
        </div>
      )}

      {onAgentMaxThreadsChange && (
        <div className="space-y-1.5">
          {labelWithHelp(
            t("codexConfig.agentMaxThreadsLabel", {
              defaultValue: "子代理并发上限",
            }),
            t("codexConfig.agentMaxThreadsHint", {
              defaultValue:
                "一个 Codex 会话里最多同时开多少个子代理（不含主代理），切换供应商时保持不变。",
            }),
            "codexAgentMaxThreads",
          )}
          <Input
            id="codexAgentMaxThreads"
            value={agentMaxThreads}
            inputMode="numeric"
            onChange={(event) => onAgentMaxThreadsChange(event.target.value)}
            placeholder={t("codexConfig.agentMaxThreadsPlaceholder", {
              defaultValue: "留空则用 Codex 默认值",
            })}
          />
          {multiAgentV2Total !== undefined && (
            <p className="text-xs leading-relaxed text-fg-2">
              {t("codexConfig.agentMaxThreadsV2Override", {
                total: multiAgentV2Total,
                defaultValue:
                  "config.toml 的 [features.multi_agent_v2] 写了总数 {{total}}（含主代理），使用新版子 agent 工具时以它为准。",
              })}
            </p>
          )}
        </div>
      )}

      {category !== "official" && onAutoReviewModelChange && (
        <div className="space-y-1.5">
          {labelWithHelp(
            t("codexConfig.autoReviewModelLabel", {
              defaultValue: "自动审批模型",
            }),
            t("codexConfig.autoReviewModelHint", {
              defaultValue:
                "Codex 开了自动审批（Approve for me）时，判断操作能不能放行用的模型。",
            }),
            "codexAutoReviewModel",
          )}
          <Select
            value={autoReviewSelectValue}
            onValueChange={(next) => {
              if (!next) return;
              onAutoReviewModelChange(next === AUTO_REVIEW_DEFAULT ? "" : next);
            }}
            disabled={autoReviewChoices.length === 0}
          >
            <SelectTrigger
              id="codexAutoReviewModel"
              aria-label={t("codexConfig.autoReviewModelLabel", {
                defaultValue: "自动审批模型",
              })}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO_REVIEW_DEFAULT}>
                {autoReviewDefaultIsCodex
                  ? t("codexConfig.autoReviewModelCodexDefault", {
                      defaultValue: "Codex 默认（codex-auto-review）",
                    })
                  : t("codexConfig.autoReviewModelMainDefault", {
                      defaultValue: "主模型自己审批（默认）",
                    })}
              </SelectItem>
              {autoReviewChoices.map((choice) => (
                <SelectItem key={choice.model} value={choice.model}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {autoReviewChoices.length === 0 && (
            <p className="text-xs leading-relaxed text-fg-2">
              {t("codexConfig.autoReviewModelNoList", {
                defaultValue:
                  "这张卡没有模型列表：Codex 会用官方的 codex-auto-review 审批。在上面的模型列表里加上模型后就能选。",
              })}
            </p>
          )}
        </div>
      )}

      {category !== "official" && (
        <Collapsible
          open={advancedExpanded}
          onOpenChange={setAdvancedExpanded}
          className="rounded-lg border border-border p-4"
        >
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant={null}
              size="sm"
              className="h-8 w-full justify-start gap-1.5 px-0 text-sm font-medium text-fg-1 hover:opacity-70 active:scale-100"
            >
              {advancedExpanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              {t("providerForm.advancedOptionsToggle", {
                defaultValue: "高级选项",
              })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 pt-3">
            {shouldShowSpeedTest && (
              <div className="space-y-3">
                {upstreamFormatSelect}
                {isAnthropicFormat && anthropicAuthFieldSelect}
                {isAnthropicFormat && impersonateClaudeCodeToggle}
                {isAnthropicFormat && maxOutputTokensField}
                {showFullUrlToggle && fullUrlToggle}
              </div>
            )}

            {isChatFormat && canEditReasoning && (
              <div
                className={cn(
                  "space-y-3",
                  shouldShowSpeedTest && "border-t border-border pt-3",
                )}
              >
                {reasoningFields}
              </div>
            )}

            <div
              className={cn(
                "space-y-3",
                (shouldShowSpeedTest || (isChatFormat && canEditReasoning)) &&
                  "border-t border-border pt-3",
              )}
            >
              {userAgentAndOverrides}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}

      {speedTestModal}
    </>
  );
}
