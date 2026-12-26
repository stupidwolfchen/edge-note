use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use tauri::WebviewWindow;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

/// Safe Windows floating-window hook (always-on-top & shadowless are configured in tauri.conf.json).
pub fn configure_floating_window(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
    let _ = window.set_shadow(false);
}

/// Fullscreen detection hook for Windows (safe stub; SHQueryUserNotificationState can be added later).
pub fn is_foreground_fullscreen() -> bool {
    false
}
