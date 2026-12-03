import { ShieldAlert, X } from "lucide-react";

interface ExportWarningDialogProps {
  isOpen: boolean;
  isExporting: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function ExportWarningDialog({
  isOpen,
  isExporting,
  onCancel,
  onConfirm,
}: ExportWarningDialogProps) {
  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-warning-dialog-title"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2
              id="export-warning-dialog-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              导出配置安全提示
            </h2>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onCancel}
            aria-label="关闭导出安全提示对话框"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <p>
            导出的 JSON 文件将包含所有已保存的 Claude Code 与 Codex Provider 配置，其中包含未加密的
            <span className="font-semibold text-amber-700 dark:text-amber-300"> 明文 API Key</span>
            。
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            导出内容仅用于离线备份或跨设备迁移，不包含本机备份目录或实时配置文件路径。请妥善保管导出文件，切勿上传至公开仓库或通过不安全渠道分享。
          </p>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isExporting}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            取消
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void onConfirm()}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isExporting ? "导出中..." : "已知晓，继续导出"}
          </button>
        </div>
      </div>
    </div>
  );
}
