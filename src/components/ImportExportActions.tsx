import { Download, Upload } from "lucide-react";

interface ImportExportActionsProps {
  isExporting: boolean;
  isImporting: boolean;
  onRequestImport: () => void;
  onRequestExport: () => void;
}

export function ImportExportActions({
  isExporting,
  isImporting,
  onRequestImport,
  onRequestExport,
}: ImportExportActionsProps) {
  const busy = isExporting || isImporting;

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={onRequestImport}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <Upload className="h-4 w-4" aria-hidden="true" />
        {isImporting ? "导入中..." : "导入配置"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onRequestExport}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        导出配置
      </button>
    </div>
  );
}
