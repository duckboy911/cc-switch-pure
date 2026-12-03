import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowLeftRight, FolderOpen, Plus, X } from "lucide-react";

import { DeleteProviderDialog } from "@/components/DeleteProviderDialog";
import { ProviderCard } from "@/components/ProviderCard";
import { ProviderFormModal } from "@/components/ProviderFormModal";
import {
  addProvider,
  deleteProvider,
  duplicateProvider,
  formatInvokeError,
  getTargetAgentSnapshot,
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

const ACTIVE_AGENT: TargetAgent = "claude_code";
const ACTIVE_DELETE_GUARD_MESSAGE =
  "无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除";

export default function App() {
  const [snapshot, setSnapshot] = useState<TargetAgentSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [deletingProvider, setDeletingProvider] = useState<Provider | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const next = await getTargetAgentSnapshot(ACTIVE_AGENT);
      setSnapshot(next);
    } catch (err) {
      setErrorMessage(formatInvokeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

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
    setIsSubmitting(true);
    setModalError(null);
    try {
      const updated = await addProvider(input);
      setSnapshot(updated);
      setIsFormModalOpen(false);
      setEditingProvider(null);
      setErrorMessage(null);
      setNoticeMessage(`已保存 Provider「${input.name}」`);
    } catch (err) {
      setModalError(formatInvokeError(err));
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateProvider = async (input: UpdateProviderInput) => {
    const wasActive = snapshot?.active_provider_id === input.id;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const updated = await updateProvider(input);
      setSnapshot(updated);
      setIsFormModalOpen(false);
      setEditingProvider(null);
      setErrorMessage(null);
      setNoticeMessage(
        wasActive
          ? `已更新当前生效 Provider「${input.name}」并重新写入实时配置`
          : `已更新 Provider「${input.name}」`,
      );
    } catch (err) {
      setModalError(formatInvokeError(err));
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDuplicateProvider = async (provider: Provider) => {
    const previousIds = new Set(snapshot?.providers.map((item) => item.id) ?? []);
    setDuplicatingId(provider.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await duplicateProvider(ACTIVE_AGENT, provider.id);
      const created = updated.providers.find((item) => !previousIds.has(item.id));
      setSnapshot(updated);
      setNoticeMessage(`已复制 Provider「${created?.name ?? provider.name}」`);
    } catch (err) {
      setErrorMessage(formatInvokeError(err));
    } finally {
      setDuplicatingId(null);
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
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const updated = await deleteProvider(ACTIVE_AGENT, provider.id);
      setSnapshot(updated);
      setDeletingProvider(null);
      setErrorMessage(null);
      setNoticeMessage(`已删除 Provider「${provider.name}」`);
    } catch (err) {
      setDeleteError(formatInvokeError(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSwitchProvider = async (provider: Provider) => {
    setSwitchingId(provider.id);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const updated = await switchProvider(ACTIVE_AGENT, provider.id);
      setSnapshot(updated);
      setNoticeMessage(`已切换至「${provider.name}」`);
    } catch (err) {
      setErrorMessage(formatInvokeError(err));
    } finally {
      setSwitchingId(null);
    }
  };

  const isEditingActive =
    editingProvider !== null && snapshot?.active_provider_id === editingProvider.id;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-4">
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
            className="flex items-center rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className="rounded-md bg-white px-3.5 py-1.5 text-sm font-medium text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100"
            >
              Claude Code
            </button>
          </nav>

          <button
            type="button"
            onClick={handleOpenAddModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            添加 Provider
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-6 py-6">
        {snapshot && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <FolderOpen className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="shrink-0">实时配置：</span>
            <span className="truncate font-mono text-slate-800 dark:text-slate-200">
              {snapshot.live_config_path}
            </span>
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
              尚未添加 Claude Code Provider
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
              添加一个第三方中转或官方 API Key Provider，即可一键安全切换连接配置，不影响
              hooks、MCP 和插件设置。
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
            {snapshot?.providers.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                isActive={provider.id === snapshot.active_provider_id}
                isSwitching={switchingId === provider.id}
                isDuplicating={duplicatingId === provider.id}
                onSwitch={handleSwitchProvider}
                onEdit={handleOpenEditModal}
                onDuplicate={handleDuplicateProvider}
                onDeleteRequest={handleRequestDeleteProvider}
              />
            ))}
          </section>
        )}
      </main>

      <ProviderFormModal
        isOpen={isFormModalOpen}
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
    </div>
  );
}
