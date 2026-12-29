use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use edgenote_core::{clamp_ear_tab_y_ratio, DockEdge, DrawerState};
use tauri::{AppHandle, Manager, Monitor};

use crate::platform;

pub const DRAWER_WINDOW_LABEL: &str = "drawer";

pub const EAR_WIDTH: f64 = 28.0;
pub const EAR_HEIGHT: f64 = 84.0;
pub const DRAWER_WIDTH: f64 = 344.0;
pub const DRAWER_MAX_HEIGHT: f64 = 680.0;
pub const DRAWER_MIN_HEIGHT: f64 = 420.0;
pub const DRAWER_HEIGHT_RATIO: f64 = 0.82;
pub const EDGE_MARGIN_Y: f64 = 12.0;

/// Grace period (ms) after opening/focusing the drawer during which transient OS
/// `WindowEvent::Focused(false)` events (especially on Windows WebView2) are ignored.
pub const DRAWER_OPEN_BLUR_GRACE_MS: u64 = 350;

/// Monotonic generation counter preventing stale queued macOS `run_on_main_thread`
/// frame updates from overwriting a newer Ear <-> Drawer transition.
static DRAWER_FRAME_EPOCH: AtomicU64 = AtomicU64::new(0);

/// Epoch timestamp (ms) of the last programmatic drawer open/focus transition.
static LAST_DRAWER_OPEN_MS: AtomicU64 = AtomicU64::new(0);

/// Ref-counted guard indicating an OS-native modal file dialog is currently open
/// (so focus transfer to the native picker does not auto-collapse the drawer).
static NATIVE_DIALOG_OPEN_COUNT: AtomicUsize = AtomicUsize::new(0);

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn next_drawer_frame_epoch() -> u64 {
    DRAWER_FRAME_EPOCH.fetch_add(1, Ordering::SeqCst) + 1
}

/// Marks whether a native OS file dialog is currently active for the drawer window.
pub fn set_native_dialog_open(open: bool) {
    if open {
        NATIVE_DIALOG_OPEN_COUNT.fetch_add(1, Ordering::SeqCst);
    } else {
        let mut cur = NATIVE_DIALOG_OPEN_COUNT.load(Ordering::SeqCst);
        while cur > 0 {
            match NATIVE_DIALOG_OPEN_COUNT.compare_exchange_weak(
                cur,
                cur - 1,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => break,
                Err(actual) => cur = actual,
            }
        }
    }
}

/// Returns `true` when `WindowEvent::Focused(false)` on the drawer should be ignored
/// because a native file dialog is active or the drawer just opened within the
/// Windows/macOS focus-transition grace period.
pub fn should_ignore_drawer_blur() -> bool {
    if NATIVE_DIALOG_OPEN_COUNT.load(Ordering::SeqCst) > 0 {
        return true;
    }
    let opened_at = LAST_DRAWER_OPEN_MS.load(Ordering::Relaxed);
    opened_at > 0 && now_epoch_ms().saturating_sub(opened_at) < DRAWER_OPEN_BLUR_GRACE_MS
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Computes the target logical window bounds for either the collapsed Ear Tab (`28×84`)
/// or the expanded Drawer (`344×min(680, 0.82*workAreaH)`) anchored to the left/right
/// monitor edge using `y_ratio` clamped to `[0.12, 0.88]`.
pub fn compute_drawer_geometry(
    work_x: f64,
    work_y: f64,
    work_w: f64,
    work_h: f64,
    dock_edge: DockEdge,
    y_ratio: f64,
    state: DrawerState,
) -> LogicalRect {
    let clamped_ratio = clamp_ear_tab_y_ratio(y_ratio);
    let safe_w = work_w.max(DRAWER_WIDTH);
    let safe_h = work_h.max(EAR_HEIGHT);

    let (width, height) = match state {
        DrawerState::Ear => (EAR_WIDTH, EAR_HEIGHT),
        DrawerState::Open | DrawerState::Pinned => {
            let max_allowed = (safe_h - EDGE_MARGIN_Y * 2.0).max(EAR_HEIGHT);
            let target_h = (safe_h * DRAWER_HEIGHT_RATIO)
                .clamp(DRAWER_MIN_HEIGHT, DRAWER_MAX_HEIGHT)
                .min(max_allowed);
            (DRAWER_WIDTH.min(safe_w), target_h)
        }
    };

    let x = match dock_edge {
        DockEdge::Left => work_x,
        DockEdge::Right => work_x + safe_w - width,
    };

    let center_y = work_y + safe_h * clamped_ratio;
    let min_y = work_y
        + match state {
            DrawerState::Ear => 0.0,
            DrawerState::Open | DrawerState::Pinned => {
                EDGE_MARGIN_Y.min((safe_h - height).max(0.0) / 2.0)
            }
        };
    let max_y = (work_y + safe_h - height).max(min_y);
    let y = (center_y - height / 2.0).clamp(min_y, max_y);

    LogicalRect {
        x,
        y,
        width,
        height,
    }
}

fn work_area_logical(monitor: &Monitor) -> (f64, f64, f64, f64) {
    let scale = monitor.scale_factor().max(0.5);
    let area = monitor.work_area();
    let w = area.size.width as f64 / scale;
    let h = area.size.height as f64 / scale;
    if w > 0.0 && h > 0.0 {
        return (
            area.position.x as f64 / scale,
            area.position.y as f64 / scale,
            w,
            h,
        );
    }
    let pos = monitor.position();
    let size = monitor.size();
    (
        pos.x as f64 / scale,
        pos.y as f64 / scale,
        size.width as f64 / scale,
        size.height as f64 / scale,
    )
}

/// Atomically resizes, positions, and tunes platform activation style for `"drawer"`
/// without holding any mutex.
pub fn apply_drawer_state(
    app: &AppHandle,
    state: DrawerState,
    dock_edge: DockEdge,
    y_ratio: f64,
    focus: bool,
) -> Result<LogicalRect, String> {
    let window = app
        .get_webview_window(DRAWER_WINDOW_LABEL)
        .ok_or_else(|| "drawer window not found".to_string())?;

    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());

    let (work_x, work_y, work_w, work_h) = monitor
        .as_ref()
        .map(work_area_logical)
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));

    let rect = compute_drawer_geometry(work_x, work_y, work_w, work_h, dock_edge, y_ratio, state);
    let non_activating = state == DrawerState::Ear;

    if !non_activating && focus {
        LAST_DRAWER_OPEN_MS.store(now_epoch_ms(), Ordering::Relaxed);
    }

    let epoch = next_drawer_frame_epoch();
    platform::apply_drawer_frame(
        &window,
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        non_activating,
        focus,
        epoch,
        &DRAWER_FRAME_EPOCH,
    );

    Ok(rect)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ear_tab_anchors_right_and_left_with_clamped_ratio() {
        let right = compute_drawer_geometry(
            0.0,
            24.0,
            1440.0,
            876.0,
            DockEdge::Right,
            0.99,
            DrawerState::Ear,
        );
        assert_eq!(right.width, EAR_WIDTH);
        assert_eq!(right.height, EAR_HEIGHT);
        assert_eq!(right.x, 1440.0 - EAR_WIDTH);
        assert!((right.y + right.height / 2.0 - (24.0 + 876.0 * 0.88)).abs() < 0.01);

        let left = compute_drawer_geometry(
            100.0,
            0.0,
            1920.0,
            1080.0,
            DockEdge::Left,
            0.01,
            DrawerState::Ear,
        );
        assert_eq!(left.x, 100.0);
        assert!((left.y + left.height / 2.0 - (1080.0 * 0.12)).abs() < 0.01);
    }

    #[test]
    fn drawer_height_respects_ratio_cap_and_work_area() {
        let tall = compute_drawer_geometry(
            0.0,
            0.0,
            1920.0,
            1080.0,
            DockEdge::Right,
            0.5,
            DrawerState::Open,
        );
        assert_eq!(tall.width, DRAWER_WIDTH);
        assert_eq!(tall.height, DRAWER_MAX_HEIGHT);
        assert_eq!(tall.x, 1920.0 - DRAWER_WIDTH);

        let compact = compute_drawer_geometry(
            0.0,
            0.0,
            1280.0,
            720.0,
            DockEdge::Left,
            0.5,
            DrawerState::Pinned,
        );
        assert_eq!(compact.width, DRAWER_WIDTH);
        assert!((compact.height - 720.0 * DRAWER_HEIGHT_RATIO).abs() < 0.01);
        assert_eq!(compact.x, 0.0);

        let tiny = compute_drawer_geometry(
            0.0,
            0.0,
            800.0,
            360.0,
            DockEdge::Right,
            0.5,
            DrawerState::Open,
        );
        assert!(tiny.height <= 360.0 - EDGE_MARGIN_Y * 2.0);
    }

    #[test]
    fn native_dialog_guard_blocks_blur_collapse_and_balances_count() {
        NATIVE_DIALOG_OPEN_COUNT.store(0, Ordering::SeqCst);
        LAST_DRAWER_OPEN_MS.store(0, Ordering::Relaxed);
        assert!(!should_ignore_drawer_blur());

        set_native_dialog_open(true);
        assert!(should_ignore_drawer_blur());

        set_native_dialog_open(false);
        assert!(!should_ignore_drawer_blur());

        // Extra close call saturates cleanly at 0 without underflow.
        set_native_dialog_open(false);
        assert!(!should_ignore_drawer_blur());
    }
}
