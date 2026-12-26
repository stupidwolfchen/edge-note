use edgenote_core::{clamp_ear_tab_y_ratio, DockEdge, DrawerState};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Monitor};

pub const DRAWER_WINDOW_LABEL: &str = "drawer";

pub const EAR_WIDTH: f64 = 28.0;
pub const EAR_HEIGHT: f64 = 84.0;
pub const DRAWER_WIDTH: f64 = 344.0;
pub const DRAWER_MAX_HEIGHT: f64 = 680.0;
pub const DRAWER_MIN_HEIGHT: f64 = 420.0;
pub const DRAWER_HEIGHT_RATIO: f64 = 0.82;
pub const EDGE_MARGIN_Y: f64 = 12.0;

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
    let min_y = work_y + match state {
        DrawerState::Ear => 0.0,
        DrawerState::Open | DrawerState::Pinned => EDGE_MARGIN_Y.min((safe_h - height).max(0.0) / 2.0),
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
    (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    )
}

/// Atomically resizes and positions the `"drawer"` window without holding any mutex.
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

    let _ = window.set_size(LogicalSize::new(rect.width, rect.height));
    let _ = window.set_position(LogicalPosition::new(rect.x, rect.y));
    let _ = window.show();
    if focus && state != DrawerState::Ear {
        let _ = window.set_focus();
    }

    Ok(rect)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ear_tab_anchors_right_and_left_with_clamped_ratio() {
        let right = compute_drawer_geometry(0.0, 24.0, 1440.0, 876.0, DockEdge::Right, 0.99, DrawerState::Ear);
        assert_eq!(right.width, EAR_WIDTH);
        assert_eq!(right.height, EAR_HEIGHT);
        assert_eq!(right.x, 1440.0 - EAR_WIDTH);
        assert!((right.y + right.height / 2.0 - (24.0 + 876.0 * 0.88)).abs() < 0.01);

        let left = compute_drawer_geometry(100.0, 0.0, 1920.0, 1080.0, DockEdge::Left, 0.01, DrawerState::Ear);
        assert_eq!(left.x, 100.0);
        assert!((left.y + left.height / 2.0 - (1080.0 * 0.12)).abs() < 0.01);
    }

    #[test]
    fn drawer_height_respects_ratio_cap_and_work_area() {
        let tall = compute_drawer_geometry(0.0, 0.0, 1920.0, 1080.0, DockEdge::Right, 0.5, DrawerState::Open);
        assert_eq!(tall.width, DRAWER_WIDTH);
        assert_eq!(tall.height, DRAWER_MAX_HEIGHT);
        assert_eq!(tall.x, 1920.0 - DRAWER_WIDTH);

        let compact = compute_drawer_geometry(0.0, 0.0, 1280.0, 720.0, DockEdge::Left, 0.5, DrawerState::Pinned);
        assert_eq!(compact.width, DRAWER_WIDTH);
        assert!((compact.height - 720.0 * DRAWER_HEIGHT_RATIO).abs() < 0.01);
        assert_eq!(compact.x, 0.0);

        let tiny = compute_drawer_geometry(0.0, 0.0, 800.0, 360.0, DockEdge::Right, 0.5, DrawerState::Open);
        assert!(tiny.height <= 360.0 - EDGE_MARGIN_Y * 2.0);
    }
}
