import type { AppId } from "@/lib/api";
import { ProviderIcon } from "@/components/ProviderIcon";
import { cn } from "@/lib/utils";

/** 应用名：品牌名不翻译。 */
export const APP_DISPLAY_NAME: Record<AppId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  pi: "Pi",
  dsh: "DeepSeek Harness",
  zcode: "ZCode",
};

const APP_ICON_NAME: Record<AppId, string> = {
  claude: "claude",
  codex: "openai",
  pi: "pi",
  dsh: "deepseek",
  zcode: "zcode",
};

interface AppGlyphProps {
  app: AppId;
  size?: number;
  badgeClassName?: string;
  className?: string;
}

/** 应用图标（装饰性，名称由旁边的文字或按钮的 aria-label 提供）。 */
export function AppGlyph({ app, size = 16, className }: AppGlyphProps) {
  return (
    <span
      aria-hidden="true"
      data-app-glyph={app}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        className,
      )}
      style={{ width: size + 2, height: size + 2 }}
    >
      <ProviderIcon
        icon={APP_ICON_NAME[app]}
        name=""
        size={size}
        showFallback={false}
      />
    </span>
  );
}
