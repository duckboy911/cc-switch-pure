import { renderHook, act, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import i18n from "i18next";
import { useSettingsForm } from "@/hooks/useSettingsForm";

const useSettingsQueryMock = vi.fn();

vi.mock("@/lib/query", () => ({
  useSettingsQuery: (...args: unknown[]) => useSettingsQueryMock(...args),
}));

let changeLanguageSpy: ReturnType<typeof vi.spyOn<any, any>>;

beforeEach(() => {
  useSettingsQueryMock.mockReset();
  window.localStorage.clear();
  (i18n as any).language = "zh";
  changeLanguageSpy = vi
    .spyOn(i18n, "changeLanguage")
    .mockImplementation(async (lang?: string) => {
      (i18n as any).language = lang;
      return i18n.t;
    });
});

afterEach(() => {
  changeLanguageSpy.mockRestore();
});

describe("useSettingsForm Hook", () => {
  it("ignores an unsupported cached language sharing the Chinese prefix", () => {
    useSettingsQueryMock.mockReturnValue({ data: null, isLoading: false });
    window.localStorage.setItem("language", "zha");
    (i18n as any).language = "en";
    const { result } = renderHook(() => useSettingsForm());
    expect(result.current.readPersistedLanguage()).toBe("en");
  });

  it.each([
    ["zh", "zh"],
    ["zh-CN", "zh"],
    ["zh-Hant-TW", "zh"],
    ["en", "en"],
  ])("normalizes the cached language tag %s to %s", (language, expected) => {
    useSettingsQueryMock.mockReturnValue({ data: null, isLoading: false });
    window.localStorage.setItem("language", language);
    const { result } = renderHook(() => useSettingsForm());
    expect(result.current.readPersistedLanguage()).toBe(expected);
  });

  it("renders normalized cached settings on the first commit", () => {
    useSettingsQueryMock.mockReturnValue({
      data: {
        useAppWindowControls: undefined,
        preserveCodexOfficialAuthOnSwitch: undefined,
        syncCodexDesktopModel: undefined,
        codexStackClassicTools: undefined,
        claudeConfigDir: "  /Users/demo  ",
        codexConfigDir: "   ",
        language: "en",
      },
      isLoading: false,
    });

    const onCommit = vi.fn();
    renderHook(() => {
      const { settings, initialLanguage } = useSettingsForm();
      useLayoutEffect(() => {
        onCommit(settings, initialLanguage);
      }, [settings, initialLanguage]);
    });

    expect(onCommit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        useAppWindowControls: false,
        preserveCodexOfficialAuthOnSwitch: false,
        syncCodexDesktopModel: true,
        codexStackClassicTools: true,
        claudeConfigDir: "/Users/demo",
        codexConfigDir: undefined,
        language: "en",
      }),
      "en",
    );
    expect(changeLanguageSpy).toHaveBeenCalledWith("en");
  });

  it("waits for the query when the settings cache is empty", () => {
    useSettingsQueryMock.mockReturnValue({ data: undefined, isLoading: true });
    const { result, rerender } = renderHook(() => useSettingsForm());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.settings).toBeNull();

    useSettingsQueryMock.mockReturnValue({
      data: { useAppWindowControls: true, language: "en" },
      isLoading: false,
    });
    rerender();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.settings).toMatchObject({
      useAppWindowControls: true,
      language: "en",
    });
  });

  it("prioritizes reading language from local storage in readPersistedLanguage", () => {
    useSettingsQueryMock.mockReturnValue({ data: null, isLoading: false });
    window.localStorage.setItem("language", "en");

    const { result } = renderHook(() => useSettingsForm());

    const lang = result.current.readPersistedLanguage();
    expect(lang).toBe("en");
    expect(changeLanguageSpy).not.toHaveBeenCalled();
  });

  it("updates fields and syncs language when language changes in updateSettings", () => {
    useSettingsQueryMock.mockReturnValue({ data: null, isLoading: false });

    const { result } = renderHook(() => useSettingsForm());

    act(() => {
      result.current.updateSettings({ useAppWindowControls: true });
    });

    expect(result.current.settings?.useAppWindowControls).toBe(true);

    changeLanguageSpy.mockClear();
    act(() => {
      result.current.updateSettings({ language: "en" });
    });

    expect(result.current.settings?.language).toBe("en");
    expect(changeLanguageSpy).toHaveBeenCalledWith("en");
  });

  it("resets with server data and restores initial language in resetSettings", async () => {
    useSettingsQueryMock.mockReturnValue({
      data: {
        useAppWindowControls: false,
        claudeConfigDir: "/origin",
        codexConfigDir: null,
        language: "en",
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useSettingsForm());

    await waitFor(() => {
      expect(result.current.settings).not.toBeNull();
    });

    changeLanguageSpy.mockClear();
    (i18n as any).language = "zh";

    act(() => {
      result.current.resetSettings({
        useAppWindowControls: true,
        claudeConfigDir: "  /reset  ",
        codexConfigDir: "   ",
        language: "zh",
      });
    });

    const settings = result.current.settings!;
    expect(settings.useAppWindowControls).toBe(true);
    expect(settings.claudeConfigDir).toBe("/reset");
    expect(settings.codexConfigDir).toBeUndefined();
    expect(settings.language).toBe("zh");
    expect(result.current.initialLanguage).toBe("en");
    expect(changeLanguageSpy).toHaveBeenCalledWith("en");
  });

  it("does not call changeLanguage repeatedly when language is consistent in syncLanguage", async () => {
    useSettingsQueryMock.mockReturnValue({
      data: {
        claudeConfigDir: null,
        codexConfigDir: null,
        language: "zh",
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useSettingsForm());

    await waitFor(() => {
      expect(result.current.settings).not.toBeNull();
    });

    changeLanguageSpy.mockClear();
    (i18n as any).language = "zh";

    act(() => {
      result.current.syncLanguage("zh");
    });

    expect(changeLanguageSpy).not.toHaveBeenCalled();
  });
});
