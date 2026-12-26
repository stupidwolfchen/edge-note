use std::process::{Child, Command};
use objc2::runtime::AnyObject;
use objc2_app_kit::{
    NSFloatingWindowLevel, NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use tauri::WebviewWindow;

pub fn init_platform_env() {
    // Reserved for macOS GUI environment setup if needed.
}

pub fn open_external_url(url: &str) -> Result<Child, String> {
    Command::new("open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("open url: {e}"))
}

/// Tunes a floating borderless window on macOS so it floats across Spaces and
/// alongside fullscreen apps without harsh OS drop shadows.
pub fn configure_floating_window(window: &WebviewWindow) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(ptr) = win.ns_window() else {
            return;
        };
        if ptr.is_null() {
            return;
        }
        unsafe {
            let ns_win: &NSWindow = &*(ptr as *const NSWindow);
            ns_win.setLevel(NSFloatingWindowLevel);
            ns_win.setHasShadow(false);
            ns_win.setHidesOnDeactivate(false);
            ns_win.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::IgnoresCycle,
            );
            // If backed by an NSPanel subclass, ensure non-activating panel style is respected.
            let obj = ptr as *const AnyObject;
            if (*obj).is_kind_of_class(NSPanel::class()) {
                let panel: &NSPanel = &*(ptr as *const NSPanel);
                let mut mask = panel.styleMask();
                mask |= NSWindowStyleMask::NonactivatingPanel;
                panel.setStyleMask(mask);
            }
        }
    });
}

/// Fullscreen detection hook for macOS (safe fallback; real NSWorkspace check can be plugged in).
pub fn is_foreground_fullscreen() -> bool {
    false
}
