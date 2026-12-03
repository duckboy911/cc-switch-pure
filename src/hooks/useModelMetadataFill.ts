import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import {
  resolveModelMetadata,
  type ModelMetadataSource,
  type PresetModelSource,
  type ResolvedModelMetadata,
} from "@/lib/modelMetadata";
import { useLatestRef } from "./useLatestRef";

const FILLED_TOAST_ID = "model-metadata-filled";

/**
 * 表单从拉取列表里选中模型后，调 `fill(modelId, apply)` 用同地址预设补这一行空着的参数。
 */
export function useModelMetadataFill({
  baseUrl,
  presets,
}: {
  baseUrl: string;
  presets: () => readonly PresetModelSource[];
  prefetch?: boolean;
}) {
  const { t } = useTranslation();
  const baseUrlRef = useLatestRef(baseUrl);
  const presetsRef = useLatestRef(presets);

  const pending = useRef<{
    models: Set<string>;
    sources: Set<ModelMetadataSource>;
    timer?: ReturnType<typeof setTimeout>;
  }>({ models: new Set(), sources: new Set() });
  useEffect(() => () => clearTimeout(pending.current.timer), []);

  const notify = useCallback(
    (modelId: string, sources: readonly ModelMetadataSource[]) => {
      const batch = pending.current;
      batch.models.add(modelId);
      for (const source of sources) batch.sources.add(source);
      clearTimeout(batch.timer);
      batch.timer = setTimeout(() => {
        const models = [...batch.models];
        batch.models.clear();
        batch.sources.clear();
        const source = t("providerForm.modelMetadataSourcePreset", {
          defaultValue: "预设",
        });
        toast.info(
          models.length === 1
            ? t("providerForm.modelMetadataFilled", {
                model: models[0],
                source,
                defaultValue:
                  "已补全 {{model}} 的上下文等参数（来源：{{source}}），请核对",
              })
            : t("providerForm.modelMetadataFilledMany", {
                count: models.length,
                source,
                defaultValue:
                  "已补全 {{count}} 个模型的上下文等参数（来源：{{source}}），请核对",
              }),
          { id: FILLED_TOAST_ID },
        );
      }, 50);
    },
    [t],
  );

  return useCallback(
    (
      modelId: string,
      apply: (metadata: ResolvedModelMetadata) => boolean,
      options?: {
        baseUrl?: string;
        silent?: boolean;
      },
    ): void => {
      const metadata = resolveModelMetadata(modelId, {
        baseUrl: options?.baseUrl || baseUrlRef.current,
        presets: presetsRef.current(),
      });
      if (metadata && apply(metadata) && !options?.silent) {
        notify(modelId, metadata.sources);
      }
    },
    [baseUrlRef, notify, presetsRef],
  );
}
