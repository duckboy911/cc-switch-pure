import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { AppConfigSection } from "@/components/settings/sections/AppConfigSection";
import type { SettingsFormState } from "@/hooks/useSettings";
import { server } from "../msw/server";

const TAURI_ENDPOINT = "http://tauri.local";

function renderSection(
  overrides: Partial<SettingsFormState> = {},
  onAutoSave = vi.fn().mockResolvedValue(true),
) {
  const settings: SettingsFormState = {
    useAppWindowControls: false,
    preserveCodexOfficialAuthOnSwitch: false,
    syncCodexDesktopModel: true,
    codexStackClassicTools: true,
    language: "zh",
    ...overrides,
  };
  return {
    onAutoSave,
    ...render(
      <AppConfigSection
        settings={settings}
        savedSettings={settings}
        appConfigDir=""
        initialAppConfigDir=""
        resolvedDirs={{
          appConfig: "/home/mock/.cc-switch-pure",
          claude: "/home/mock/.claude",
          codex: "/home/mock/.codex",
          pi: "/home/mock/.pi/agent",
          dsh: "/home/mock/.dsh",
          zcode: "/home/mock/.zcode",
        }}
        isSaving={false}
        onAutoSave={onAutoSave}
        onDirectoryChange={vi.fn()}
        onAppConfigDirChange={vi.fn()}
        onBrowseDirectory={vi.fn().mockResolvedValue(undefined)}
        onBrowseAppConfigDir={vi.fn().mockResolvedValue(undefined)}
        onResetDirectory={vi.fn().mockResolvedValue(undefined)}
        onResetAppConfigDir={vi.fn().mockResolvedValue(undefined)}
        onSaveDirectories={vi.fn().mockResolvedValue(undefined)}
      />,
    ),
  };
}

describe("Codex Desktop sync controls in AppConfigSection", () => {
  it("renders syncCodexDesktopModel switch enabled by default and saves toggles", async () => {
    const user = userEvent.setup();
    const { onAutoSave } = renderSection();

    const toggle = screen.getByRole("switch", {
      name: "settings.syncCodexDesktopModel",
    });
    expect(toggle).toBeChecked();

    await user.click(toggle);
    expect(onAutoSave).toHaveBeenCalledWith({ syncCodexDesktopModel: false });
  });

  it("invokes sync_codex_desktop_model_state when clicking Sync now", async () => {
    const user = userEvent.setup();
    const called = vi.fn();
    server.use(
      http.post(`${TAURI_ENDPOINT}/sync_codex_desktop_model_state`, () => {
        called();
        return HttpResponse.json({
          model: "deepseek-flash",
          reasoningEffort: "high",
          desktopDetected: true,
          sqliteUpdated: true,
          jsonUpdated: true,
          catalogWritten: true,
          warnings: [],
        });
      }),
    );

    renderSection();
    const button = screen.getByRole("button", {
      name: "settings.syncCodexDesktopModelAction",
    });
    await user.click(button);

    await waitFor(() => expect(called).toHaveBeenCalledTimes(1));
  });
});
