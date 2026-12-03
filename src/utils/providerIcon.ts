import type { AppId } from "@/lib/api/types";

export function resolveProviderIcon(
  _appId: AppId,
  icon?: string,
  _iconColor?: string,
): string | undefined {
  const normalizedIcon = icon?.trim();
  return normalizedIcon || undefined;
}
