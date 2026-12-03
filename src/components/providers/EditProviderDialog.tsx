import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { APP_DISPLAY_NAME } from "@/components/shell/AppGlyph";
import { FullScreenPanel } from "@/components/common/FullScreenPanel";
import type { Provider } from "@/types";
import type { AppMode } from "@/types/proxy";
import {
  ProviderForm,
  type ProviderFormValues,
} from "@/components/providers/forms/ProviderForm";
import { providersApi, type AppId } from "@/lib/api";
import type {
  EditorConflictPolicy,
  ProviderEditorSave,
  ProviderEditorView,
} from "@/lib/api/providers";
import { useLiveEditConflict } from "@/components/providers/LiveEditConflictDialog";
import { toastEditorViewFailed } from "@/components/providers/forms/hooks/useDraftEditorProjection";
import { appHas } from "@/config/appSpecs";

interface EditProviderDialogProps {
  open: boolean;
  provider: Provider | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: {
    provider: Provider;
    originalId?: string;
    editorSave?: ProviderEditorSave;
  }) => Promise<void> | void;
  appId: AppId;
  isProxyTakeover?: boolean;
  /** 正在编辑的是当前生效的那家：页头下提示保存后立即生效 */
  isCurrent?: boolean;
  /** 从供应商页哪一格打开的，见 ProviderForm 的同名参数 */
  modeView?: AppMode;
}

/** 直连时保存当前供应商会写进的配置文件 */
const LIVE_FILE: Partial<Record<AppId, string>> = {
  claude: "~/.claude/settings.json",
  codex: "~/.codex/config.toml",
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export function EditProviderDialog({
  open,
  provider,
  onOpenChange,
  onSubmit,
  appId,
  isProxyTakeover = false,
  isCurrent = false,
  modeView,
}: EditProviderDialogProps) {
  const { t } = useTranslation();

  const formSessionSequence = useRef(0);
  const formSessionToken = useMemo(
    () => ++formSessionSequence.current,
    [appId, open, provider?.id],
  );
  const currentFormSessionToken = useRef(formSessionToken);
  currentFormSessionToken.current = formSessionToken;

  // 表单用了聚合的简化布局：页头应用名后标「聚合模式」
  const [stackLayoutState, setStackLayoutState] = useState({
    token: formSessionToken,
    stackLayout: false,
  });
  const stackLayout =
    stackLayoutState.token === formSessionToken && stackLayoutState.stackLayout;
  const handleStackLayoutChange = useCallback(
    (next: boolean) => {
      if (currentFormSessionToken.current === formSessionToken) {
        setStackLayoutState({ token: formSessionToken, stackLayout: next });
      }
    },
    [formSessionToken],
  );

  const [formSubmittingState, setFormSubmittingState] = useState({
    token: formSessionToken,
    submitting: false,
  });
  const isFormSubmitting =
    formSubmittingState.token === formSessionToken &&
    formSubmittingState.submitting;
  const handleSubmittingChange = useCallback(
    (submitting: boolean) => {
      if (currentFormSessionToken.current === formSessionToken) {
        setFormSubmittingState({ token: formSessionToken, submitting });
      }
    },
    [formSessionToken],
  );

  const [formSubmitReadyState, setFormSubmitReadyState] = useState({
    token: formSessionToken,
    ready: true,
  });
  const isFormSubmitReady =
    formSubmitReadyState.token === formSessionToken
      ? formSubmitReadyState.ready
      : true;
  const handleSubmitReadyChange = useCallback(
    (ready: boolean) => {
      if (currentFormSessionToken.current === formSessionToken) {
        setFormSubmitReadyState({ token: formSessionToken, ready });
      }
    },
    [formSessionToken],
  );

  const [liveState, setLiveState] = useState<{
    token: number;
    loaded: boolean;
    settings: Record<string, unknown> | null;
    editorView: ProviderEditorView | null;
  }>({
    token: formSessionToken,
    loaded: false,
    settings: null,
    editorView: null,
  });
  const isCurrentLiveState = liveState.token === formSessionToken;
  const hasLoadedLive = isCurrentLiveState && liveState.loaded;
  const liveSettings = isCurrentLiveState ? liveState.settings : null;
  const editorView = isCurrentLiveState ? liveState.editorView : null;
  const loadedSessionTokenRef = useRef<number | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  const { submitWithConflictRetry, conflictDialog } =
    useLiveEditConflict(formSessionToken);

  const closeDialog = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  useEffect(() => {
    let cancelled = false;
    const commitLiveState = (
      loaded: boolean,
      settings: Record<string, unknown> | null,
      view: ProviderEditorView | null,
    ) => {
      if (!cancelled && currentFormSessionToken.current === formSessionToken) {
        if (loaded) {
          loadedSessionTokenRef.current = formSessionToken;
        }
        setLiveState({
          token: formSessionToken,
          loaded,
          settings,
          editorView: view,
        });
      }
    };
    const load = async () => {
      if (!open || !provider) {
        loadedSessionTokenRef.current = null;
        commitLiveState(false, null, null);
        return;
      }

      if (loadedSessionTokenRef.current === formSessionToken) {
        return;
      }

      if (appHas(appId, "editorView")) {
        try {
          const view = await providersApi.getEditorView(
            appId,
            asRecord(provider.settingsConfig) ?? {},
            provider.category,
            provider.id,
            appId === "codex" ? provider.meta : undefined,
          );
          commitLiveState(true, view.settings, view);
        } catch (error) {
          commitLiveState(true, null, null);
          if (
            !cancelled &&
            currentFormSessionToken.current === formSessionToken
          ) {
            toastEditorViewFailed(tRef.current, error);
          }
        }
        return;
      }

      commitLiveState(true, null, null);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, provider?.id, appId, formSessionToken]);

  const initialSettingsConfig = useMemo(
    () => liveSettings ?? asRecord(provider?.settingsConfig) ?? {},
    [liveSettings, provider?.settingsConfig],
  );

  const initialData = useMemo(() => {
    if (!provider) return null;
    return {
      name: provider.name,
      notes: provider.notes,
      websiteUrl: provider.websiteUrl,
      settingsConfig: initialSettingsConfig,
      category: provider.category,
      meta: provider.meta,
      icon: provider.icon,
      iconColor: provider.iconColor,
    };
  }, [open, provider?.id, provider?.meta, initialSettingsConfig]);

  const handleSubmit = useCallback(
    async (values: ProviderFormValues) => {
      if (!provider) return;

      const parsedConfig = JSON.parse(values.settingsConfig) as Record<
        string,
        unknown
      >;

      const nextProviderId =
        appHas(appId, "piFamily") && values.providerKey
          ? values.providerKey
          : provider.id;

      const updatedProvider: Provider = {
        ...provider,
        id: nextProviderId,
        name: values.name.trim(),
        notes: values.notes?.trim() || undefined,
        websiteUrl: values.websiteUrl?.trim() || undefined,
        settingsConfig: parsedConfig,
        icon: values.icon?.trim() || undefined,
        iconColor: values.iconColor?.trim() || undefined,
        ...(values.presetCategory ? { category: values.presetCategory } : {}),
        ...(values.meta ? { meta: values.meta } : {}),
      };

      const submit = async (onConflict: EditorConflictPolicy) => {
        await onSubmit({
          provider: updatedProvider,
          originalId: provider.id,
          ...(editorView
            ? { editorSave: { base: editorView.settings, onConflict } }
            : {}),
        });
        if (currentFormSessionToken.current === formSessionToken) closeDialog();
      };
      await submitWithConflictRetry(submit);
    },
    [
      onSubmit,
      closeDialog,
      provider,
      editorView,
      submitWithConflictRetry,
      formSessionToken,
    ],
  );

  if (!provider || !initialData) {
    return null;
  }

  const waitingForEditorView = appHas(appId, "editorView") && !hasLoadedLive;

  const liveFile = !isProxyTakeover ? LIVE_FILE[appId] : undefined;
  const currentNotice =
    !appHas(appId, "additive") && isCurrent ? (
      <Notice
        tone="neutral"
        title={
          liveFile ? (
            <>
              {t("provider.editCurrentNoticeFile")}{" "}
              <code className="font-mono text-caption">{liveFile}</code>
              {t("provider.editCurrentNoticeFileEnd")}
            </>
          ) : (
            t("provider.editCurrentNotice")
          )
        }
      />
    ) : null;

  return (
    <FullScreenPanel
      isOpen={open && !waitingForEditorView}
      trackUnsavedChanges
      title={t("provider.editProviderNamed", { name: provider.name })}
      subtitle={
        stackLayout
          ? t("provider.formSubtitleStack", {
              app: APP_DISPLAY_NAME[appId],
              defaultValue: "{{app}}（聚合模式）",
            })
          : APP_DISPLAY_NAME[appId]
      }
      backLabel={t("provider.backToList")}
      onClose={closeDialog}
      contentClassName="pt-4"
      footer={
        <>
          <Button
            type="button"
            variant="neutral"
            size="regular"
            onClick={closeDialog}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form="provider-form"
            variant="solid"
            size="regular"
            disabled={isFormSubmitting || !isFormSubmitReady}
          >
            {isFormSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("common.save")}
          </Button>
        </>
      }
    >
      {currentNotice}
      {waitingForEditorView ? (
        <div className="py-12 text-center text-body text-fg-2">
          {t("common.loading")}
        </div>
      ) : (
        <ProviderForm
          key={formSessionToken}
          appId={appId}
          providerId={provider.id}
          submitLabel={t("common.save")}
          onSubmit={handleSubmit}
          onCancel={closeDialog}
          onSubmittingChange={handleSubmittingChange}
          onSubmitReadyChange={handleSubmitReadyChange}
          initialData={initialData}
          showButtons={false}
          isProxyTakeover={isProxyTakeover}
          inactiveFields={editorView?.inactive}
          modeView={modeView}
          onStackLayoutChange={handleStackLayoutChange}
        />
      )}
      {conflictDialog}
    </FullScreenPanel>
  );
}
