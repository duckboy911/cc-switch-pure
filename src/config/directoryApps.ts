import type { AppId } from "@/lib/api";
import type { Settings } from "@/types";

/**
 * 能改配置目录的应用，一个应用一行，顺序就是设置页里的顺序。
 */
export const DIRECTORY_APPS = [
  {
    app: "claude",
    field: "claudeConfigDir",
    defaultFolder: ".claude",
    placeholderKey: "settings.browsePlaceholderClaude",
    syncsLive: true,
  },
  {
    app: "codex",
    field: "codexConfigDir",
    defaultFolder: ".codex",
    placeholderKey: "settings.browsePlaceholderCodex",
    syncsLive: true,
  },
  {
    app: "pi",
    field: "piConfigDir",
    defaultFolder: ".pi/agent",
    placeholderKey: "settings.browsePlaceholderPi",
    syncsLive: false,
  },
  {
    app: "dsh",
    field: "dshConfigDir",
    defaultFolder: ".dsh",
    placeholderKey: "settings.browsePlaceholderDsh",
    syncsLive: false,
  },
  {
    app: "zcode",
    field: "zcodeConfigDir",
    defaultFolder: ".zcode",
    placeholderKey: "settings.browsePlaceholderZcode",
    syncsLive: true,
  },
] as const satisfies readonly {
  app: AppId;
  field: keyof Settings;
  defaultFolder: string;
  placeholderKey: string;
  syncsLive: boolean;
}[];

type DirectoryApp = (typeof DIRECTORY_APPS)[number];
export type DirectoryAppId = DirectoryApp["app"];
export type DirectoryField = DirectoryApp["field"];
export type DirectoryFields = Pick<Settings, DirectoryField>;

export const DIRECTORY_APP = Object.fromEntries(
  DIRECTORY_APPS.map((entry) => [entry.app, entry]),
) as Record<DirectoryAppId, DirectoryApp>;

export const sanitizeDir = (value?: string | null): string | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/** 每个目录字段去掉首尾空白，空的变成 undefined；键按表的顺序 */
export const sanitizeDirectoryFields = (
  source: Partial<DirectoryFields> | null | undefined,
): DirectoryFields =>
  Object.fromEntries(
    DIRECTORY_APPS.map(({ field }) => [field, sanitizeDir(source?.[field])]),
  ) as DirectoryFields;
