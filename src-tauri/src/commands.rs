use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::Ordering;

use chrono::{Duration, Local, Utc};
use edgenote_core::{
    atomic_write_json, clamp_ear_tab_y_ratio, logical_today, parse_ymd, CreateTaskInput,
    DockEdge, DrawerState, EdgeNoteError, LocalDeviceState, ReportFormat, StickyKind, StickyNote,
    SubtaskDraft, SyncBackend, SyncConfigInput, SyncState, SyncStatus, SyncedPreferences, Task,
    TaskBucket, TaskPriority, TaskStatus, TriageAction, UpdateLocalDeviceStatePatch,
    UpdatePreferencesPatch, UpdateTaskPatch, UpsertNoteInput, WebDavClient, WebDavConfig,
    WorkspaceSnapshot,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;

use crate::{platform, window_drawer, window_sticky, AppState};

const EVENT_WORKSPACE_UPDATED: &str = "workspace-updated";
const EVENT_SYNC_STATUS_CHANGED: &str = "sync-status-changed";
const WEBDAV_ETAGS_FILENAME: &str = "webdav_etags.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultDto {
    pub tasks: Vec<Task>,
    pub notes: Vec<StickyNote>,
    pub total_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDaySummaryDto {
    pub date: String,
    pub todo_count: usize,
    pub done_count: usize,
    pub dropped_count: usize,
    pub high_priority_count: usize,
    pub tasks: Vec<Task>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarMonthViewDto {
    pub year: i32,
    pub month: u32,
    pub days: BTreeMap<String, CalendarDaySummaryDto>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskInputDto {
    pub title: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub bucket: Option<TaskBucket>,
    #[serde(default)]
    pub scheduled_date: Option<String>,
    #[serde(default)]
    pub due_time: Option<String>,
    #[serde(default)]
    pub priority: Option<TaskPriority>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub recurrence: Option<edgenote_core::RecurrenceRule>,
    #[serde(default)]
    pub subtasks: Option<Vec<SubtaskDraft>>,
    #[serde(default)]
    pub pinned_sticky: Option<bool>,
    #[serde(default)]
    pub source_note_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTaskDoneResultDto {
    pub task: Task,
    pub next_occurrence: Option<Task>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasteNoteImageResultDto {
    pub note_id: String,
    pub filename: String,
    pub markdown_ref: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTearOffResultDto {
    pub kind: StickyKind,
    pub id: String,
    pub pinned_sticky: bool,
    pub active_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_reached: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigInputDto {
    pub sync_backend: SyncBackend,
    #[serde(default)]
    pub sync_folder_path: Option<String>,
    #[serde(default)]
    pub webdav_url: Option<String>,
    #[serde(default)]
    pub webdav_username: Option<String>,
    #[serde(default)]
    pub webdav_password: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReportDto {
    pub status: SyncStatus,
    pub uploaded_count: usize,
    pub downloaded_count: usize,
    pub merged_count: usize,
    pub conflicts_absorbed: usize,
    pub errors: Vec<String>,
}

fn emit_workspace_updated(app: &AppHandle, reason: &str, id: Option<&str>) {
    let payload = match id {
        Some(entity_id) => serde_json::json!({ "reason": reason, "id": entity_id }),
        None => serde_json::json!({ "reason": reason }),
    };
    let _ = app.emit(EVENT_WORKSPACE_UPDATED, payload);
}

fn emit_sync_status(app: &AppHandle, status: &SyncStatus) {
    let _ = app.emit(EVENT_SYNC_STATUS_CHANGED, status);
}

fn lock_err(msg: &str) -> String {
    format!("internal state lock error: {msg}")
}

fn next_day_ymd(today: &str) -> String {
    parse_ymd(today)
        .map(|date| (date + Duration::days(1)).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|_| {
            (Local::now().date_naive() + Duration::days(1))
                .format("%Y-%m-%d")
                .to_string()
        })
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn val(b: u8) -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(format!("invalid base64 byte: {}", b as char)),
        }
    }

    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if !cleaned.len().is_multiple_of(4) {
        return Err("invalid base64 length".to_string());
    }

    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.chunks(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

fn decode_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let (_, rest) = data_url
        .split_once(";base64,")
        .ok_or_else(|| "unsupported data URL format (expected base64 payload)".to_string())?;
    decode_base64(rest)
}

fn read_asset_as_data_url(asset_path: &Path, filename: &str) -> Option<String> {
    let bytes = fs::read(asset_path).ok()?;
    let lower = filename.to_ascii_lowercase();
    let mime = if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else {
        "image/png"
    };
    Some(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

fn load_etag_cache(app_data_dir: &Path) -> BTreeMap<String, String> {
    let path = app_data_dir.join(WEBDAV_ETAGS_FILENAME);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<BTreeMap<String, String>>(&s).ok())
        .unwrap_or_default()
}

fn sync_sticky_registry(state: &AppState, id: &str, open: bool) {
    let label = window_sticky::sticky_window_label(id);
    if let Ok(mut map) = state.sticky_labels.lock() {
        if open {
            map.insert(label, id.to_string());
        } else {
            map.remove(&label);
        }
    }
}

fn map_report_dto(
    status: SyncStatus,
    uploaded_count: usize,
    downloaded_count: usize,
    merged_count: usize,
    conflicts_absorbed: usize,
    errors: Vec<String>,
) -> SyncReportDto {
    SyncReportDto {
        status,
        uploaded_count,
        downloaded_count,
        merged_count,
        conflicts_absorbed,
        errors,
    }
}

// ---------------------------------------------------------------------------
// 1. Query commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_workspace_snapshot(
    state: State<'_, AppState>,
    logical_today: Option<String>,
) -> Result<WorkspaceSnapshot, String> {
    let engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
    Ok(engine.get_workspace_snapshot(logical_today.as_deref()))
}

#[tauri::command]
pub fn search_workspace(
    state: State<'_, AppState>,
    query: String,
    tag: Option<String>,
    include_archive: Option<bool>,
) -> Result<SearchResultDto, String> {
    let engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
    let res = engine.search_workspace(&query, tag.as_deref(), include_archive.unwrap_or(false));
    let total_count = res.tasks.len() + res.notes.len();
    Ok(SearchResultDto {
        tasks: res.tasks,
        notes: res.notes,
        total_count,
    })
}

#[tauri::command]
pub fn get_calendar_month(
    state: State<'_, AppState>,
    year: i32,
    month: u32,
) -> Result<CalendarMonthViewDto, String> {
    let engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
    let view = engine.get_calendar_month(year, month);
    let days = view
        .days
        .into_iter()
        .map(|(date, day)| {
            let high_priority_count = day
                .tasks
                .iter()
                .filter(|t| t.priority == TaskPriority::High && t.status == TaskStatus::Todo)
                .count();
            (
                date,
                CalendarDaySummaryDto {
                    date: day.date,
                    todo_count: day.todo_count,
                    done_count: day.done_count,
                    dropped_count: day.dropped_count,
                    high_priority_count,
                    tasks: day.tasks,
                },
            )
        })
        .collect();
    Ok(CalendarMonthViewDto {
        year: view.year,
        month: view.month,
        days,
    })
}

// ---------------------------------------------------------------------------
// 2. Task commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn create_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTaskInputDto,
) -> Result<Task, String> {
    let want_pin = input.pinned_sticky.unwrap_or(false);
    let core_input = CreateTaskInput {
        title: input.title,
        notes: input.notes,
        bucket: input.bucket,
        scheduled_date: input.scheduled_date,
        due_time: input.due_time,
        priority: input.priority,
        tags: input.tags,
        recurrence: input.recurrence,
        subtasks: input.subtasks,
        source_note_id: input.source_note_id,
    };

    let (task, pin_ctx) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let mut task = engine.create_task(core_input).map_err(|e| e.to_string())?;
        let ctx = if want_pin {
            match engine.toggle_sticky_state(StickyKind::Task, &task.id) {
                Ok(res) if res.pinned_sticky => {
                    task.pinned_sticky = true;
                    let bounds = engine
                        .device_state()
                        .sticky_window_bounds
                        .get(&task.id)
                        .cloned();
                    let dock = engine.device_state().dock_edge;
                    Some((bounds, dock, res.active_pinned_count.saturating_sub(1)))
                }
                _ => None,
            }
        } else {
            None
        };
        (task, ctx)
    };

    if let Some((bounds, dock, idx)) = pin_ctx {
        sync_sticky_registry(&state, &task.id, true);
        let _ = window_sticky::sync_sticky_window(
            app.clone(),
            StickyKind::Task,
            task.id.clone(),
            true,
            bounds,
            dock,
            idx,
        )
        .await;
    }

    emit_workspace_updated(&app, "create_task", Some(&task.id));
    Ok(task)
}

#[tauri::command]
pub async fn update_task(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: UpdateTaskPatch,
) -> Result<Task, String> {
    let (task, sticky_action) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let prev_pinned = engine.get_task(&patch.id).map(|t| t.pinned_sticky);
        let task = engine.update_task(patch).map_err(|e| e.to_string())?;
        let action = match (prev_pinned, task.pinned_sticky) {
            (Some(true), false) => Some((false, None, engine.device_state().dock_edge, 0)),
            (Some(false), true) => {
                let bounds = engine
                    .device_state()
                    .sticky_window_bounds
                    .get(&task.id)
                    .cloned();
                let dock = engine.device_state().dock_edge;
                let idx = engine.pinned_sticky_count().saturating_sub(1);
                Some((true, bounds, dock, idx))
            }
            _ => None,
        };
        (task, action)
    };

    if let Some((open, bounds, dock, idx)) = sticky_action {
        sync_sticky_registry(&state, &task.id, open);
        let _ = window_sticky::sync_sticky_window(
            app.clone(),
            StickyKind::Task,
            task.id.clone(),
            open,
            bounds,
            dock,
            idx,
        )
        .await;
    }

    emit_workspace_updated(&app, "update_task", Some(&task.id));
    Ok(task)
}

#[tauri::command]
pub async fn toggle_task_done(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    logical_today: Option<String>,
) -> Result<ToggleTaskDoneResultDto, String> {
    let res = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine
            .toggle_task_done(&id, logical_today.as_deref())
            .map_err(|e| e.to_string())?
    };

    if res.should_close_sticky {
        sync_sticky_registry(&state, &id, false);
        window_sticky::close_sticky_window(app.clone(), id.clone()).await;
    }

    emit_workspace_updated(&app, "toggle_task_done", Some(&id));
    Ok(ToggleTaskDoneResultDto {
        task: res.task,
        next_occurrence: res.spawned_next,
    })
}

#[tauri::command]
pub async fn triage_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    action: TriageAction,
    target_date: Option<String>,
) -> Result<Task, String> {
    let task = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let today = logical_today(engine.preferences().rollover_hour);
        let resolved_target = if action == TriageAction::Reschedule && target_date.is_none() {
            Some(next_day_ymd(&today))
        } else {
            target_date
        };
        engine
            .triage_task(&id, action, resolved_target.as_deref(), Some(&today))
            .map_err(|e| e.to_string())?
    };

    if action == TriageAction::Drop {
        sync_sticky_registry(&state, &id, false);
        window_sticky::close_sticky_window(app.clone(), id.clone()).await;
    }

    emit_workspace_updated(&app, "triage_task", Some(&id));
    Ok(task)
}

#[tauri::command]
pub fn reorder_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
    bucket: TaskBucket,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine
            .reorder_tasks(bucket, &ordered_ids)
            .map_err(|e| e.to_string())?;
    }
    emit_workspace_updated(&app, "reorder_tasks", None);
    Ok(())
}

#[tauri::command]
pub async fn delete_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine.delete_task(&id).map_err(|e| e.to_string())?;
    }
    sync_sticky_registry(&state, &id, false);
    window_sticky::close_sticky_window(app.clone(), id.clone()).await;
    emit_workspace_updated(&app, "delete_task", Some(&id));
    Ok(())
}

// ---------------------------------------------------------------------------
// 3. Note & asset commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn upsert_note(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpsertNoteInput,
) -> Result<StickyNote, String> {
    let (note, sticky_action) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let prev_pinned = input
            .id
            .as_deref()
            .and_then(|nid| engine.get_note(nid))
            .map(|n| n.pinned_sticky)
            .unwrap_or(false);
        let note = engine.upsert_note(input).map_err(|e| e.to_string())?;
        let action = if prev_pinned != note.pinned_sticky {
            let bounds = engine
                .device_state()
                .sticky_window_bounds
                .get(&note.id)
                .cloned();
            let dock = engine.device_state().dock_edge;
            let idx = engine.pinned_sticky_count().saturating_sub(1);
            Some((note.pinned_sticky, bounds, dock, idx))
        } else {
            None
        };
        (note, action)
    };

    if let Some((open, bounds, dock, idx)) = sticky_action {
        sync_sticky_registry(&state, &note.id, open);
        let _ = window_sticky::sync_sticky_window(
            app.clone(),
            StickyKind::Note,
            note.id.clone(),
            open,
            bounds,
            dock,
            idx,
        )
        .await;
    }

    emit_workspace_updated(&app, "upsert_note", Some(&note.id));
    Ok(note)
}

#[tauri::command]
pub async fn delete_note(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine.delete_note(&id).map_err(|e| e.to_string())?;
    }
    sync_sticky_registry(&state, &id, false);
    window_sticky::close_sticky_window(app.clone(), id.clone()).await;
    emit_workspace_updated(&app, "delete_note", Some(&id));
    Ok(())
}

enum PastedImagePayload {
    Encoded(Vec<u8>),
    Rgba {
        width: u32,
        height: u32,
        bytes: Vec<u8>,
    },
}

#[tauri::command]
pub async fn paste_note_image(
    app: AppHandle,
    state: State<'_, AppState>,
    note_id: String,
    data_url: Option<String>,
) -> Result<PasteNoteImageResultDto, String> {
    // Offload OS clipboard access (arboard) and base64 decoding off the main/UI thread
    // before acquiring any state Mutex (prevents macOS/Windows clipboard deadlocks).
    let payload = tauri::async_runtime::spawn_blocking(move || -> Result<PastedImagePayload, String> {
        if let Some(url) = data_url.filter(|u| !u.trim().is_empty()) {
            return decode_data_url(&url).map(PastedImagePayload::Encoded);
        }
        let mut clipboard = arboard::Clipboard::new()
            .map_err(|e| format!("无法访问系统剪贴板: {e}"))?;
        let img = clipboard
            .get_image()
            .map_err(|_| "剪贴板中未检测到图片".to_string())?;
        let width = u32::try_from(img.width)
            .map_err(|_| "剪贴板图片宽度超出范围".to_string())?;
        let height = u32::try_from(img.height)
            .map_err(|_| "剪贴板图片高度超出范围".to_string())?;
        Ok(PastedImagePayload::Rgba {
            width,
            height,
            bytes: img.bytes.into_owned(),
        })
    })
    .await
    .map_err(|e| format!("clipboard task join error: {e}"))??;

    let (saved, asset_path) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let saved = match payload {
            PastedImagePayload::Encoded(bytes) => engine
                .save_note_image_bytes(&note_id, &bytes)
                .map_err(|e| e.to_string())?,
            PastedImagePayload::Rgba {
                width,
                height,
                bytes,
            } => engine
                .save_note_rgba_bytes(&note_id, width, height, &bytes)
                .map_err(|e| e.to_string())?,
        };
        if let Some(note) = engine.get_note(&note_id).cloned() {
            if !note.body.contains(&saved.markdown_ref) {
                let next_body = if note.body.trim().is_empty() {
                    saved.markdown_ref.clone()
                } else {
                    format!("{}\n{}", note.body, saved.markdown_ref)
                };
                let _ = engine.upsert_note(UpsertNoteInput {
                    id: Some(note_id.clone()),
                    body: Some(next_body),
                    ..Default::default()
                });
            }
        }
        let asset_path = engine.sync_root().join(&saved.relative_path);
        (saved, asset_path)
    };

    let filename_for_read = saved.filename.clone();
    let preview_data_url = tauri::async_runtime::spawn_blocking(move || {
        read_asset_as_data_url(&asset_path, &filename_for_read)
    })
    .await
    .ok()
    .flatten();

    emit_workspace_updated(&app, "paste_note_image", Some(&note_id));
    Ok(PasteNoteImageResultDto {
        note_id,
        filename: saved.filename,
        markdown_ref: saved.markdown_ref,
        data_url: preview_data_url,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn convert_note_line_to_task(
    app: AppHandle,
    state: State<'_, AppState>,
    note_id: String,
    line_text: String,
    target_bucket: TaskBucket,
    scheduled_date: Option<String>,
    due_time: Option<String>,
    priority: Option<TaskPriority>,
    tags: Option<Vec<String>>,
) -> Result<Task, String> {
    let task = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let converted = engine
            .convert_note_line_to_task(&note_id, &line_text, target_bucket, scheduled_date.as_deref())
            .map_err(|e| e.to_string())?;
        let mut task = converted.task;

        if due_time.is_some() || priority.is_some() || tags.is_some() {
            let patch = UpdateTaskPatch {
                id: task.id.clone(),
                due_time: due_time.map(Some),
                priority,
                tags,
                ..Default::default()
            };
            task = engine.update_task(patch).map_err(|e| e.to_string())?;
        }
        task
    };

    emit_workspace_updated(&app, "convert_note_line_to_task", Some(&task.id));
    Ok(task)
}

// ---------------------------------------------------------------------------
// 4. Window & sticky commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn set_drawer_state(
    app: AppHandle,
    app_state: State<'_, AppState>,
    state: DrawerState,
) -> Result<(), String> {
    {
        let mut current = app_state
            .drawer_state
            .lock()
            .map_err(|e| lock_err(&e.to_string()))?;
        *current = state;
    }
    let (dock_edge, y_ratio) = {
        let engine = app_state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let dev = engine.device_state();
        (dev.dock_edge, dev.ear_tab_y_ratio)
    };

    let focus = state != DrawerState::Ear;
    window_drawer::apply_drawer_state(&app, state, dock_edge, y_ratio, focus)?;
    emit_workspace_updated(&app, "set_drawer_state", None);
    Ok(())
}

#[tauri::command]
pub fn update_ear_position(
    app: AppHandle,
    state: State<'_, AppState>,
    dock_edge: DockEdge,
    y_ratio: f64,
) -> Result<(), String> {
    let clamped = clamp_ear_tab_y_ratio(y_ratio);
    {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine
            .update_ear_position(dock_edge, clamped)
            .map_err(|e| e.to_string())?;
    }
    let current_state = *state
        .drawer_state
        .lock()
        .map_err(|e| lock_err(&e.to_string()))?;

    let _ = window_drawer::apply_drawer_state(&app, current_state, dock_edge, clamped, false);
    emit_workspace_updated(&app, "update_ear_position", None);
    Ok(())
}

#[tauri::command]
pub async fn toggle_tear_off_sticky(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: StickyKind,
    id: String,
) -> Result<ToggleTearOffResultDto, String> {
    let outcome = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        match engine.toggle_sticky_state(kind, &id) {
            Ok(res) => {
                let bounds = engine.device_state().sticky_window_bounds.get(&id).cloned();
                let dock_edge = engine.device_state().dock_edge;
                Ok((res, bounds, dock_edge))
            }
            Err(EdgeNoteError::StickyCapReached(max)) => {
                let active_count = engine.pinned_sticky_count();
                Err(ToggleTearOffResultDto {
                    kind,
                    id: id.clone(),
                    pinned_sticky: false,
                    active_count,
                    limit_reached: Some(true),
                    message: Some(format!("桌面贴纸最多同时钉住 {max} 张，先收回一张吧")),
                })
            }
            Err(e) => return Err(e.to_string()),
        }
    };

    let (res, bounds, dock_edge) = match outcome {
        Ok(ok) => ok,
        Err(cap_dto) => return Ok(cap_dto),
    };

    // Mutex is completely dropped before creating/closing WebView windows.
    sync_sticky_registry(&state, &id, res.pinned_sticky);
    let cascade_index = res.active_pinned_count.saturating_sub(1);
    window_sticky::sync_sticky_window(
        app.clone(),
        kind,
        id.clone(),
        res.pinned_sticky,
        bounds,
        dock_edge,
        cascade_index,
    )
    .await?;

    emit_workspace_updated(&app, "toggle_tear_off_sticky", Some(&id));
    Ok(ToggleTearOffResultDto {
        kind: res.kind,
        id: res.id,
        pinned_sticky: res.pinned_sticky,
        active_count: res.active_pinned_count,
        limit_reached: None,
        message: None,
    })
}

// ---------------------------------------------------------------------------
// 5. Report, sync, backup & preferences commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn generate_report(
    state: State<'_, AppState>,
    start_date: String,
    end_date: String,
    format: ReportFormat,
) -> Result<String, String> {
    let engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
    engine
        .generate_report(&start_date, &end_date, format)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn configure_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    config: SyncConfigInputDto,
) -> Result<SyncReportDto, String> {
    if let Some(ref pw) = config.webdav_password {
        if !pw.is_empty() {
            let mut slot = state
                .webdav_password
                .lock()
                .map_err(|e| lock_err(&e.to_string()))?;
            *slot = Some(pw.clone());
        }
    }

    let normalized_folder = config
        .sync_folder_path
        .map(|raw| platform::simplify_path(Path::new(&raw)).to_string_lossy().into_owned());

    let core_cfg = SyncConfigInput {
        backend: config.sync_backend,
        folder_path: normalized_folder,
        webdav_url: config.webdav_url,
        webdav_username: config.webdav_username,
        webdav_password: config.webdav_password,
    };

    let (device_state, sync_root) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let dev = engine.configure_sync(core_cfg).map_err(|e| e.to_string())?;
        let root = engine.sync_root().to_path_buf();
        (dev, root)
    };

    crate::restart_folder_watcher(&app, &state, &device_state, &sync_root);

    let finished_at = edgenote_core::now_utc_iso();
    let msg = match device_state.sync_backend {
        SyncBackend::LocalOnly => "仅本机存储",
        SyncBackend::Folder => "本地目录同步已启用",
        SyncBackend::Webdav => "WebDAV 同步已配置（凭据仅驻留内存会话）",
    };
    let status = SyncStatus {
        state: SyncState::Idle,
        last_synced_at: Some(finished_at),
        message: Some(msg.to_string()),
    };
    if let Ok(mut engine) = state.engine.lock() {
        engine.set_sync_status(status.clone());
    }

    emit_sync_status(&app, &status);
    emit_workspace_updated(&app, "configure_sync", None);
    Ok(map_report_dto(status, 0, 0, 0, 0, Vec::new()))
}

#[tauri::command]
pub async fn trigger_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncReportDto, String> {
    if state.sync_in_progress.swap(true, Ordering::AcqRel) {
        return Err("同步正在进行中，请稍候".to_string());
    }

    struct ResetGuard<'a>(&'a AppState);
    impl Drop for ResetGuard<'_> {
        fn drop(&mut self) {
            self.0.sync_in_progress.store(false, Ordering::Release);
        }
    }
    let _guard = ResetGuard(&state);

    let (backend, sync_root, app_data_dir, device_id, webdav_url, webdav_username) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let dev = engine.device_state().clone();
        let syncing = SyncStatus {
            state: SyncState::Syncing,
            last_synced_at: None,
            message: Some("同步中…".to_string()),
        };
        engine.set_sync_status(syncing.clone());
        emit_sync_status(&app, &syncing);
        (
            dev.sync_backend,
            engine.sync_root().to_path_buf(),
            engine.app_data_dir().to_path_buf(),
            dev.device_id,
            dev.webdav_url,
            dev.webdav_username,
        )
    };

    if backend == SyncBackend::Webdav {
        let Some(base_url) = webdav_url else {
            let status = SyncStatus {
                state: SyncState::Error,
                last_synced_at: None,
                message: Some("未配置 WebDAV 地址".to_string()),
            };
            if let Ok(mut engine) = state.engine.lock() {
                engine.set_sync_status(status.clone());
            }
            emit_sync_status(&app, &status);
            return Err("WebDAV URL is not configured".to_string());
        };

        let password = state
            .webdav_password
            .lock()
            .ok()
            .and_then(|p| p.clone());

        let mut etag_cache = load_etag_cache(&app_data_dir);
        let client = WebDavClient::new(WebDavConfig {
            base_url,
            username: webdav_username,
            password,
            timeout_secs: 30,
        })
        .map_err(|e| e.to_string())?;

        // Run network I/O with zero mutex held.
        let report_res = client
            .sync_workspace(&sync_root, &device_id, &mut etag_cache)
            .await;

        let report = match report_res {
            Ok(r) => {
                let _ = atomic_write_json(
                    &app_data_dir.join(WEBDAV_ETAGS_FILENAME),
                    &etag_cache,
                    &device_id,
                );
                r
            }
            Err(e) => {
                let status = SyncStatus {
                    state: SyncState::Error,
                    last_synced_at: None,
                    message: Some(e.to_string()),
                };
                if let Ok(mut engine) = state.engine.lock() {
                    engine.set_sync_status(status.clone());
                }
                emit_sync_status(&app, &status);
                return Err(e.to_string());
            }
        };

        let (status, conflicts_absorbed) = {
            let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
            let absorbed = engine.absorb_conflicts_and_reload().unwrap_or(0);
            let _ = engine.compact_archive_at(Utc::now());
            let status = SyncStatus {
                state: if report.errors.is_empty() {
                    SyncState::Idle
                } else {
                    SyncState::Error
                },
                last_synced_at: Some(report.finished_at.clone()),
                message: if report.errors.is_empty() {
                    Some("WebDAV 同步完成".to_string())
                } else {
                    Some(report.errors.join("; "))
                },
            };
            engine.set_sync_status(status.clone());
            (status, absorbed + report.conflicts_absorbed)
        };

        emit_sync_status(&app, &status);
        emit_workspace_updated(&app, "trigger_sync_now", None);
        return Ok(map_report_dto(
            status,
            report.pushed,
            report.pulled,
            report.merged,
            conflicts_absorbed,
            report.errors,
        ));
    }

    let (report, status) = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        let report = engine.trigger_sync_now().map_err(|e| e.to_string())?;
        let status = SyncStatus {
            state: SyncState::Idle,
            last_synced_at: Some(report.finished_at.clone()),
            message: Some(if backend == SyncBackend::Folder {
                "本地目录已同步".to_string()
            } else {
                "仅本机存储已校验".to_string()
            }),
        };
        engine.set_sync_status(status.clone());
        (report, status)
    };

    emit_sync_status(&app, &status);
    emit_workspace_updated(&app, "trigger_sync_now", None);
    Ok(map_report_dto(
        status,
        report.pushed,
        report.pulled,
        report.merged,
        report.conflicts_absorbed,
        report.errors,
    ))
}

#[tauri::command]
pub async fn export_full_archive(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<String, String> {
    let sync_root = {
        let engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine.sync_root().to_path_buf()
    };
    let clean_target = platform::simplify_path(Path::new(&file_path));
    let summary = tauri::async_runtime::spawn_blocking(move || {
        edgenote_core::export_full_archive(&sync_root, &clean_target)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("export archive task join error: {e}"))??;
    Ok(summary.file_path)
}

#[tauri::command]
pub async fn import_full_archive(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
) -> Result<WorkspaceSnapshot, String> {
    let clean_source = platform::simplify_path(Path::new(&file_path));
    let snapshot = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine
            .import_full_archive(&clean_source)
            .map_err(|e| e.to_string())?;
        engine.get_workspace_snapshot(None)
    };
    emit_workspace_updated(&app, "import_full_archive", None);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_native_dialog_open(open: bool) {
    window_drawer::set_native_dialog_open(open);
}

#[tauri::command]
pub fn is_foreground_fullscreen() -> bool {
    platform::is_foreground_fullscreen()
}

#[tauri::command]
pub fn update_preferences(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: UpdatePreferencesPatch,
) -> Result<SyncedPreferences, String> {
    let prefs = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine.update_preferences(patch).map_err(|e| e.to_string())?
    };
    emit_workspace_updated(&app, "update_preferences", None);
    Ok(prefs)
}

#[tauri::command]
pub fn update_local_device_state(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: UpdateLocalDeviceStatePatch,
) -> Result<LocalDeviceState, String> {
    let autostart_change = patch.autostart_enabled;
    let shortcut_change = patch.global_shortcut.clone();
    let reposition = patch.dock_edge.is_some() || patch.ear_tab_y_ratio.is_some();

    let next = {
        let mut engine = state.engine.lock().map_err(|e| lock_err(&e.to_string()))?;
        engine
            .update_local_device_state(patch)
            .map_err(|e| e.to_string())?
    };
    let current_drawer = *state
        .drawer_state
        .lock()
        .map_err(|e| lock_err(&e.to_string()))?;

    if let Some(enabled) = autostart_change {
        let launcher = app.autolaunch();
        let res = if enabled {
            launcher.enable()
        } else {
            launcher.disable()
        };
        if let Err(err) = res {
            eprintln!("EdgeNote autostart update skipped: {err}");
        }
    }

    if let Some(shortcut) = shortcut_change {
        crate::register_global_shortcut(&app, &shortcut);
    }

    if reposition {
        let _ = window_drawer::apply_drawer_state(
            &app,
            current_drawer,
            next.dock_edge,
            next.ear_tab_y_ratio,
            false,
        );
    }

    emit_workspace_updated(&app, "update_local_device_state", None);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trip_and_data_url_decoding() {
        let raw = b"edgenote-webp-asset-bytes!";
        let encoded = encode_base64(raw);
        assert_eq!(decode_base64(&encoded).unwrap(), raw);
        let url = format!("data:image/png;base64,{encoded}");
        assert_eq!(decode_data_url(&url).unwrap(), raw);
        assert!(decode_data_url("data:text/plain,hello").is_err());
    }

    #[test]
    fn next_day_handles_month_and_leap_year_rollover() {
        assert_eq!(next_day_ymd("2026-01-31"), "2026-02-01");
        assert_eq!(next_day_ymd("2024-02-28"), "2024-02-29");
        assert_eq!(next_day_ymd("2026-12-31"), "2027-01-01");
    }

    #[test]
    fn dto_serialization_matches_frontend_contract() {
        let search = serde_json::to_value(SearchResultDto {
            tasks: vec![],
            notes: vec![],
            total_count: 0,
        })
        .unwrap();
        assert!(search.get("totalCount").is_some());

        let tear_off = serde_json::to_value(ToggleTearOffResultDto {
            kind: StickyKind::Task,
            id: "t1".into(),
            pinned_sticky: false,
            active_count: 3,
            limit_reached: Some(true),
            message: Some("cap".into()),
        })
        .unwrap();
        assert_eq!(tear_off["activeCount"], 3);
        assert_eq!(tear_off["limitReached"], true);

        let sync_cfg: SyncConfigInputDto = serde_json::from_str(
            r#"{"syncBackend":"folder","syncFolderPath":"/tmp/sync"}"#,
        )
        .unwrap();
        assert_eq!(sync_cfg.sync_backend, SyncBackend::Folder);
        assert_eq!(sync_cfg.sync_folder_path.as_deref(), Some("/tmp/sync"));

        let sync_rep = serde_json::to_value(map_report_dto(
            SyncStatus::default(),
            1,
            2,
            3,
            4,
            vec![],
        ))
        .unwrap();
        assert_eq!(sync_rep["uploadedCount"], 1);
        assert_eq!(sync_rep["downloadedCount"], 2);
        assert_eq!(sync_rep["mergedCount"], 3);
        assert_eq!(sync_rep["conflictsAbsorbed"], 4);
    }
}
