//! Domain models, DTOs, errors, and timestamp/ID helpers for EdgeNote.
//!
//! All structs serialize with `camelCase` JSON keys to match the shared
//! cross-platform schema contract between Rust core, Tauri IPC, and TypeScript UI.

use chrono::{DateTime, Duration, Local, SecondsFormat, TimeZone, Timelike, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use thiserror::Error;
use uuid::Uuid;

pub const PROTOCOL_VERSION: u32 = 1;
pub const MIN_APP_VERSION: &str = "1.0.0";
pub const DEFAULT_ROLLOVER_HOUR: u8 = 4;
pub const DEFAULT_EAR_TAB_Y_RATIO: f64 = 0.38;
pub const EAR_TAB_Y_MIN: f64 = 0.12;
pub const EAR_TAB_Y_MAX: f64 = 0.88;
pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+N";
pub const MAX_PINNED_STICKIES: usize = 3;

#[derive(Debug, Error)]
pub enum EdgeNoteError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Entity not found: {0}")]
    NotFound(String),
    #[error("Invalid input: {0}")]
    InvalidInput(String),
    #[error("Sticky note soft cap reached (max {0} pinned stickies)")]
    StickyCapReached(usize),
    #[error("Image processing error: {0}")]
    Image(String),
    #[error("Archive zip error: {0}")]
    Zip(String),
    #[error("Sync error: {0}")]
    Sync(String),
    #[error("Conflict error: {0}")]
    Conflict(String),
}

pub type Result<T> = std::result::Result<T, EdgeNoteError>;

/// Custom deserializer that distinguishes omitted JSON fields (`None`),
/// explicit `null` (`Some(None)`), and present values (`Some(Some(T))`).
pub fn deserialize_double_option<'de, T, D>(
    deserializer: D,
) -> std::result::Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SchemaMeta {
    pub protocol_version: u32,
    pub min_app_version: String,
}

impl Default for SchemaMeta {
    fn default() -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            min_app_version: MIN_APP_VERSION.to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    #[default]
    Todo,
    Done,
    Dropped,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum TaskBucket {
    #[default]
    Inbox,
    Scheduled,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum TaskPriority {
    #[default]
    Normal,
    High,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RecurrenceFreq {
    Daily,
    Weekdays,
    Weekly,
    Monthly,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecurrenceRule {
    pub freq: RecurrenceFreq,
    /// Weekdays indexed 0 (Sunday) through 6 (Saturday).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub weekdays: Option<Vec<u8>>,
    /// Day of month (1..=31); clamped to the last day of shorter months.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub day_of_month: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subtask {
    pub id: String,
    pub title: String,
    pub done: bool,
    pub sort_order: f64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub notes: Option<String>,
    pub status: TaskStatus,
    pub bucket: TaskBucket,
    pub scheduled_date: Option<String>,
    pub due_time: Option<String>,
    pub priority: TaskPriority,
    pub tags: Vec<String>,
    pub recurrence: Option<RecurrenceRule>,
    pub subtasks: Vec<Subtask>,
    pub pinned_sticky: bool,
    pub focused_sec: u64,
    pub source_note_id: Option<String>,
    pub sort_order: f64,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub device_id: String,
    #[serde(default)]
    pub field_updated_at: BTreeMap<String, String>,
}

impl Task {
    pub fn touch_field(&mut self, field: &str, ts: &str) {
        self.field_updated_at
            .insert(field.to_string(), ts.to_string());
    }

    pub fn stamp_all_fields(&mut self, ts: &str) {
        for field in [
            "title",
            "notes",
            "status",
            "bucket",
            "scheduledDate",
            "dueTime",
            "priority",
            "tags",
            "recurrence",
            "subtasks",
            "pinnedSticky",
            "focusedSec",
            "sourceNoteId",
            "sortOrder",
            "completedAt",
            "deletedAt",
        ] {
            self.touch_field(field, ts);
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum NoteColorTone {
    #[default]
    Paper,
    Sage,
    Sand,
    Mist,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StickyNote {
    pub id: String,
    pub title: String,
    pub body: String,
    pub tags: Vec<String>,
    pub color_tone: NoteColorTone,
    pub pinned_in_list: bool,
    pub pinned_sticky: bool,
    pub archived: bool,
    pub attachments: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub device_id: String,
    #[serde(default)]
    pub field_updated_at: BTreeMap<String, String>,
}

impl StickyNote {
    pub fn touch_field(&mut self, field: &str, ts: &str) {
        self.field_updated_at
            .insert(field.to_string(), ts.to_string());
    }

    pub fn stamp_all_fields(&mut self, ts: &str) {
        for field in [
            "title",
            "body",
            "tags",
            "colorTone",
            "pinnedInList",
            "pinnedSticky",
            "archived",
            "attachments",
            "deletedAt",
        ] {
            self.touch_field(field, ts);
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreset {
    #[default]
    Paper,
    Celadon,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ReportFormat {
    #[default]
    Markdown,
    Plain,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedPreferences {
    pub theme_preset: ThemePreset,
    pub theme_mode: ThemeMode,
    pub rollover_hour: u8,
    pub sound_enabled: bool,
    pub report_format: ReportFormat,
    pub updated_at: String,
    pub device_id: String,
    #[serde(default)]
    pub field_updated_at: BTreeMap<String, String>,
}

impl SyncedPreferences {
    pub fn default_for_device(device_id: &str) -> Self {
        let now = now_utc_iso();
        let mut prefs = Self {
            theme_preset: ThemePreset::Paper,
            theme_mode: ThemeMode::System,
            rollover_hour: DEFAULT_ROLLOVER_HOUR,
            sound_enabled: true,
            report_format: ReportFormat::Markdown,
            updated_at: now.clone(),
            device_id: device_id.to_string(),
            field_updated_at: BTreeMap::new(),
        };
        for field in [
            "themePreset",
            "themeMode",
            "rolloverHour",
            "soundEnabled",
            "reportFormat",
        ] {
            prefs.field_updated_at.insert(field.to_string(), now.clone());
        }
        prefs
    }

    pub fn touch_field(&mut self, field: &str, ts: &str) {
        self.field_updated_at
            .insert(field.to_string(), ts.to_string());
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SyncBackend {
    #[default]
    LocalOnly,
    Folder,
    Webdav,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum DockEdge {
    Left,
    #[default]
    Right,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalDeviceState {
    pub device_id: String,
    pub sync_backend: SyncBackend,
    pub sync_folder_path: Option<String>,
    pub webdav_url: Option<String>,
    pub webdav_username: Option<String>,
    pub dock_edge: DockEdge,
    pub ear_tab_y_ratio: f64,
    pub hover_to_open: bool,
    pub autostart_enabled: bool,
    pub global_shortcut: String,
    pub onboarding_done: bool,
    #[serde(default)]
    pub sticky_window_bounds: BTreeMap<String, WindowBounds>,
}

impl Default for LocalDeviceState {
    fn default() -> Self {
        Self {
            device_id: new_device_id(),
            sync_backend: SyncBackend::LocalOnly,
            sync_folder_path: None,
            webdav_url: None,
            webdav_username: None,
            dock_edge: DockEdge::Right,
            ear_tab_y_ratio: DEFAULT_EAR_TAB_Y_RATIO,
            hover_to_open: false,
            autostart_enabled: false,
            global_shortcut: DEFAULT_GLOBAL_SHORTCUT.to_string(),
            onboarding_done: false,
            sticky_window_bounds: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    #[default]
    Idle,
    Syncing,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub state: SyncState,
    pub last_synced_at: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub logical_today: String,
    pub today_tasks: Vec<Task>,
    pub triage_tasks: Vec<Task>,
    pub inbox_tasks: Vec<Task>,
    pub notes: Vec<StickyNote>,
    pub tag_counts: BTreeMap<String, usize>,
    pub preferences: SyncedPreferences,
    pub device_state: LocalDeviceState,
    pub sync_status: SyncStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub tasks: Vec<Task>,
    pub notes: Vec<StickyNote>,
    pub matched_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDaySummary {
    pub date: String,
    pub todo_count: usize,
    pub done_count: usize,
    pub dropped_count: usize,
    pub tasks: Vec<Task>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarMonthView {
    pub year: i32,
    pub month: u32,
    pub days: BTreeMap<String, CalendarDaySummary>,
    pub total_done: usize,
    pub total_todo: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub backend: SyncBackend,
    pub pulled: usize,
    pub pushed: usize,
    pub merged: usize,
    pub conflicts_absorbed: usize,
    pub archived: usize,
    pub assets_gc_removed: usize,
    pub errors: Vec<String>,
    pub finished_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskDraft {
    #[serde(default)]
    pub id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub sort_order: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskInput {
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
    pub recurrence: Option<RecurrenceRule>,
    #[serde(default)]
    pub subtasks: Option<Vec<SubtaskDraft>>,
    #[serde(default)]
    pub source_note_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskPatch {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub notes: Option<Option<String>>,
    #[serde(default)]
    pub status: Option<TaskStatus>,
    #[serde(default)]
    pub bucket: Option<TaskBucket>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub scheduled_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub due_time: Option<Option<String>>,
    #[serde(default)]
    pub priority: Option<TaskPriority>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub recurrence: Option<Option<RecurrenceRule>>,
    #[serde(default)]
    pub subtasks: Option<Vec<Subtask>>,
    #[serde(default)]
    pub pinned_sticky: Option<bool>,
    #[serde(default)]
    pub focused_sec: Option<u64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub source_note_id: Option<Option<String>>,
    #[serde(default)]
    pub sort_order: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpsertNoteInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub color_tone: Option<NoteColorTone>,
    #[serde(default)]
    pub pinned_in_list: Option<bool>,
    #[serde(default)]
    pub pinned_sticky: Option<bool>,
    #[serde(default)]
    pub archived: Option<bool>,
    #[serde(default)]
    pub attachments: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePreferencesPatch {
    #[serde(default)]
    pub theme_preset: Option<ThemePreset>,
    #[serde(default)]
    pub theme_mode: Option<ThemeMode>,
    #[serde(default)]
    pub rollover_hour: Option<u8>,
    #[serde(default)]
    pub sound_enabled: Option<bool>,
    #[serde(default)]
    pub report_format: Option<ReportFormat>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLocalDeviceStatePatch {
    #[serde(default)]
    pub sync_backend: Option<SyncBackend>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub sync_folder_path: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub webdav_url: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub webdav_username: Option<Option<String>>,
    #[serde(default)]
    pub dock_edge: Option<DockEdge>,
    #[serde(default)]
    pub ear_tab_y_ratio: Option<f64>,
    #[serde(default)]
    pub hover_to_open: Option<bool>,
    #[serde(default)]
    pub autostart_enabled: Option<bool>,
    #[serde(default)]
    pub global_shortcut: Option<String>,
    #[serde(default)]
    pub onboarding_done: Option<bool>,
    #[serde(default)]
    pub sticky_window_bounds: Option<BTreeMap<String, WindowBounds>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TriageAction {
    Today,
    Inbox,
    Reschedule,
    Drop,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DrawerState {
    Ear,
    Open,
    Pinned,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StickyKind {
    Task,
    Note,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigInput {
    pub backend: SyncBackend,
    #[serde(default)]
    pub folder_path: Option<String>,
    #[serde(default)]
    pub webdav_url: Option<String>,
    #[serde(default)]
    pub webdav_username: Option<String>,
    /// Never persisted to JSON; hosts store this in OS Keychain / Credential Manager.
    #[serde(default)]
    pub webdav_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToggleDoneResult {
    pub task: Task,
    pub spawned_next: Option<Task>,
    pub should_close_sticky: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToggleStickyResult {
    pub kind: StickyKind,
    pub id: String,
    pub pinned_sticky: bool,
    pub active_pinned_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConvertNoteLineResult {
    pub note: StickyNote,
    pub task: Task,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedAssetResult {
    pub filename: String,
    pub relative_path: String,
    pub markdown_ref: String,
    pub deduplicated: bool,
    pub bytes_len: usize,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub file_path: String,
    pub tasks_count: usize,
    pub archived_files_count: usize,
    pub notes_count: usize,
    pub assets_count: usize,
}

/// Returns the current UTC timestamp in fixed-width ISO-8601 millisecond format,
/// ensuring safe lexicographic ordering for LWW comparisons.
pub fn now_utc_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Generates a time-ordered UUID v7 string for tasks and notes.
pub fn new_uuid_v7() -> String {
    Uuid::now_v7().to_string()
}

/// Generates a random UUID v4 string for the local device identifier.
pub fn new_device_id() -> String {
    Uuid::new_v4().to_string()
}

/// Computes the logical "today" date (`YYYY-MM-DD`) in local time given a
/// rollover hour (e.g. `4` means 03:30 still counts as the previous day).
pub fn logical_today(rollover_hour: u8) -> String {
    logical_today_at(Local::now(), rollover_hour)
}

/// Deterministic helper for testing `logical_today` against an explicit timestamp.
pub fn logical_today_at<Tz: TimeZone>(dt: DateTime<Tz>, rollover_hour: u8) -> String {
    let cutoff = rollover_hour.min(23) as u32;
    let date = if dt.hour() < cutoff {
        dt.date_naive() - Duration::days(1)
    } else {
        dt.date_naive()
    };
    date.format("%Y-%m-%d").to_string()
}

/// Clamps the ear tab vertical center ratio to `[0.12, 0.88]`.
pub fn clamp_ear_tab_y_ratio(ratio: f64) -> f64 {
    if !ratio.is_finite() {
        return DEFAULT_EAR_TAB_Y_RATIO;
    }
    ratio.clamp(EAR_TAB_Y_MIN, EAR_TAB_Y_MAX)
}

/// Normalizes tags by trimming whitespace, stripping leading `#`, dropping empties,
/// and deduplicating while preserving first-seen order.
pub fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in tags {
        let cleaned = raw.trim().trim_start_matches('#').trim();
        if !cleaned.is_empty() && seen.insert(cleaned.to_string()) {
            out.push(cleaned.to_string());
        }
    }
    out
}

/// Parses an ISO-8601 timestamp string into `DateTime<Utc>`.
pub fn parse_iso_utc(ts: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    #[test]
    fn logical_today_respects_rollover_hour() {
        let offset = FixedOffset::east_opt(8 * 3600).unwrap();
        let before_cutoff = offset.with_ymd_and_hms(2026, 12, 26, 3, 59, 59).unwrap();
        let at_cutoff = offset.with_ymd_and_hms(2026, 12, 26, 4, 0, 0).unwrap();

        assert_eq!(logical_today_at(before_cutoff, 4), "2026-12-25");
        assert_eq!(logical_today_at(at_cutoff, 4), "2026-12-26");
        assert_eq!(logical_today_at(before_cutoff, 0), "2026-12-26");
    }

    #[test]
    fn uuid_v7_and_now_iso_format() {
        let id = new_uuid_v7();
        let parsed = Uuid::parse_str(&id).unwrap();
        assert_eq!(parsed.get_version_num(), 7);

        let ts = now_utc_iso();
        assert!(ts.ends_with('Z'));
        assert!(parse_iso_utc(&ts).is_some());
    }

    #[test]
    fn schema_camel_case_serialization() {
        let state = LocalDeviceState::default();
        let val = serde_json::to_value(&state).unwrap();
        assert!(val.get("deviceId").is_some());
        assert_eq!(val["syncBackend"], "local_only");
        assert_eq!(val["dockEdge"], "right");
        assert!(val.get("earTabYRatio").is_some());
        assert!(val.get("stickyWindowBounds").is_some());

        let prefs = SyncedPreferences::default_for_device("dev-1");
        let pval = serde_json::to_value(&prefs).unwrap();
        assert_eq!(pval["themePreset"], "paper");
        assert_eq!(pval["themeMode"], "system");
        assert_eq!(pval["reportFormat"], "markdown");
        assert_eq!(pval["rolloverHour"], 4);
    }

    #[test]
    fn double_option_patch_distinguishes_omitted_and_null() {
        let omitted: UpdateTaskPatch = serde_json::from_str(r#"{"id":"t1"}"#).unwrap();
        assert_eq!(omitted.scheduled_date, None);

        let cleared: UpdateTaskPatch =
            serde_json::from_str(r#"{"id":"t1","scheduledDate":null}"#).unwrap();
        assert_eq!(cleared.scheduled_date, Some(None));

        let set: UpdateTaskPatch =
            serde_json::from_str(r#"{"id":"t1","scheduledDate":"2026-12-30"}"#).unwrap();
        assert_eq!(set.scheduled_date, Some(Some("2026-12-30".to_string())));
    }

    #[test]
    fn normalize_tags_and_clamp_ratio() {
        assert_eq!(
            normalize_tags(vec![
                " #工作 ".into(),
                "工作".into(),
                "##生活".into(),
                "  ".into(),
                "reading".into(),
            ]),
            vec!["工作", "生活", "reading"]
        );
        assert!((clamp_ear_tab_y_ratio(0.01) - 0.12).abs() < f64::EPSILON);
        assert!((clamp_ear_tab_y_ratio(0.99) - 0.88).abs() < f64::EPSILON);
        assert!((clamp_ear_tab_y_ratio(f64::NAN) - DEFAULT_EAR_TAB_Y_RATIO).abs() < f64::EPSILON);
    }
}
