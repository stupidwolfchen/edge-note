use edgenote_core::{DockEdge, StickyKind, WindowBounds};
use tauri::{AppHandle, LogicalPosition, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::platform;

pub const STICKY_WIDTH: f64 = 280.0;
pub const STICKY_TASK_HEIGHT: f64 = 220.0;
pub const STICKY_NOTE_HEIGHT: f64 = 260.0;

/// Sanitizes an entity ID into a valid Tauri window label matching `sticky-*`.
pub fn sticky_window_label(id: &str) -> String {
    let clean: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .take(56)
        .collect();
    if clean.is_empty() {
        "sticky-item".to_string()
    } else {
        format!("sticky-{clean}")
    }
}

fn encode_query_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => {
                out.push('%');
                out.push_str(&format!("{byte:02X}"));
            }
        }
    }
    out
}

pub fn sticky_window_url(kind: StickyKind, id: &str) -> String {
    let kind_str = match kind {
        StickyKind::Task => "task",
        StickyKind::Note => "note",
    };
    format!(
        "index.html?view=sticky&kind={kind_str}&id={}",
        encode_query_component(id)
    )
}

fn default_sticky_bounds(
    app: &AppHandle,
    kind: StickyKind,
    dock_edge: DockEdge,
    cascade_index: usize,
) -> WindowBounds {
    let (work_x, work_y, work_w, work_h) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor().max(0.5);
            let a = m.work_area();
            (
                a.position.x as f64 / scale,
                a.position.y as f64 / scale,
                a.size.width as f64 / scale,
                a.size.height as f64 / scale,
            )
        })
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));

    let h = match kind {
        StickyKind::Task => STICKY_TASK_HEIGHT,
        StickyKind::Note => STICKY_NOTE_HEIGHT,
    };
    let offset = (cascade_index % 3) as f64 * 28.0;
    let x = match dock_edge {
        DockEdge::Right => (work_x + work_w - STICKY_WIDTH - 48.0 - offset).max(work_x + 24.0),
        DockEdge::Left => (work_x + 48.0 + offset).min(work_x + work_w - STICKY_WIDTH - 24.0),
    };
    let y = (work_y + 72.0 + offset).min((work_y + work_h - h - 24.0).max(work_y + 24.0));

    WindowBounds {
        x,
        y,
        w: STICKY_WIDTH,
        h,
    }
}

/// Closes a tear-off sticky window asynchronously without holding any mutex.
pub async fn close_sticky_window(app: AppHandle, id: String) {
    let label = sticky_window_label(&id);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.close();
    }
}

/// Opens or closes a tear-off sticky window asynchronously.
///
/// IMPORTANT: Runs `WebviewWindowBuilder::build()` inside `spawn_blocking` so it is
/// never invoked from a synchronous `#[tauri::command]`, menu callback, or while
/// holding any `Mutex` lock.
pub async fn sync_sticky_window(
    app: AppHandle,
    kind: StickyKind,
    id: String,
    open: bool,
    saved_bounds: Option<WindowBounds>,
    dock_edge: DockEdge,
    cascade_index: usize,
) -> Result<(), String> {
    let label = sticky_window_label(&id);
    if !open {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.close();
        }
        return Ok(());
    }

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.set_always_on_top(true);
        return Ok(());
    }

    let url = sticky_window_url(kind, &id);
    let bounds = saved_bounds
        .filter(|b| b.w.is_finite() && b.h.is_finite() && b.x.is_finite() && b.y.is_finite() && b.w >= 180.0 && b.h >= 120.0)
        .unwrap_or_else(|| default_sticky_bounds(&app, kind, dock_edge, cascade_index));

    let title = match kind {
        StickyKind::Task => "EdgeNote Sticky Task",
        StickyKind::Note => "EdgeNote Sticky Note",
    };

    let app_for_build = app.clone();
    let label_for_build = label.clone();
    let window = tauri::async_runtime::spawn_blocking(move || {
        WebviewWindowBuilder::new(
            &app_for_build,
            label_for_build,
            WebviewUrl::App(url.into()),
        )
        .title(title)
        .inner_size(bounds.w, bounds.h)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .disable_drag_drop_handler()
        .build()
    })
    .await
    .map_err(|e| format!("sticky spawn_blocking join error: {e}"))?
    .map_err(|e| format!("failed to build sticky window: {e}"))?;

    let _ = window.set_position(LogicalPosition::new(bounds.x, bounds.y));
    platform::configure_sticky_window(&window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sticky_label_and_url_are_safe() {
        let label = sticky_window_label("task/abc:123 def");
        assert_eq!(label, "sticky-task-abc-123-def");
        assert!(label.starts_with("sticky-"));

        let url = sticky_window_url(StickyKind::Note, "note 1&a=b");
        assert_eq!(url, "index.html?view=sticky&kind=note&id=note%201%26a%3Db");
    }
}
