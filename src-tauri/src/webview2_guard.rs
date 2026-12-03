//! Windows WebView2 Runtime guard.
//!
//! The MSI no longer downloads WebView2 during install (an unreachable download server made
//! the whole install roll back with Error 1722), so the app checks for the runtime at startup
//! and explains how to install it instead of failing to open a window.

use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging as wm;

const WEBVIEW2_DOWNLOAD_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

const MISSING_WEBVIEW2_MESSAGE: &str = concat!(
    "CC Switch Pure 需要 Microsoft Edge WebView2 运行时，但当前系统未检测到该组件。\n\n",
    "Windows 11 与已更新的 Windows 10 通常已自带；",
    "如果缺失，请从微软官网下载安装 WebView2 Runtime 后重新打开本程序。\n\n",
    "是否现在打开微软官方下载页面？"
);

/// Returns `true` when the WebView2 Runtime is available. Otherwise shows a native dialog
/// offering to open Microsoft's download page and returns `false`.
pub(crate) fn ensure_webview2_runtime() -> bool {
    if tauri::webview_version().is_ok() {
        return true;
    }

    let text = wide(MISSING_WEBVIEW2_MESSAGE);
    let caption = wide("CC Switch Pure");
    let choice = unsafe {
        wm::MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            wm::MB_YESNO | wm::MB_ICONERROR | wm::MB_SETFOREGROUND,
        )
    };

    if choice == wm::IDYES {
        let verb = wide("open");
        let url = wide(WEBVIEW2_DOWNLOAD_URL);
        unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                url.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                wm::SW_SHOWNORMAL,
            );
        }
    }

    false
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}
