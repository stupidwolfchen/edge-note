//! `edgenote-core`: Zero-GUI shared core library for EdgeNote.
//!
//! Provides the locked camelCase domain schema, recurrence calculations,
//! field-level LWW merge with cloud conflict-copy absorption, atomic file-first
//! storage, rebuildable search & `#tag` index, WebP image compression/dedup/GC,
//! Markdown/plain report generation, debounced `notify` folder watcher, async
//! WebDAV ETag sync client, and full `.zip` backup/restore.

pub mod assets;
pub mod backup;
pub mod merge;
pub mod model;
pub mod recurrence;
pub mod report;
pub mod storage;
pub mod sync_fs;
pub mod sync_webdav;

pub use assets::{
    extract_asset_refs_from_body, gc_orphan_assets, save_note_image_bytes, save_note_rgba_bytes,
    GC_SYNC_COOLDOWN_SECS, MAX_IMAGE_DIM, ORPHAN_GC_MAX_AGE_SECS,
};
pub use backup::{export_full_archive, import_full_archive};
pub use merge::{
    absorb_conflict_copies_in_dir, compare_stamp, is_cloud_conflict_filename, merge_note,
    merge_preferences, merge_task,
};
pub use model::{
    clamp_ear_tab_y_ratio, logical_today, logical_today_at, new_device_id, new_uuid_v7,
    normalize_tags, now_utc_iso, parse_iso_utc, BackupSummary, CalendarDaySummary,
    CalendarMonthView, ConvertNoteLineResult, CreateTaskInput, DockEdge, DrawerState,
    EdgeNoteError, LocalDeviceState, NoteColorTone, RecurrenceFreq, RecurrenceRule, ReportFormat,
    Result, SavedAssetResult, SchemaMeta, SearchResult, StickyKind, StickyNote, Subtask,
    SubtaskDraft, SyncBackend, SyncConfigInput, SyncReport, SyncState, SyncStatus,
    SyncedPreferences, Task, TaskBucket, TaskPriority, TaskStatus, ThemeMode, ThemePreset,
    ToggleDoneResult, ToggleStickyResult, TriageAction, UpdateLocalDeviceStatePatch,
    UpdatePreferencesPatch, UpdateTaskPatch, UpsertNoteInput, WindowBounds, WorkspaceSnapshot,
    DEFAULT_EAR_TAB_Y_RATIO, DEFAULT_GLOBAL_SHORTCUT, DEFAULT_ROLLOVER_HOUR, EAR_TAB_Y_MAX,
    EAR_TAB_Y_MIN, MAX_PINNED_STICKIES, MIN_APP_VERSION, PROTOCOL_VERSION,
};
pub use recurrence::{days_in_month, next_occurrence_date, parse_ymd};
pub use report::generate_report;
pub use storage::{
    absorb_all_conflicts_in_root, atomic_write_bytes, atomic_write_json, EdgeNoteEngine,
    ARCHIVE_AFTER_DAYS,
};
pub use sync_fs::{start_folder_watcher, FolderWatcher, DEFAULT_WATCH_DEBOUNCE_MS};
pub use sync_webdav::{
    parse_propfind_xml, PutOutcome, WebDavClient, WebDavConfig, WebDavEntry, MAX_PUT_RETRIES,
};
