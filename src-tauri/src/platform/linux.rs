use std::path::Path;
use std::process::{Child, Command};
use tauri::WebviewWindow;

pub fn init_platform_env() {
    // Apply conservative NVIDIA/Wayland fallback only when the user did not override WebKit env vars.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
        && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none()
        && Path::new("/proc/driver/nvidia/version").exists()
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
    {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
}

pub fn open_external_url(url: &str) -> Result<Child, String> {
    Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("open url: {e}"))
}

/// Safe GTK/X11 floating-window fallback on Linux without invoking macOS/Windows private APIs.
pub fn configure_floating_window(window: &WebviewWindow, non_activating: bool) {
    let _ = window.set_always_on_top(true);
    let _ = window.set_skip_taskbar(true);
    let _ = window.set_focusable(!non_activating);
}

/// Linux X11/Wayland fullscreen detection fallback (returns false cleanly).
pub fn is_foreground_fullscreen() -> bool {
    false
}
