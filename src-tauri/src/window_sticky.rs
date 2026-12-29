use edgenote_core::{DockEdge, StickyKind, WindowBounds};
use tauri::{AppHandle, LogicalPosition, Manager, Monitor, WebviewUrl, WebviewWindowBuilder};

use crate::platform;

pub const STICKY_WIDTH: f64 = 280.0;
pub const STICKY_TASK_HEIGHT: f64 = 220.0;
pub const STICKY_NOTE_HEIGHT: f64 = 260.0;

const MIN_VISIBLE_OVERLAP_W: f64 = 64.0;
const MIN_VISIBLE_OVERLAP_H: f64 = 48.0;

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

fn monitor_work_area(m: &Monitor) -> (f64, f64, f64, f64) {
    let scale = m.scale_factor().max(0.5);
    let a = m.work_area();
    let w = a.size.width as f64 / scale;
    let h = a.size.height as f64 / scale;
    if w > 0.0 && h > 0.0 {
        return (a.position.x as f64 / scale, a.position.y as f64 / scale, w, h);
    }
    let pos = m.position();
    let size = m.size();
    (
        pos.x as f64 / scale,
        pos.y as f64 / scale,
        size.width as f64 / scale,
        size.height as f64 / scale,
    )
}

/// Validates saved sticky window bounds against all currently connected monitor work
/// areas so unplugging an external display never strands a sticky note off-screen.
pub fn resolve_sticky_bounds_against_monitors(
    saved: Option<WindowBounds>,
    monitors: &[(f64, f64, f64, f64)],
    fallback: WindowBounds,
) -> WindowBounds {
    let Some(b) = saved.filter(|b| {
        b.w.is_finite()
            && b.h.is_finite()
            && b.x.is_finite()
            && b.y.is_finite()
            && b.w >= 180.0
            && b.h >= 120.0
    }) else {
        return fallback;
    };

    if monitors.is_empty() {
        return b;
    }

    let visible_on_any = monitors.iter().any(|&(mx, my, mw, mh)| {
        let overlap_w = (b.x + b.w).min(mx + mw) - b.x.max(mx);
        let overlap_h = (b.y + b.h).min(my + mh) - b.y.max(my);
        overlap_w >= MIN_VISIBLE_OVERLAP_W && overlap_h >= MIN_VISIBLE_OVERLAP_H
    });

    if visible_on_any {
        b
    } else {
        fallback
    }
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
        .map(|m| monitor_work_area(&m))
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
        platform::configure_sticky_window(&existing);
        let _ = existing.show();
        return Ok(());
    }

    let url = sticky_window_url(kind, &id);
    let monitors: Vec<(f64, f64, f64, f64)> = app
        .available_monitors()
        .map(|list| list.iter().map(monitor_work_area).collect())
        .unwrap_or_default();
    let fallback = default_sticky_bounds(&app, kind, dock_edge, cascade_index);
    let bounds = resolve_sticky_bounds_against_monitors(saved_bounds, &monitors, fallback);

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
        .visible(false)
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
    let _ = window.show();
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

    #[test]
    fn offscreen_saved_sticky_bounds_fallback_after_monitor_disconnect() {
        let monitors = vec![(0.0, 0.0, 1440.0, 900.0)];
        let fallback = WindowBounds {
            x: 1112.0,
            y: 72.0,
            w: STICKY_WIDTH,
            h: STICKY_TASK_HEIGHT,
        };

        // Saved on a disconnected second monitor to the right
        let offscreen = WindowBounds {
            x: 2400.0,
            y: 120.0,
            w: STICKY_WIDTH,
            h: STICKY_TASK_HEIGHT,
        };
        assert_eq!(
            resolve_sticky_bounds_against_monitors(Some(offscreen), &monitors, fallback.clone()),
            fallback
        );

        // Still visible on primary monitor
        let onscreen = WindowBounds {
            x: 400.0,
            y: 200.0,
            w: STICKY_WIDTH,
            h: STICKY_TASK_HEIGHT,
        };
        assert_eq!(
            resolve_sticky_bounds_against_monitors(Some(onscreen.clone()), &monitors, fallback),
            onscreen
        );
    }
}
