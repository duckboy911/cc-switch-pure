import React, { useMemo, useState } from "react";
import {
  getIcon,
  hasIcon,
  getIconMetadata,
  getIconUrl,
  isUrlIcon,
  isDarkInk,
  adaptSvgToTheme,
  isTileIcon,
} from "@/icons/extracted";
import { cn } from "@/lib/utils";

interface ProviderIconProps {
  icon?: string;
  name: string;
  color?: string;
  size?: number | string;
  className?: string;
  showFallback?: boolean;
  fallbackClassName?: string;
}

export function getProviderInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return Array.from(
    words
      .map((word) => Array.from(word)[0])
      .filter(Boolean)
      .join(""),
  )
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const ProviderIcon: React.FC<ProviderIconProps> = ({
  icon,
  name,
  color,
  size = 32,
  className,
  showFallback = true,
  fallbackClassName,
}) => {
  const { svg: iconSvg, adapted } = useMemo(() => {
    if (icon && !isUrlIcon(icon) && hasIcon(icon)) {
      const raw = getIcon(icon);
      const themed = isTileIcon(icon) ? raw : adaptSvgToTheme(raw);
      return { svg: themed, adapted: themed !== raw };
    }
    return { svg: "", adapted: false };
  }, [icon]);

  const iconUrl = useMemo(() => {
    if (icon && isUrlIcon(icon)) {
      return getIconUrl(icon);
    }
    return "";
  }, [icon]);

  const [brokenUrl, setBrokenUrl] = useState<string>();

  const sizeStyle = useMemo(() => {
    const sizeValue = typeof size === "number" ? `${size}px` : size;
    return {
      width: sizeValue,
      height: sizeValue,
      fontSize: sizeValue,
      lineHeight: 1,
    };
  }, [size]);

  const effectiveColor = useMemo(() => {
    if (adapted) return undefined;
    let resolved: string | undefined;
    if (color && typeof color === "string" && color.trim() !== "") {
      resolved = color;
    } else if (icon) {
      const metadata = getIconMetadata(icon);
      if (metadata?.defaultColor && metadata.defaultColor !== "currentColor") {
        resolved = metadata.defaultColor;
      }
    }
    return isDarkInk(resolved) ? undefined : resolved;
  }, [color, icon, adapted]);

  if (iconSvg) {
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center flex-shrink-0",
          className,
        )}
        title={name}
        style={{ ...sizeStyle, color: effectiveColor }}
        dangerouslySetInnerHTML={{ __html: iconSvg }}
      />
    );
  }

  if (iconUrl && iconUrl !== brokenUrl) {
    return (
      <img
        src={iconUrl}
        onError={() => setBrokenUrl(iconUrl)}
        alt={name}
        title={name}
        className={cn(
          "inline-flex items-center justify-center flex-shrink-0 object-contain",
          className,
        )}
        style={{ width: sizeStyle.width, height: sizeStyle.height }}
        loading="lazy"
      />
    );
  }

  if (showFallback) {
    const initials = getProviderInitials(name);
    const fallbackFontSize =
      typeof size === "number" ? `${Math.max(size * 0.5, 12)}px` : "0.5em";
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center flex-shrink-0 rounded-lg whitespace-nowrap",
          "bg-muted text-muted-foreground font-semibold",
          className,
          fallbackClassName,
        )}
        title={name}
        style={sizeStyle}
      >
        <span style={{ fontSize: fallbackFontSize }}>{initials}</span>
      </span>
    );
  }

  return null;
};
