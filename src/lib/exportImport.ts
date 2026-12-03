import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

import type { ExportProvidersResult, ImportProvidersResult } from "@/types/exportImport";

const JSON_DIALOG_FILTERS = [{ name: "JSON 配置文件", extensions: ["json"] }];
const DEFAULT_EXPORT_FILENAME = "cc-switch-pure-providers.json";

export async function selectExportFilePath(): Promise<string | null> {
  return save({
    title: "导出 Provider 配置",
    defaultPath: DEFAULT_EXPORT_FILENAME,
    filters: JSON_DIALOG_FILTERS,
  });
}

export async function selectImportFilePath(): Promise<string | null> {
  const selection: string | string[] | null = await open({
    title: "导入 Provider 配置",
    multiple: false,
    directory: false,
    filters: JSON_DIALOG_FILTERS,
  });
  if (Array.isArray(selection)) {
    return selection[0] ?? null;
  }
  return selection;
}

export async function exportProvidersToPath(path: string): Promise<ExportProvidersResult> {
  return invoke<ExportProvidersResult>("export_providers", { path });
}

export async function importProvidersFromPath(path: string): Promise<ImportProvidersResult> {
  return invoke<ImportProvidersResult>("import_providers", { path });
}

export function formatExportSuccessMessage(result: ExportProvidersResult): string {
  return `已导出 ${result.total_count} 个 Provider（Claude Code ${result.claude_code_count} 个，Codex ${result.codex_count} 个）至 ${result.path}`;
}

export function formatImportSuccessMessage(result: ImportProvidersResult): string {
  if (result.imported_count === 0) {
    return "导出文件中没有可导入的 Provider，当前配置未变更";
  }
  const collisionNote =
    result.renamed_id_count > 0
      ? `，已为 ${result.renamed_id_count} 个冲突条目分配新 ID`
      : "";
  return `已导入 ${result.imported_count} 个 Provider（Claude Code ${result.claude_code_count} 个，Codex ${result.codex_count} 个${collisionNote}），当前生效配置保持不变`;
}
