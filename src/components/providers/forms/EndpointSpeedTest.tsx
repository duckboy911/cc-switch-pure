import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X, AlertCircle, Save } from "lucide-react";
import type { AppId } from "@/lib/api";
import { vscodeApi } from "@/lib/api/vscode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FullScreenPanel } from "@/components/common/FullScreenPanel";
import type { CustomEndpoint, EndpointCandidate } from "@/types";

interface EndpointSpeedTestProps {
  appId: AppId;
  providerId?: string;
  value: string;
  onChange: (url: string) => void;
  initialEndpoints: EndpointCandidate[];
  visible?: boolean;
  onClose: () => void;
  autoSelect: boolean;
  onAutoSelectChange: (checked: boolean) => void;
  onCustomEndpointsChange?: (urls: string[]) => void;
}

interface EndpointEntry extends EndpointCandidate {
  id: string;
}

const randomId = () => `ep_${Math.random().toString(36).slice(2, 9)}`;

const normalizeEndpointUrl = (url: string): string =>
  url.trim().replace(/\/+$/, "");

const buildInitialEntries = (
  candidates: EndpointCandidate[],
  selected: string,
): EndpointEntry[] => {
  const map = new Map<string, EndpointEntry>();
  const addCandidate = (candidate: EndpointCandidate) => {
    const sanitized = candidate.url ? normalizeEndpointUrl(candidate.url) : "";
    if (!sanitized || map.has(sanitized)) return;
    map.set(sanitized, {
      id: candidate.id ?? randomId(),
      url: sanitized,
      isCustom: candidate.isCustom ?? false,
    });
  };

  candidates.forEach(addCandidate);

  const selectedUrl = normalizeEndpointUrl(selected);
  if (selectedUrl && !map.has(selectedUrl)) {
    addCandidate({ url: selectedUrl, isCustom: true });
  }

  return Array.from(map.values());
};

const EndpointSpeedTest: React.FC<EndpointSpeedTestProps> = ({
  appId,
  providerId,
  value,
  onChange,
  initialEndpoints,
  visible = true,
  onClose,
  onCustomEndpointsChange,
}) => {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<EndpointEntry[]>(() =>
    buildInitialEntries(initialEndpoints, value),
  );
  const [customUrl, setCustomUrl] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const normalizedSelected = normalizeEndpointUrl(value);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    const load = async () => {
      let merged = buildInitialEntries(initialEndpoints, value);
      if (providerId) {
        try {
          const customEndpoints: CustomEndpoint[] =
            await vscodeApi.getCustomEndpoints(appId, providerId);
          if (cancelled) return;
          const existing = new Set(merged.map((e) => e.url));
          for (const ep of customEndpoints) {
            const url = normalizeEndpointUrl(ep.url);
            if (url && !existing.has(url)) {
              existing.add(url);
              merged = [...merged, { id: randomId(), url, isCustom: true }];
            }
          }
        } catch {
          // Ignore backend read errors in fresh/draft providers
        }
      }
      if (!cancelled) {
        setEntries(merged);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [appId, initialEndpoints, providerId, value, visible]);

  const notifyCustomChange = useCallback(
    (next: EndpointEntry[]) => {
      if (!providerId && onCustomEndpointsChange) {
        onCustomEndpointsChange(
          next.filter((e) => e.isCustom).map((e) => e.url),
        );
      }
    },
    [onCustomEndpointsChange, providerId],
  );

  const handleSelect = (url: string) => {
    onChange(url);
  };

  const handleAddEndpoint = async () => {
    const cleaned = normalizeEndpointUrl(customUrl);
    if (!cleaned) {
      setAddError(t("endpointTest.enterValidUrl"));
      return;
    }
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setAddError(t("endpointTest.invalidUrlFormat"));
        return;
      }
    } catch {
      setAddError(t("endpointTest.invalidUrlFormat"));
      return;
    }
    if (entries.some((e) => e.url === cleaned)) {
      setAddError(t("endpointTest.urlExists"));
      return;
    }

    setAddError(null);
    setLastError(null);

    try {
      if (providerId) {
        await vscodeApi.addCustomEndpoint(appId, providerId, cleaned);
      }
      const next = [...entries, { id: randomId(), url: cleaned, isCustom: true }];
      setEntries(next);
      notifyCustomChange(next);
      setCustomUrl("");
      if (!normalizedSelected) {
        onChange(cleaned);
      }
    } catch (error) {
      setLastError(String(error));
    }
  };

  const handleRemoveEndpoint = async (entry: EndpointEntry) => {
    setLastError(null);
    try {
      if (providerId) {
        await vscodeApi.removeCustomEndpoint(appId, providerId, entry.url);
      }
      const next = entries.filter((e) => e.id !== entry.id);
      setEntries(next);
      notifyCustomChange(next);
      if (normalizedSelected === entry.url && next[0]) {
        onChange(next[0].url);
      }
    } catch (error) {
      setLastError(String(error));
    }
  };

  const footer = (
    <Button type="button" onClick={onClose} className="gap-1.5">
      <Save className="h-4 w-4" />
      {t("common.done")}
    </Button>
  );

  return (
    <FullScreenPanel
      isOpen={visible}
      title={t("endpointTest.title")}
      onClose={onClose}
      footer={footer}
    >
      <div className="glass rounded-xl p-6 border border-white/10 flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div className="text-sm text-fg-2">
            {entries.length} {t("endpointTest.endpoints")}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex gap-2">
            <Input
              type="text"
              value={customUrl}
              placeholder={t("endpointTest.addEndpointPlaceholder")}
              onChange={(event) => setCustomUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleAddEndpoint();
                }
              }}
              className="flex-1"
            />
            <Button
              type="button"
              onClick={() => void handleAddEndpoint()}
              variant="outline"
              size="icon"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          {addError && (
            <div className="flex items-center gap-1.5 text-xs text-danger-text">
              <AlertCircle className="h-3 w-3" />
              {addError}
            </div>
          )}
        </div>

        {entries.length > 0 ? (
          <div className="space-y-2">
            {entries.map((entry) => {
              const isSelected = normalizedSelected === entry.url;
              return (
                <div
                  key={entry.id}
                  onClick={() => handleSelect(entry.url)}
                  className={`group flex cursor-pointer items-center justify-between px-3 py-2.5 rounded-lg border transition text-fg-1 ${
                    isSelected
                      ? "border-primary/70 bg-primary/5 shadow-sm"
                      : "border-border bg-surface hover:bg-subtle"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div
                      className={`h-1.5 w-1.5 flex-shrink-0 rounded-full transition ${
                        isSelected ? "bg-action" : "bg-subtle"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-fg-1">
                        {entry.url}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleRemoveEndpoint(entry);
                    }}
                    className="opacity-0 transition hover:text-danger-text group-hover:opacity-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-border bg-subtle px-4 py-8 text-center text-sm text-fg-2">
            {t("endpointTest.empty")}
          </div>
        )}

        {lastError && (
          <div className="flex items-center gap-1.5 text-xs text-danger-text">
            <AlertCircle className="h-3 w-3" />
            {lastError}
          </div>
        )}
      </div>
    </FullScreenPanel>
  );
};

export default EndpointSpeedTest;
