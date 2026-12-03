import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowLeftRight, FolderOpen, Plus, RefreshCw, X } from "lucide-react";

import { DeleteProviderDialog } from "@/components/DeleteProviderDialog";
import { ExportWarningDialog } from "@/components/ExportWarningDialog";
import { ImportExportActions } from "@/components/ImportExportActions";
import { ProviderCard } from "@/components/ProviderCard";
import { ProviderFormModal } from "@/components/ProviderFormModal";
import { targetAgentLabel } from "@/lib/agent";
import {
  exportProvidersToPath,
  formatExportSuccessMessage,
  formatImportSuccessMessage,
  importProvidersFromPath,
  selectExportFilePath,
  selectImportFilePath,
} from "@/lib/exportImport";
import {
  addProvider,
  deleteProvider,
  duplicateProvider,
  formatInvokeError,
  getTargetAgentSnapshot,
  reapplyActiveProvider,
  switchProvider,
  updateProvider,
} from "@/lib/ipc";
import type {
  CreateProviderInput,
  Provider,
  TargetAgent,
  TargetAgentSnapshot,
  UpdateProviderInput,
} from "@/types/provider";

const TARGET_AGENT_TABS: ReadonlyArray<TargetAgent> = ["claude_code", "codex"];

const ACTIVE_DELETE_GUARD_MESSAGE =
  "无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除";

export default function App() {
  const [activeAgent, setActiveAgent] = useState<TargetAgent>("claude_code");
  const [snapshot, setSnapshot] = useState<TargetAgentSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isReapplying, setIsReapplying] = useState(false);

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [deletingProvider, setDeletingProvider] = useState<Provider | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const activeAgentRef = useRef<TargetAgent>(activeAgent);
  activeAgentRef.current = activeAgent;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    setNoticeMessage(null);

    getTargetAgentSnapshot(activeAgent)
      .then((next) => {
        if (!cancelled) {
          setSnapshot(next);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMessage(formatInvokeError(err));
          setSnapshot(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeAgent]);

  const handleSelectAgent = (nextAgent: TargetAgent) => {
    if (nextAgent === activeAgent) {
      return;
    }
    activeAgentRef.current = nextAgent;
    setIsFormModalOpen(false);
    setEditingProvider(null);
    setModalError(null);
    setDeletingProvider(null);
    setDeleteError(null);
    setIsExportDialogOpen(false);
    setSwitchingId(null);
    setDuplicatingId(null);
    setIsRefreshing(false);
    setIsReapplying(false);
    setActiveAgent(nextAgent);
  };

  const handleRefreshSnapshot = async () => {
    const requestedAgent = activeAgent;
    setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const next = await getTargetAgentSnapshot(requestedAgent);
      if (activeAgentRef.current === requestedAgent) {
        setSnapshot(next);
      }
    } catch (err) {
      if (activeAgentRef.current === requestedAgent) {
        setErrorMessage(formatInvokeError(err));
      }
    } finally {
      if (activeAgentRef.current === requestedAgent) {
        setIsRefreshing(false);
      }
    }
  };

  const handleReapplyActiveProvider = async () => {
    const requestedAgent = activeAgent;
    const activeName = snapshot?.providers.find(
      (item) => item.id === snapshot.active_provider_id,
    )?.name;
    setIsReapplying(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await reapplyActiveProvider(requestedAgent);
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setNoticeMessage(
          activeName
            ? `已重新应用「${activeName}」的核心连接字段`
            : "已重新应用当前生效 Provider 的核心连接字段",
        );
      }
    } catch (err) {
      if (activeAgentRef.current === requestedAgent) {
        setErrorMessage(formatInvokeError(err));
      }
    } finally {
      if (activeAgentRef.current === requestedAgent) {
        setIsReapplying(false);
      }
    }
  };

  const handleOpenAddModal = () => {
    setEditingProvider(null);
    setModalError(null);
    setIsFormModalOpen(true);
  };

  const handleOpenEditModal = (provider: Provider) => {
    setEditingProvider(provider);
    setModalError(null);
    setIsFormModalOpen(true);
  };

  const handleCloseFormModal = () => {
    setIsFormModalOpen(false);
    setEditingProvider(null);
    setModalError(null);
  };

  const handleCreateProvider = async (input: CreateProviderInput) => {
    const requestedAgent = input.spec.target_agent;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const updated = await addProvider(input);
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setIsFormModalOpen(false);
        setEditingProvider(null);
        setErrorMessage(null);
        setNoticeMessage(`已保存 Provider「${input.name}」`);
      }
    } catch (err) {
      if (activeAgentRef.current === requestedAgent) {
        setModalError(formatInvokeError(err));
      }
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateProvider = async (input: UpdateProviderInput) => {
    const requestedAgent = input.spec.target_agent;
    const wasActive = snapshot?.active_provider_id === input.id;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const updated = await updateProvider(input);
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setIsFormModalOpen(false);
        setEditingProvider(null);
        setErrorMessage(null);
        setNoticeMessage(
          wasActive
            ? `已更新当前生效 Provider「${input.name}」并重新写入实时配置`
            : `已更新 Provider「${input.name}」`,
        );
      }
    } catch (err) {
      if (activeAgentRef.current === requestedAgent) {
        setModalError(formatInvokeError(err));
      }
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDuplicateProvider = async (provider: Provider) => {
    const targetAgent = provider.spec.target_agent;
    const previousIds = new Set(snapshot?.providers.map((item) => item.id) ?? []);
    setDuplicatingId(provider.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await duplicateProvider(targetAgent, provider.id);
      const created = updated.providers.find((item) => !previousIds.has(item.id));
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setNoticeMessage(`已复制 Provider「${created?.name ?? provider.name}」`);
      }
    } catch (err) {
      if (activeAgentRef.current === targetAgent) {
        setErrorMessage(formatInvokeError(err));
      }
    } finally {
      if (activeAgentRef.current === targetAgent) {
        setDuplicatingId(null);
      }
    }
  };

  const handleRequestDeleteProvider = (provider: Provider) => {
    if (snapshot?.active_provider_id === provider.id) {
      setNoticeMessage(null);
      setErrorMessage(ACTIVE_DELETE_GUARD_MESSAGE);
      return;
    }
    setDeleteError(null);
    setDeletingProvider(provider);
  };

  const handleConfirmDeleteProvider = async (provider: Provider) => {
    const targetAgent = provider.spec.target_agent;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const updated = await deleteProvider(targetAgent, provider.id);
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setDeletingProvider(null);
        setErrorMessage(null);
        setNoticeMessage(`已删除 Provider「${provider.name}」`);
      }
    } catch (err) {
      if (activeAgentRef.current === targetAgent) {
        setDeleteError(formatInvokeError(err));
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSwitchProvider = async (provider: Provider) => {
    const targetAgent = provider.spec.target_agent;
    setSwitchingId(provider.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await switchProvider(targetAgent, provider.id);
      if (updated.target_agent === activeAgentRef.current) {
        setSnapshot(updated);
        setNoticeMessage(`已切换至「${provider.name}」`);
      }
    } catch (err) {
      if (activeAgentRef.current === targetAgent) {
        setErrorMessage(formatInvokeError(err));
      }
    } finally {
      if (activeAgentRef.current === targetAgent) {
        setSwitchingId(null);
      }
    }
  };

  const handleRequestExport = () => {
    setIsExportDialogOpen(true);
  };

  const handleConfirmExport = async () => {
    if (isExporting || isImporting) {
      return;
    }
    setIsExporting(true);
    try {
      const selectedPath = await selectExportFilePath();
      if (!selectedPath) {
        setIsExportDialogOpen(false);
        return;
      }
      const result = await exportProvidersToPath(selectedPath);
      setIsExportDialogOpen(false);
      setErrorMessage(null);
      setNoticeMessage(formatExportSuccessMessage(result));
    } catch (err) {
      setIsExportDialogOpen(false);
      setNoticeMessage(null);
      setErrorMessage(formatInvokeError(err));
    } finally {
      setIsExporting(false);
    }
  };

  const handleRequestImport = async () => {
    if (isExporting || isImporting) {
      return;
    }
    setIsImporting(true);
    const agentAtStart = activeAgent;
    try {
      const selectedPath = await selectImportFilePath();
      if (!selectedPath) {
        return;
      }
      setErrorMessage(null);
      setNoticeMessage(null);
      const result = await importProvidersFromPath(selectedPath);
      if (result.imported_count > 0) {
        const refreshed = await getTargetAgentSnapshot(agentAtStart);
        if (activeAgentRef.current === agentAtStart && refreshed.target_agent === agentAtStart) {
          setSnapshot(refreshed);
        }
      }
      setNoticeMessage(formatImportSuccessMessage(result));
    } catch (err) {
      setNoticeMessage(null);
      setErrorMessage(formatInvokeError(err));
    } finally {
      setIsImporting(false);
    }
  };

  const isEditingActive =
    editingProvider !== null && snapshot?.active_provider_id === editingProvider.id;
  const activeAgentLabel = targetAgentLabel(activeAgent);
  const emptyDescription =
    activeAgent === "claude_code"
      ? "添加一个第三方中转或官方 API Key Provider，即可一键安全切换连接配置，不影响 hooks、MCP 和插件设置。"
      : "添加一个第三方中转或官方 API Key Provider，即可一键安全切换 config.toml 与 auth.json 中的核心连接字段，保留注释与其余配置。";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                CC Switch Pure
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">极简离线配置切换器</p>
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="目标代理切换"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
          >
            {TARGET_AGENT_TABS.map((agentId) => {
              const selected = activeAgent === agentId;
              return (
                <button
                  key={agentId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectAgent(agentId)}
                  className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition ${
                    selected
                      ? "bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  }`}
                >
                  {targetAgentLabel(agentId)}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <ImportExportActions
              isExporting={isExporting}
              isImporting={isImporting}
              onRequestImport={() => void handleRequestImport()}
              onRequestExport={handleRequestExport}
            />
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              添加 Provider
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-6 py-6">
        {snapshot && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <div className="flex min-w-0 items-center gap-2">
              <FolderOpen className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="shrink-0">实时配置：</span>
              <span className="truncate font-mono text-slate-800 dark:text-slate-200">
                {snapshot.live_config_path}
              </span>
            </div>
            <button
              type="button"
              disabled={isRefreshing || loading}
              onClick={() => void handleRefreshSnapshot()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {isRefreshing ? "刷新中..." : "刷新状态"}
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              aria-label="关闭错误提示"
              onClick={() => setErrorMessage(null)}
              className="rounded p-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {noticeMessage && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <span>{noticeMessage}</span>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => setNoticeMessage(null)}
              className="rounded p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            正在加载配置...
          </div>
        ) : snapshot && snapshot.providers.length === 0 ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              尚未添加 {activeAgentLabel} Provider
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
              {emptyDescription}
            </p>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              添加第一个 Provider
            </button>
          </section>
        ) : (
          <section aria-label="Provider 列表" className="space-y-3">
            {snapshot?.providers.map((provider) => {
              const isActive = provider.id === snapshot.active_provider_id;
              return (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  isActive={isActive}
                  configDrift={isActive ? snapshot.config_drift : null}
                  isSwitching={switchingId === provider.id}
                  isDuplicating={duplicatingId === provider.id}
                  isReapplying={isReapplying}
                  onSwitch={handleSwitchProvider}
                  onReapply={() => void handleReapplyActiveProvider()}
                  onEdit={handleOpenEditModal}
                  onDuplicate={handleDuplicateProvider}
                  onDeleteRequest={handleRequestDeleteProvider}
                />
              );
            })}
          </section>
        )}
      </main>

      <ProviderFormModal
        isOpen={isFormModalOpen}
        targetAgent={activeAgent}
        editingProvider={editingProvider}
        isEditingActive={isEditingActive}
        isSubmitting={isSubmitting}
        submitError={modalError}
        onClose={handleCloseFormModal}
        onCreate={handleCreateProvider}
        onUpdate={handleUpdateProvider}
      />

      <DeleteProviderDialog
        provider={deletingProvider}
        isDeleting={isDeleting}
        deleteError={deleteError}
        onCancel={() => {
          setDeletingProvider(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDeleteProvider}
      />

      <ExportWarningDialog
        isOpen={isExportDialogOpen}
        isExporting={isExporting}
        onCancel={() => setIsExportDialogOpen(false)}
        onConfirm={handleConfirmExport}
      />
    </div>
  );
}
