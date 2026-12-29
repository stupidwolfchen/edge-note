use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use edgenote_core::{
    start_folder_watcher, DrawerState, EdgeNoteEngine, FolderWatcher, LocalDeviceState, StickyKind,
    SyncBackend, WindowBounds, DEFAULT_GLOBAL_SHORTCUT, DEFAULT_WATCH_DEBOUNCE_MS,
};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

mod commands;
mod platform;
mod window_drawer;
mod window_sticky;

const EVENT_DRAWER_FOCUS_CAPTURE: &str = "drawer-focus-capture";
const EVENT_WORKSPACE_UPDATED: &str = "workspace-updated";

/// Monotonic debounce counter for sticky window drag persistence so dragging a sticky
/// does not hammer disk I/O 60-120 times/sec (preventing Windows sharing violations).
static STICKY_MOVE_DEBOUNCE_EPOCH: AtomicU64 = AtomicU64::new(0);
const STICKY_MOVE_DEBOUNCE_MS: u64 = 220;

pub struct AppState {
    pub engine: Mutex<EdgeNoteEngine>,
    pub drawer_state: Mutex<DrawerState>,
    pub watcher: Mutex<Option<FolderWatcher>>,
    pub sticky_labels: Mutex<HashMap<String, String>>,
    /// Session-scoped WebDAV password held strictly in memory (never persisted to JSON).
    pub webdav_password: Mutex<Option<String>>,
    pub sync_in_progress: AtomicBool,
}

fn toggle_drawer_from_host(app: &AppHandle, focus_capture: bool) {
    let state = app.state::<AppState>();
    let next_state = {
        let Ok(mut current) = state.drawer_state.lock() else {
            return;
        };
        let next = match *current {
            DrawerState::Ear => DrawerState::Open,
            DrawerState::Open | DrawerState::Pinned => DrawerState::Ear,
        };
        *current = next;
        next
    };
    let (dock_edge, y_ratio) = {
        let Ok(engine) = state.engine.lock() else {
            return;
        };
        let dev = engine.device_state();
        (dev.dock_edge, dev.ear_tab_y_ratio)
    };

    let focus = next_state != DrawerState::Ear;
    let _ = window_drawer::apply_drawer_state(app, next_state, dock_edge, y_ratio, focus);
    if focus_capture && next_state != DrawerState::Ear {
        let _ = app.emit(EVENT_DRAWER_FOCUS_CAPTURE, serde_json::json!({}));
    }
    let _ = app.emit(
        EVENT_WORKSPACE_UPDATED,
        serde_json::json!({ "reason": "drawer_toggle" }),
    );
}

pub fn register_global_shortcut(app: &AppHandle, shortcut_str: &str) {
    let target = if shortcut_str.trim().is_empty() {
        DEFAULT_GLOBAL_SHORTCUT
    } else {
        shortcut_str.trim()
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let app_handle = app.clone();
    if let Err(err) = gs.on_shortcut(target, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            toggle_drawer_from_host(&app_handle, true);
        }
    }) {
        eprintln!("EdgeNote global shortcut '{target}' registration skipped: {err}");
    }
}

pub fn restart_folder_watcher(
    app: &AppHandle,
    state: &AppState,
    device_state: &LocalDeviceState,
    sync_root: &Path,
) {
    if let Ok(mut slot) = state.watcher.lock() {
        *slot = None;
        if device_state.sync_backend == SyncBackend::Folder {
            let app_cb = app.clone();
            match start_folder_watcher(
                sync_root.to_path_buf(),
                device_state.device_id.clone(),
                Duration::from_millis(DEFAULT_WATCH_DEBOUNCE_MS),
                move |_paths, _absorbed| {
                    let st = app_cb.state::<AppState>();
                    if let Ok(mut engine) = st.engine.lock() {
                        let _ = engine.absorb_conflicts_and_reload();
                    }
                    let _ = app_cb.emit(
                        EVENT_WORKSPACE_UPDATED,
                        serde_json::json!({ "reason": "folder_sync" }),
                    );
                },
            ) {
                Ok(watcher) => {
                    *slot = Some(watcher);
                }
                Err(err) => {
                    eprintln!("EdgeNote folder watcher failed to start: {err}");
                }
            }
        }
    }
}

fn setup_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_item = MenuItem::with_id(app, "toggle_drawer", "展开/收起抽屉", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle_item, &quit_item])?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;
    let builder = TrayIconBuilder::with_id("edgenote-tray")
        .icon(icon)
        .tooltip("EdgeNote")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle_drawer" => toggle_drawer_from_host(app, false),
            "quit" => app.exit(0),
            _ => {}
        });

    #[cfg(target_os = "macos")]
    let builder = builder.show_menu_on_left_click(true);

    #[cfg(not(target_os = "macos"))]
    let builder = builder
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_drawer_from_host(tray.app_handle(), false);
            }
        });

    let _tray = builder.build(app)?;
    Ok(())
}

fn persist_sticky_bounds(app: &AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let Some(entity_id) = state
        .sticky_labels
        .lock()
        .ok()
        .and_then(|map| map.get(label).cloned())
    else {
        return;
    };
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return;
    };
    let bounds = WindowBounds {
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        w: size.width as f64 / scale,
        h: size.height as f64 / scale,
    };
    if let Ok(mut engine) = state.engine.lock() {
        let mut map = engine.device_state().sticky_window_bounds.clone();
        map.insert(entity_id, bounds);
        let _ = engine.update_local_device_state(edgenote_core::UpdateLocalDeviceStatePatch {
            sticky_window_bounds: Some(map),
            ..Default::default()
        });
    };
}

fn schedule_persist_sticky_bounds(app: &AppHandle, label: &str) {
    let epoch = STICKY_MOVE_DEBOUNCE_EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
    let app_handle = app.clone();
    let label_owned = label.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(STICKY_MOVE_DEBOUNCE_MS));
        if STICKY_MOVE_DEBOUNCE_EPOCH.load(Ordering::SeqCst) != epoch {
            return;
        }
        persist_sticky_bounds(&app_handle, &label_owned);
    });
}

fn restore_pinned_stickies_async(app: AppHandle) {
    let to_restore = {
        let state = app.state::<AppState>();
        let Ok(engine) = state.engine.lock() else {
            return;
        };
        let snap = engine.get_workspace_snapshot(None);
        let dock_edge = snap.device_state.dock_edge;
        let bounds_map = snap.device_state.sticky_window_bounds;
        let mut items: Vec<(StickyKind, String, Option<WindowBounds>)> = Vec::new();
        for task in snap.today_tasks.into_iter().chain(snap.inbox_tasks) {
            if task.pinned_sticky {
                let b = bounds_map.get(&task.id).cloned();
                items.push((StickyKind::Task, task.id, b));
            }
        }
        for note in snap.notes {
            if note.pinned_sticky {
                let b = bounds_map.get(&note.id).cloned();
                items.push((StickyKind::Note, note.id, b));
            }
        }
        (items, dock_edge)
    };

    let (items, dock_edge) = to_restore;
    if items.is_empty() {
        return;
    }

    tauri::async_runtime::spawn(async move {
        for (idx, (kind, id, bounds)) in items.into_iter().take(3).enumerate() {
            {
                let state = app.state::<AppState>();
                if let Ok(mut map) = state.sticky_labels.lock() {
                    map.insert(window_sticky::sticky_window_label(&id), id.clone());
                };
            }
            let _ = window_sticky::sync_sticky_window(
                app.clone(),
                kind,
                id,
                true,
                bounds,
                dock_edge,
                idx,
            )
            .await;
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    platform::init_platform_env();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let app_data_dir = app.path().app_data_dir()?;
            let default_sync_root = app_data_dir.join("workspace");
            let engine = EdgeNoteEngine::open(&default_sync_root, &app_data_dir)
                .map_err(|e| format!("failed to initialize EdgeNoteEngine: {e}"))?;

            let device_state = engine.device_state().clone();
            let sync_root = engine.sync_root().to_path_buf();
            let initial_drawer_state = if !device_state.onboarding_done {
                DrawerState::Open
            } else {
                DrawerState::Ear
            };

            app.manage(AppState {
                engine: Mutex::new(engine),
                drawer_state: Mutex::new(initial_drawer_state),
                watcher: Mutex::new(None),
                sticky_labels: Mutex::new(HashMap::new()),
                webdav_password: Mutex::new(None),
                sync_in_progress: AtomicBool::new(false),
            });

            if let Some(drawer_win) = app.get_webview_window(window_drawer::DRAWER_WINDOW_LABEL) {
                platform::configure_drawer_window(
                    &drawer_win,
                    initial_drawer_state == DrawerState::Ear,
                );
            }
            let _ = window_drawer::apply_drawer_state(
                app.handle(),
                initial_drawer_state,
                device_state.dock_edge,
                device_state.ear_tab_y_ratio,
                initial_drawer_state != DrawerState::Ear,
            );

            let state = app.state::<AppState>();
            restart_folder_watcher(app.handle(), &state, &device_state, &sync_root);
            register_global_shortcut(app.handle(), &device_state.global_shortcut);

            if let Err(err) = setup_tray(app.handle()) {
                eprintln!("EdgeNote tray initialization skipped: {err}");
            }

            restore_pinned_stickies_async(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            match event {
                WindowEvent::Focused(false) if label == window_drawer::DRAWER_WINDOW_LABEL => {
                    if window_drawer::should_ignore_drawer_blur() {
                        return;
                    }
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    let should_collapse = {
                        let Ok(mut current) = state.drawer_state.lock() else {
                            return;
                        };
                        if *current == DrawerState::Open {
                            *current = DrawerState::Ear;
                            true
                        } else {
                            false
                        }
                    };
                    if should_collapse {
                        let (dock_edge, y_ratio) = state
                            .engine
                            .lock()
                            .map(|e| (e.device_state().dock_edge, e.device_state().ear_tab_y_ratio))
                            .unwrap_or((
                                edgenote_core::DockEdge::Right,
                                edgenote_core::DEFAULT_EAR_TAB_Y_RATIO,
                            ));
                        let _ = window_drawer::apply_drawer_state(
                            app,
                            DrawerState::Ear,
                            dock_edge,
                            y_ratio,
                            false,
                        );
                        let _ = app.emit(
                            EVENT_WORKSPACE_UPDATED,
                            serde_json::json!({ "reason": "auto_collapse" }),
                        );
                    }
                }
                WindowEvent::Moved(_) if label.starts_with("sticky-") => {
                    schedule_persist_sticky_bounds(window.app_handle(), label);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_workspace_snapshot,
            commands::search_workspace,
            commands::get_calendar_month,
            commands::create_task,
            commands::update_task,
            commands::toggle_task_done,
            commands::triage_task,
            commands::reorder_tasks,
            commands::delete_task,
            commands::upsert_note,
            commands::delete_note,
            commands::paste_note_image,
            commands::convert_note_line_to_task,
            commands::set_drawer_state,
            commands::update_ear_position,
            commands::toggle_tear_off_sticky,
            commands::generate_report,
            commands::configure_sync,
            commands::trigger_sync_now,
            commands::export_full_archive,
            commands::import_full_archive,
            commands::update_preferences,
            commands::update_local_device_state,
            commands::set_native_dialog_open,
            commands::is_foreground_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EdgeNote");
}
