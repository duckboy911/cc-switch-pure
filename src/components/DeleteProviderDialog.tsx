import { Trash2, X } from "lucide-react";

import type { Provider } from "@/types/provider";

interface DeleteProviderDialogProps {
  provider: Provider | null;
  isDeleting: boolean;
  deleteError: string | null;
  onCancel: () => void;
  onConfirm: (provider: Provider) => Promise<void>;
}

export function DeleteProviderDialog({
  provider,
  isDeleting,
  deleteError,
  onCancel,
  onConfirm,
}: DeleteProviderDialogProps) {
  if (!provider) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-provider-dialog-title"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2
              id="delete-provider-dialog-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              确认删除 Provider
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭删除确认对话框"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          确定要删除「<span className="font-semibold text-slate-900 dark:text-slate-100">{provider.name}</span>
          」吗？此操作仅从本地列表中移除该条目，不会修改当前实时配置。
        </p>

        {deleteError && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
          >
            {deleteError}
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            取消
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => void onConfirm(provider)}
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isDeleting ? "删除中..." : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}
