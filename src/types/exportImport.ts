export interface ExportProvidersResult {
  path: string;
  total_count: number;
  claude_code_count: number;
  codex_count: number;
}

export interface ImportProvidersResult {
  imported_count: number;
  claude_code_count: number;
  codex_count: number;
  renamed_id_count: number;
}
