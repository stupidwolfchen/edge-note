use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use tauri::WebviewWindow;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const GWL_EXSTYLE: i32 = -20;
const WS_EX_NOACTIVATE: isize = 0x0800_0000;
const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
const SWP_NOSIZE: u32 = 0x0001;
const SWP_NOMOVE: u32 = 0x0002;
const SWP_NOZORDER: u32 = 0x0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_FRAMECHANGED: u32 = 0x0020;

const QUNS_BUSY: i32 = 2;
const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
const QUNS_PRESENTATION_MODE: i32 = 4;

#[link(name = "user32")]
extern "system" {
    fn GetWindowLongPtrW(hwnd: isize, n_index: i32) -> isize;
    fn SetWindowLongPtrW(hwnd: isize, n_index: i32, dw_new_long: isize) -> isize;
    fn SetWindowPos(
        hwnd: isize,
        hwnd_insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        u_flags: u32,
    ) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn SHQueryUserNotificationState(pquns: *mut i32) -> i32;
}

pub fn init_platform_env() {
    // Reserved for Windows WebView2 environment flags if needed.
}

pub fn simplify_path(path: &Path) -> PathBuf {
    if let Some(s) = path.to_str() {
        if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

pub fn configure_background_command(cmd: &mut Command) {
    cmd.creation_flags(CREATE_NO_WINDOW);
}

pub fn open_external_url(url: &str) -> Result<Child, String> {
    let mut cmd = Command::new("rundll32");
    cmd.args(["url.dll,FileProtocolHandler", url]);
    configure_background_command(&mut cmd);
    cmd.spawn().map_err(|e| format!("open url: {e}"))
}

/// Tunes Windows floating window styles:
/// - Always keeps `WS_EX_TOOLWINDOW` + `skip_taskbar(true)` + `shadow(false)` so the
///   drawer and tear-off stickies stay clean and off the taskbar / Alt+Tab list.
/// - Applies `WS_EX_NOACTIVATE` + `set_focusable(false)` on passive surfaces (Ear Tab
///   and tear-off stickies) so showing them never steals focus from the active app,
///   and clears `WS_EX_NOACTIVATE` when the interactive drawer opens for text / IME input.
pub fn configure_floating_window(window: &WebviewWindow, non_activating: bool) {
    let _ = window.set_always_on_top(true);
    let _ = window.set_shadow(false);
    let _ = window.set_skip_taskbar(true);
    let _ = window.set_focusable(!non_activating);

    if let Ok(hwnd) = window.hwnd() {
        let hwnd_val = hwnd.0 as isize;
        unsafe {
            let cur = GetWindowLongPtrW(hwnd_val, GWL_EXSTYLE);
            let next = if non_activating {
                cur | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            } else {
                (cur | WS_EX_TOOLWINDOW) & !WS_EX_NOACTIVATE
            };
            if next != cur {
                let _ = SetWindowLongPtrW(hwnd_val, GWL_EXSTYLE, next);
                let _ = SetWindowPos(
                    hwnd_val,
                    0,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
}

/// Detects Windows fullscreen games, video players, and presentation mode via
/// `SHQueryUserNotificationState` (no extra crate dependency). Fails closed (`false`).
pub fn is_foreground_fullscreen() -> bool {
    let mut state: i32 = 0;
    let hr = unsafe { SHQueryUserNotificationState(&mut state) };
    hr == 0 && matches!(state, QUNS_BUSY | QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE)
}
