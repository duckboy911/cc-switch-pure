import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DatabaseUpgrade } from "./components/DatabaseUpgrade";
import "./index.css";
import i18n, { i18nReady, syncLanguageFromSettings } from "./i18n";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MotionConfig } from "framer-motion";
import { queryClient } from "@/lib/query/queryClient";
import { settingsApi } from "@/lib/api/settings";
import { Toaster } from "@/components/ui/sonner";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { message } from "@tauri-apps/plugin-dialog";
import { exit } from "@tauri-apps/plugin-process";
import { FrontendErrorBoundary } from "./components/FrontendErrorBoundary";
import {
  installGlobalErrorHandlers,
  reportFrontendError,
} from "./lib/frontendLogger";
import { initializeInputModality } from "@/lib/inputModality";
import { initializeInterfacePrefs } from "@/lib/interfacePrefs";
import { disableContextMenu } from "@/lib/disableContextMenu";

installGlobalErrorHandlers();
disableContextMenu();

try {
  const ua = navigator.userAgent || "";
  const plat = (navigator.platform || "").toLowerCase();
  const isMac = /mac/i.test(ua) || plat.includes("mac");
  if (isMac) {
    document.body.classList.add("is-mac");
  }
} catch {
  // ignore platform detection failure
}

interface ConfigLoadErrorPayload {
  path?: string;
  error?: string;
  kind?: string;
  db_version?: number;
  supported_version?: number;
}

async function handleConfigLoadError(
  payload: ConfigLoadErrorPayload | null,
): Promise<void> {
  const path = payload?.path ?? "~/.cc-switch/config.json";
  const detail = payload?.error ?? "Unknown error";

  await message(
    i18n.t("errors.configLoadFailedMessage", {
      path,
      detail,
      defaultValue:
        "无法读取配置文件：\n{{path}}\n\n错误详情：\n{{detail}}\n\n请手动检查 JSON 是否有效，或从同目录的备份文件（如 config.json.bak）恢复。\n\n应用将退出以便您进行修复。",
    }),
    {
      title: i18n.t("errors.configLoadFailedTitle", {
        defaultValue: "配置加载失败",
      }),
      kind: "error",
    },
  );

  await exit(1);
}

try {
  void listen("configLoadError", async (evt) => {
    await handleConfigLoadError(evt.payload as ConfigLoadErrorPayload | null);
  });
} catch (e) {
  reportFrontendError("config_load_error_listener", e);
}

async function bootstrap() {
  initializeInterfacePrefs();

  const initErrorPromise = invoke("get_init_error").catch((e) => {
    reportFrontendError("get_init_error", e);
    return null;
  });
  await i18nReady.catch((e) => reportFrontendError("i18n_init", e));

  try {
    const initError = (await initErrorPromise) as ConfigLoadErrorPayload | null;
    if (initError && initError.kind === "db_version_too_new") {
      ReactDOM.createRoot(document.getElementById("root")!).render(
        <React.StrictMode>
          <FrontendErrorBoundary>
            <ThemeProvider defaultTheme="system" storageKey="cc-switch-theme">
              <DatabaseUpgrade payload={initError} />
              <Toaster />
            </ThemeProvider>
          </FrontendErrorBoundary>
        </React.StrictMode>,
      );
      return;
    }
    if (initError && (initError.path || initError.error)) {
      await handleConfigLoadError(initError);
      return;
    }
  } catch (e) {
    reportFrontendError("get_init_error", e);
  }

  initializeInputModality();

  void queryClient
    .fetchQuery({ queryKey: ["settings"], queryFn: () => settingsApi.get() })
    .then((settings) => syncLanguageFromSettings(settings.language))
    .catch((error) => reportFrontendError("startup_language_sync", error));

  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <FrontendErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider defaultTheme="system" storageKey="cc-switch-theme">
            <MotionConfig reducedMotion="user">
              <TooltipProvider delayDuration={0} skipDelayDuration={0}>
                <App />
              </TooltipProvider>
            </MotionConfig>
            <Toaster />
          </ThemeProvider>
        </QueryClientProvider>
      </FrontendErrorBoundary>
    </React.StrictMode>,
  );
}

void bootstrap();
