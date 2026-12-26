use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use tauri::WebviewWindow;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

/// Early platform environment initialization called at the start of `run()`.
pub fn init_platform_env() {
    #[cfg(target_os = "macos")]
    macos::init_platform_env();
    #[cfg(target_os = "windows")]
    windows::init_platform_env();
    #[cfg(target_os = "linux")]
    linux::init_platform_env();
}

/// Strip Windows extended-length verbatim path prefix (`\\?\` or `\\?\UNC\`) safely
/// so paths passed to external tools or UI remain human- and tool-friendly.
#[allow(dead_code)]
pub fn simplify_path(path: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        windows::simplify_path(path)
    }
    #[cfg(not(target_os = "windows"))]
    {
        path.to_path_buf()
    }
}

/// Cross-platform canonicalize that strips Windows `\\?\` verbatim prefixes.
#[allow(dead_code)]
pub fn canonicalize_path(path: &Path) -> std::io::Result<PathBuf> {
    let abs = std::fs::canonicalize(path)?;
    Ok(simplify_path(&abs))
}

/// Configure a `std::process::Command` so Windows GUI apps never flash a console window.
#[allow(dead_code)]
pub fn configure_background_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        windows::configure_background_command(cmd);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// Open an external http/https URL using the host OS handler without flashing a console
/// window or truncating `&` query parameters via `cmd /C start`.
#[allow(dead_code)]
pub fn open_external_url(url: &str) -> Result<Child, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http/https URLs are supported".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        macos::open_external_url(trimmed)
    }
    #[cfg(target_os = "windows")]
    {
        windows::open_external_url(trimmed)
    }
    #[cfg(target_os = "linux")]
    {
        linux::open_external_url(trimmed)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        Err("Unsupported platform".to_string())
    }
}

/// Applies OS-specific floating / non-activating / shadowless tuning to the edge drawer window.
pub fn configure_drawer_window(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    macos::configure_floating_window(window);
    #[cfg(target_os = "windows")]
    windows::configure_floating_window(window);
    #[cfg(target_os = "linux")]
    linux::configure_floating_window(window);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let _ = window;
}

/// Applies OS-specific floating / shadowless tuning to a tear-off sticky window.
pub fn configure_sticky_window(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    macos::configure_floating_window(window);
    #[cfg(target_os = "windows")]
    windows::configure_floating_window(window);
    #[cfg(target_os = "linux")]
    linux::configure_floating_window(window);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let _ = window;
}

/// Checks whether the foreground app appears to be occupying a fullscreen space/window.
#[allow(dead_code)]
pub fn is_foreground_fullscreen() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::is_foreground_fullscreen()
    }
    #[cfg(target_os = "windows")]
    {
        windows::is_foreground_fullscreen()
    }
    #[cfg(target_os = "linux")]
    {
        linux::is_foreground_fullscreen()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_external_url_rejects_non_http_schemes() {
        assert!(open_external_url("file:///etc/passwd").is_err());
        assert!(open_external_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn simplify_path_preserves_regular_paths() {
        let p = Path::new("/tmp/edgenote");
        assert_eq!(simplify_path(p), p);
    }
}
