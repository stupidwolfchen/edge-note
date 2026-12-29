//! File-first atomic storage, OS app-data isolation for `LocalDeviceState`,
//! 30-day archive compaction, first-launch onboarding seeding, rebuildable
//! full-text & `#tag` search index, and the unified `EdgeNoteEngine` facade.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde::Serialize;

use crate::assets::{
    extract_asset_refs_from_body, gc_orphan_assets, save_note_image_bytes as store_image_bytes,
    save_note_rgba_bytes as store_rgba_bytes, GC_SYNC_COOLDOWN_SECS, ORPHAN_GC_MAX_AGE_SECS,
};
use crate::backup::{export_full_archive as zip_export, import_full_archive as zip_import};
use crate::merge::{
    absorb_conflict_copies_in_dir, is_cloud_conflict_filename, merge_note, merge_preferences,
    merge_task,
};
use crate::model::{
    clamp_ear_tab_y_ratio, logical_today, new_uuid_v7, normalize_tags, now_utc_iso, parse_iso_utc,
    BackupSummary, CalendarDaySummary, CalendarMonthView, ConvertNoteLineResult, CreateTaskInput,
    DockEdge, EdgeNoteError, LocalDeviceState, NoteColorTone, ReportFormat, Result,
    SavedAssetResult, SchemaMeta, SearchResult, StickyKind, StickyNote, Subtask, SyncBackend,
    SyncConfigInput, SyncReport, SyncState, SyncStatus, SyncedPreferences, Task, TaskBucket,
    TaskPriority, TaskStatus, ToggleDoneResult, ToggleStickyResult, TriageAction,
    UpdateLocalDeviceStatePatch, UpdatePreferencesPatch, UpdateTaskPatch, UpsertNoteInput,
    WorkspaceSnapshot, MAX_PINNED_STICKIES,
};
use crate::recurrence::{days_in_month, next_occurrence_date, parse_ymd};
use crate::report::generate_report as build_report;
use crate::sync_webdav::{WebDavClient, WebDavConfig};

pub const ARCHIVE_AFTER_DAYS: i64 = 30;
const DEVICE_STATE_FILENAME: &str = "device_state.json";
const WEBDAV_ETAGS_FILENAME: &str = "webdav_etags.json";

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn sanitize_device_id(device_id: &str) -> String {
    let clean: String = device_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    if clean.is_empty() {
        "local".to_string()
    } else {
        clean
    }
}

/// Replaces `target` with `tmp_path` atomically.
///
/// On Windows, `MoveFileExW` (used by `std::fs::rename`) can transiently fail with
/// `ERROR_ACCESS_DENIED` (5) or `ERROR_SHARING_VIOLATION` (32) when antivirus or
/// cloud-drive clients (OneDrive / Dropbox / iCloud) momentarily scan `target`.
/// Retrying with a short bounded backoff prevents spurious write failures.
pub(crate) fn atomic_replace_file(tmp_path: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "windows")]
    {
        const BACKOFFS_MS: [u64; 5] = [15, 30, 50, 80, 120];
        let mut last_err = None;
        for (attempt, delay_ms) in std::iter::once(0u64).chain(BACKOFFS_MS).enumerate() {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(delay_ms));
            }
            match fs::rename(tmp_path, target) {
                Ok(()) => return Ok(()),
                Err(err) => {
                    let transient = matches!(
                        err.kind(),
                        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::AlreadyExists
                    ) || matches!(err.raw_os_error(), Some(5 | 32 | 33));
                    if !transient {
                        return Err(err);
                    }
                    last_err = Some(err);
                }
            }
        }
        Err(last_err.unwrap_or_else(|| std::io::Error::other("atomic rename failed")))
    }
    #[cfg(not(target_os = "windows"))]
    {
        fs::rename(tmp_path, target)
    }
}

/// Writes raw bytes atomically using `<filename>.tmp.<deviceId>.<epochMs>.<seq>`,
/// flushing via `sync_all()` before atomically renaming into `target`.
pub fn atomic_write_bytes(target: &Path, bytes: &[u8], device_id: &str) -> Result<()> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| EdgeNoteError::InvalidInput("target path has no file name".to_string()))?;
    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = TMP_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
    let tmp_name = format!(
        "{file_name}.tmp.{}.{epoch_ms}.{seq}",
        sanitize_device_id(device_id)
    );
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(EdgeNoteError::Io(err));
    }

    if let Err(err) = atomic_replace_file(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(EdgeNoteError::Io(err));
    }
    Ok(())
}

/// Serializes `value` as pretty UTF-8 JSON and writes it atomically to `target`.
pub fn atomic_write_json<T: Serialize>(target: &Path, value: &T, device_id: &str) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(value)?;
    atomic_write_bytes(target, &bytes, device_id)
}

/// Absorbs cloud-drive conflict copies across `tasks/active/`, `notes/`, and root `preferences.json`.
pub fn absorb_all_conflicts_in_root(sync_root: &Path, device_id: &str) -> Result<usize> {
    let mut total = 0usize;

    total += absorb_conflict_copies_in_dir(
        &sync_root.join("tasks").join("active"),
        |t: &Task| &t.id,
        |dir, id| dir.join(format!("{id}.json")),
        merge_task,
        |path, task| atomic_write_json(path, task, device_id),
    )?;

    total += absorb_conflict_copies_in_dir(
        &sync_root.join("notes"),
        |n: &StickyNote| &n.id,
        |dir, id| dir.join(format!("{id}.json")),
        merge_note,
        |path, note| atomic_write_json(path, note, device_id),
    )?;

    // Preferences conflict copies live directly under `sync_root`.
    if sync_root.is_dir() {
        let mut pref_conflicts = Vec::new();
        for entry in fs::read_dir(sync_root)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.to_lowercase().starts_with("preferences") && is_cloud_conflict_filename(name) {
                pref_conflicts.push(path);
            }
        }
        pref_conflicts.sort();
        let primary_path = sync_root.join("preferences.json");
        for conflict_path in pref_conflicts {
            let Ok(raw) = fs::read_to_string(&conflict_path) else {
                continue;
            };
            let Ok(incoming) = serde_json::from_str::<SyncedPreferences>(&raw) else {
                continue;
            };
            let merged = if primary_path.exists() {
                match fs::read_to_string(&primary_path)
                    .ok()
                    .and_then(|s| serde_json::from_str::<SyncedPreferences>(&s).ok())
                {
                    Some(local) => merge_preferences(&local, &incoming),
                    None => incoming,
                }
            } else {
                incoming
            };
            atomic_write_json(&primary_path, &merged, device_id)?;
            fs::remove_file(&conflict_path)?;
            total += 1;
        }
    }

    Ok(total)
}

#[derive(Debug, Default)]
struct SearchIndex {
    task_text: BTreeMap<String, String>,
    archived_task_text: BTreeMap<String, String>,
    note_text: BTreeMap<String, String>,
    tag_counts: BTreeMap<String, usize>,
}

impl SearchIndex {
    fn rebuild(
        active_tasks: &BTreeMap<String, Task>,
        archived_tasks: &BTreeMap<String, Task>,
        notes: &BTreeMap<String, StickyNote>,
    ) -> Self {
        let mut index = Self::default();

        for (id, task) in active_tasks {
            if task.deleted_at.is_some() {
                continue;
            }
            index.task_text.insert(id.clone(), task_search_blob(task));
            if task.status != TaskStatus::Dropped {
                for tag in &task.tags {
                    *index.tag_counts.entry(tag.clone()).or_insert(0) += 1;
                }
            }
        }

        for (id, task) in archived_tasks {
            if task.deleted_at.is_some() {
                continue;
            }
            index
                .archived_task_text
                .insert(id.clone(), task_search_blob(task));
        }

        for (id, note) in notes {
            if note.deleted_at.is_some() {
                continue;
            }
            index.note_text.insert(id.clone(), note_search_blob(note));
            if !note.archived {
                for tag in &note.tags {
                    *index.tag_counts.entry(tag.clone()).or_insert(0) += 1;
                }
            }
        }

        index
    }

    fn search(
        &self,
        query: &str,
        tag_filter: Option<&str>,
        include_archive: bool,
        active_tasks: &BTreeMap<String, Task>,
        archived_tasks: &BTreeMap<String, Task>,
        notes: &BTreeMap<String, StickyNote>,
    ) -> SearchResult {
        let q = query.trim().to_lowercase();
        let norm_tag = tag_filter
            .map(|t| t.trim().trim_start_matches('#').trim().to_lowercase())
            .filter(|t| !t.is_empty());

        let mut matched_tasks = Vec::new();
        let mut matched_notes = Vec::new();
        let mut matched_tags_set = HashSet::new();

        for (id, blob) in &self.task_text {
            let Some(task) = active_tasks.get(id) else {
                continue;
            };
            if let Some(ref tf) = norm_tag {
                if !task.tags.iter().any(|t| t.to_lowercase() == *tf) {
                    continue;
                }
            }
            if !q.is_empty() && !q.split_whitespace().all(|term| blob.contains(term)) {
                continue;
            }
            for t in &task.tags {
                matched_tags_set.insert(t.clone());
            }
            matched_tasks.push(task.clone());
        }

        if include_archive {
            for (id, blob) in &self.archived_task_text {
                let Some(task) = archived_tasks.get(id) else {
                    continue;
                };
                if let Some(ref tf) = norm_tag {
                    if !task.tags.iter().any(|t| t.to_lowercase() == *tf) {
                        continue;
                    }
                }
                if !q.is_empty() && !q.split_whitespace().all(|term| blob.contains(term)) {
                    continue;
                }
                for t in &task.tags {
                    matched_tags_set.insert(t.clone());
                }
                matched_tasks.push(task.clone());
            }
        }

        for (id, blob) in &self.note_text {
            let Some(note) = notes.get(id) else {
                continue;
            };
            if !include_archive && note.archived {
                continue;
            }
            if let Some(ref tf) = norm_tag {
                if !note.tags.iter().any(|t| t.to_lowercase() == *tf) {
                    continue;
                }
            }
            if !q.is_empty() && !q.split_whitespace().all(|term| blob.contains(term)) {
                continue;
            }
            for t in &note.tags {
                matched_tags_set.insert(t.clone());
            }
            matched_notes.push(note.clone());
        }

        matched_tasks.sort_by(compare_task_display);
        matched_notes.sort_by(compare_note_display);

        let mut matched_tags: Vec<String> = matched_tags_set.into_iter().collect();
        matched_tags.sort();

        SearchResult {
            tasks: matched_tasks,
            notes: matched_notes,
            matched_tags,
        }
    }
}

fn task_search_blob(task: &Task) -> String {
    let mut parts = vec![task.title.as_str()];
    if let Some(ref n) = task.notes {
        parts.push(n.as_str());
    }
    for t in &task.tags {
        parts.push(t.as_str());
    }
    for s in &task.subtasks {
        parts.push(s.title.as_str());
    }
    let mut joined = parts.join("\n").to_lowercase();
    for t in &task.tags {
        joined.push(' ');
        joined.push('#');
        joined.push_str(&t.to_lowercase());
    }
    joined
}

fn note_search_blob(note: &StickyNote) -> String {
    let mut joined = format!("{}\n{}", note.title, note.body).to_lowercase();
    for t in &note.tags {
        joined.push(' ');
        joined.push('#');
        joined.push_str(&t.to_lowercase());
    }
    joined
}

fn status_rank(status: TaskStatus) -> u8 {
    match status {
        TaskStatus::Todo => 0,
        TaskStatus::Done => 1,
        TaskStatus::Dropped => 2,
    }
}

fn compare_task_display(a: &Task, b: &Task) -> Ordering {
    status_rank(a.status)
        .cmp(&status_rank(b.status))
        .then_with(|| {
            a.sort_order
                .partial_cmp(&b.sort_order)
                .unwrap_or(Ordering::Equal)
        })
        .then_with(|| a.created_at.cmp(&b.created_at))
}

fn compare_note_display(a: &StickyNote, b: &StickyNote) -> Ordering {
    b.pinned_in_list
        .cmp(&a.pinned_in_list)
        .then_with(|| b.updated_at.cmp(&a.updated_at))
}

fn strip_note_line_prefix(raw: &str) -> String {
    let trimmed = raw.trim();
    let mut s = trimmed;
    for prefix in [
        "↗ ", "↗", "- [ ] ", "- [x] ", "- [X] ", "* [ ] ", "* [x] ", "* [X] ", "- ", "* ", "• ",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim();
        }
    }
    s.to_string()
}

fn month_key_from_task(task: &Task) -> String {
    let candidate = task
        .completed_at
        .as_deref()
        .or(task.scheduled_date.as_deref())
        .unwrap_or(&task.updated_at);
    if candidate.len() >= 7 && candidate.as_bytes()[4] == b'-' {
        candidate[..7].to_string()
    } else {
        Utc::now().format("%Y-%m").to_string()
    }
}

fn date_prefix(ts: &str) -> Option<&str> {
    if ts.len() >= 10 && ts.as_bytes()[4] == b'-' && ts.as_bytes()[7] == b'-' {
        Some(&ts[..10])
    } else {
        None
    }
}

/// Primary zero-GUI EdgeNote engine owning file-first state, atomic persistence,
/// search/tag indexing, conflict resolution, archive compaction, asset pipeline,
/// reports, sync adapters, and zip backups.
pub struct EdgeNoteEngine {
    sync_root: PathBuf,
    default_sync_root: PathBuf,
    app_data_dir: PathBuf,
    active_tasks: BTreeMap<String, Task>,
    archived_tasks: BTreeMap<String, Task>,
    notes: BTreeMap<String, StickyNote>,
    preferences: SyncedPreferences,
    device_state: LocalDeviceState,
    sync_status: SyncStatus,
    etag_cache: BTreeMap<String, String>,
    last_gc_at: Option<String>,
    search_index: SearchIndex,
}

impl EdgeNoteEngine {
    /// Opens or initializes an `EdgeNoteEngine`.
    ///
    /// `sync_root` holds cross-device syncable files (`schema.json`, `preferences.json`,
    /// `tasks/`, `notes/`, `assets/`). `app_data_dir` stays strictly local outside the
    /// sync root and holds `device_state.json` and `webdav_etags.json`.
    pub fn open(
        sync_root: impl AsRef<Path>,
        app_data_dir: impl AsRef<Path>,
    ) -> Result<Self> {
        let default_sync_root = sync_root.as_ref().to_path_buf();
        let app_data_dir = app_data_dir.as_ref().to_path_buf();
        fs::create_dir_all(&app_data_dir)?;

        let device_state_path = app_data_dir.join(DEVICE_STATE_FILENAME);
        let device_state = if device_state_path.exists() {
            let raw = fs::read_to_string(&device_state_path)?;
            serde_json::from_str::<LocalDeviceState>(&raw).unwrap_or_default()
        } else {
            let state = LocalDeviceState::default();
            atomic_write_json(&device_state_path, &state, &state.device_id)?;
            state
        };

        let etag_path = app_data_dir.join(WEBDAV_ETAGS_FILENAME);
        let etag_cache = if etag_path.exists() {
            fs::read_to_string(&etag_path)
                .ok()
                .and_then(|s| serde_json::from_str::<BTreeMap<String, String>>(&s).ok())
                .unwrap_or_default()
        } else {
            BTreeMap::new()
        };

        let active_root = if device_state.sync_backend == SyncBackend::Folder {
            if let Some(ref folder) = device_state.sync_folder_path {
                PathBuf::from(folder)
            } else {
                default_sync_root.clone()
            }
        } else {
            default_sync_root.clone()
        };

        let had_schema = active_root.join("schema.json").exists();
        Self::ensure_sync_layout(&active_root, &device_state.device_id)?;

        let mut engine = Self {
            sync_root: active_root,
            default_sync_root,
            app_data_dir,
            active_tasks: BTreeMap::new(),
            archived_tasks: BTreeMap::new(),
            notes: BTreeMap::new(),
            preferences: SyncedPreferences::default_for_device(&device_state.device_id),
            device_state,
            sync_status: SyncStatus::default(),
            etag_cache,
            last_gc_at: None,
            search_index: SearchIndex::default(),
        };

        let _ = engine.absorb_conflicts_and_reload()?;

        // Seed 3 friendly starter onboarding tasks once on brand-new workspaces.
        if !had_schema
            && !engine.device_state.onboarding_done
            && engine.active_tasks.is_empty()
            && engine.archived_tasks.is_empty()
            && engine.notes.is_empty()
        {
            engine.seed_onboarding_tasks()?;
        }

        let _ = engine.compact_archive_at(Utc::now())?;
        engine.rebuild_index();

        Ok(engine)
    }

    pub fn sync_root(&self) -> &Path {
        &self.sync_root
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn device_state(&self) -> &LocalDeviceState {
        &self.device_state
    }

    pub fn preferences(&self) -> &SyncedPreferences {
        &self.preferences
    }

    pub fn get_task(&self, id: &str) -> Option<&Task> {
        self.active_tasks
            .get(id)
            .or_else(|| self.archived_tasks.get(id))
    }

    pub fn get_note(&self, id: &str) -> Option<&StickyNote> {
        self.notes.get(id)
    }

    pub fn set_sync_status(&mut self, status: SyncStatus) {
        self.sync_status = status;
    }

    /// Returns the total count of currently pinned sticky tasks and notes combined.
    pub fn pinned_sticky_count(&self) -> usize {
        let task_pins = self
            .active_tasks
            .values()
            .filter(|t| t.deleted_at.is_none() && t.status != TaskStatus::Dropped && t.pinned_sticky)
            .count();
        let note_pins = self
            .notes
            .values()
            .filter(|n| n.deleted_at.is_none() && !n.archived && n.pinned_sticky)
            .count();
        task_pins + note_pins
    }

    fn ensure_sync_layout(root: &Path, device_id: &str) -> Result<()> {
        fs::create_dir_all(root.join("tasks").join("active"))?;
        fs::create_dir_all(root.join("tasks").join("archive"))?;
        fs::create_dir_all(root.join("notes"))?;
        fs::create_dir_all(root.join("assets"))?;

        let schema_path = root.join("schema.json");
        if !schema_path.exists() {
            atomic_write_json(&schema_path, &SchemaMeta::default(), device_id)?;
        }

        let prefs_path = root.join("preferences.json");
        if !prefs_path.exists() {
            atomic_write_json(
                &prefs_path,
                &SyncedPreferences::default_for_device(device_id),
                device_id,
            )?;
        }
        Ok(())
    }

    fn persist_device_state(&self) -> Result<()> {
        atomic_write_json(
            &self.app_data_dir.join(DEVICE_STATE_FILENAME),
            &self.device_state,
            &self.device_state.device_id,
        )
    }

    fn persist_etag_cache(&self) -> Result<()> {
        atomic_write_json(
            &self.app_data_dir.join(WEBDAV_ETAGS_FILENAME),
            &self.etag_cache,
            &self.device_state.device_id,
        )
    }

    fn persist_task(&self, task: &Task) -> Result<()> {
        atomic_write_json(
            &self
                .sync_root
                .join("tasks")
                .join("active")
                .join(format!("{}.json", task.id)),
            task,
            &self.device_state.device_id,
        )
    }

    fn persist_note(&self, note: &StickyNote) -> Result<()> {
        atomic_write_json(
            &self
                .sync_root
                .join("notes")
                .join(format!("{}.json", note.id)),
            note,
            &self.device_state.device_id,
        )
    }

    fn persist_preferences(&self) -> Result<()> {
        atomic_write_json(
            &self.sync_root.join("preferences.json"),
            &self.preferences,
            &self.device_state.device_id,
        )
    }

    fn seed_onboarding_tasks(&mut self) -> Result<()> {
        let today = logical_today(self.preferences.rollover_hour);
        let now = now_utc_iso();

        let starter_1 = CreateTaskInput {
            title: "把贴边耳签拖到你顺手的高度".to_string(),
            notes: Some("拖动屏幕边缘的彩色耳签即可避开滚动条，重启后自动记忆位置。".to_string()),
            bucket: Some(TaskBucket::Scheduled),
            scheduled_date: Some(today.clone()),
            due_time: None,
            priority: Some(TaskPriority::High),
            tags: Some(vec!["上手".to_string()]),
            recurrence: None,
            subtasks: Some(vec![
                crate::model::SubtaskDraft {
                    id: None,
                    title: "拖住屏幕边缘的耳签上下移动".to_string(),
                    done: false,
                    sort_order: Some(0.0),
                },
                crate::model::SubtaskDraft {
                    id: None,
                    title: "点一下图钉锁定抽屉常开".to_string(),
                    done: false,
                    sort_order: Some(1.0),
                },
            ]),
            source_note_id: None,
        };
        let starter_2 = CreateTaskInput {
            title: "试着按 Alt+N 快速记一件事".to_string(),
            notes: Some("支持隐形 NLP：输入「明天 15:00 #工作 !重要」自动识别标签与时间。".to_string()),
            bucket: Some(TaskBucket::Scheduled),
            scheduled_date: Some(today.clone()),
            due_time: Some("15:00".to_string()),
            priority: Some(TaskPriority::Normal),
            tags: Some(vec!["技巧".to_string()]),
            recurrence: None,
            subtasks: None,
            source_note_id: None,
        };
        let starter_3 = CreateTaskInput {
            title: "点右上角「撕下」把这张卡钉在桌面".to_string(),
            notes: Some("最多可同时撕下 3 张彩色小贴纸，勾选完成即轻柔消散。".to_string()),
            bucket: Some(TaskBucket::Scheduled),
            scheduled_date: Some(today),
            due_time: None,
            priority: Some(TaskPriority::Normal),
            tags: Some(vec!["贴纸".to_string()]),
            recurrence: None,
            subtasks: None,
            source_note_id: None,
        };

        let _ = now;
        self.create_task(starter_1)?;
        self.create_task(starter_2)?;
        self.create_task(starter_3)?;
        Ok(())
    }

    fn reload_from_disk(&mut self) -> Result<()> {
        let prefs_path = self.sync_root.join("preferences.json");
        if prefs_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&prefs_path) {
                if let Ok(prefs) = serde_json::from_str::<SyncedPreferences>(&raw) {
                    self.preferences = prefs;
                }
            }
        }

        let mut active_tasks = BTreeMap::new();
        let active_dir = self.sync_root.join("tasks").join("active");
        if active_dir.is_dir() {
            for entry in fs::read_dir(&active_dir)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if !name.ends_with(".json")
                    || name.contains(".tmp.")
                    || is_cloud_conflict_filename(name)
                {
                    continue;
                }
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(task) = serde_json::from_str::<Task>(&raw) {
                        active_tasks.insert(task.id.clone(), task);
                    }
                }
            }
        }

        let mut archived_tasks = BTreeMap::new();
        let archive_dir = self.sync_root.join("tasks").join("archive");
        if archive_dir.is_dir() {
            for entry in fs::read_dir(&archive_dir)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if !name.ends_with(".json") || name.contains(".tmp.") {
                    continue;
                }
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(list) = serde_json::from_str::<Vec<Task>>(&raw) {
                        for task in list {
                            archived_tasks.insert(task.id.clone(), task);
                        }
                    }
                }
            }
        }

        let mut notes = BTreeMap::new();
        let notes_dir = self.sync_root.join("notes");
        if notes_dir.is_dir() {
            for entry in fs::read_dir(&notes_dir)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if !name.ends_with(".json")
                    || name.contains(".tmp.")
                    || is_cloud_conflict_filename(name)
                {
                    continue;
                }
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(note) = serde_json::from_str::<StickyNote>(&raw) {
                        notes.insert(note.id.clone(), note);
                    }
                }
            }
        }

        self.active_tasks = active_tasks;
        self.archived_tasks = archived_tasks;
        self.notes = notes;
        self.rebuild_index();
        Ok(())
    }

    fn rebuild_index(&mut self) {
        self.search_index = SearchIndex::rebuild(&self.active_tasks, &self.archived_tasks, &self.notes);
    }

    /// Absorbs cloud-drive conflict copies inside `sync_root`, reloads all entities
    /// from disk, and rebuilds the in-memory search & tag index.
    pub fn absorb_conflicts_and_reload(&mut self) -> Result<usize> {
        let absorbed = absorb_all_conflicts_in_root(&self.sync_root, &self.device_state.device_id)?;
        self.reload_from_disk()?;
        Ok(absorbed)
    }

    /// Moves completed/dropped tasks older than 30 days into `tasks/archive/YYYY-MM.json`
    /// and removes soft-delete tombstones older than 30 days.
    pub fn compact_archive_at(&mut self, now: DateTime<Utc>) -> Result<usize> {
        let cutoff = now - ChronoDuration::days(ARCHIVE_AFTER_DAYS);
        let mut to_archive: BTreeMap<String, Vec<Task>> = BTreeMap::new();
        let mut to_remove_active: Vec<String> = Vec::new();
        let mut count = 0usize;

        for (id, task) in &self.active_tasks {
            if let Some(ref del_ts) = task.deleted_at {
                if parse_iso_utc(del_ts).is_some_and(|dt| dt < cutoff) {
                    to_remove_active.push(id.clone());
                    count += 1;
                }
                continue;
            }
            if matches!(task.status, TaskStatus::Done | TaskStatus::Dropped) {
                let ref_ts = task.completed_at.as_deref().unwrap_or(&task.updated_at);
                if parse_iso_utc(ref_ts).is_some_and(|dt| dt < cutoff) {
                    let month = month_key_from_task(task);
                    to_archive.entry(month).or_default().push(task.clone());
                    to_remove_active.push(id.clone());
                    count += 1;
                }
            }
        }

        for (month, batch) in to_archive {
            let archive_path = self
                .sync_root
                .join("tasks")
                .join("archive")
                .join(format!("{month}.json"));
            let mut by_id: BTreeMap<String, Task> = BTreeMap::new();
            if archive_path.is_file() {
                if let Ok(raw) = fs::read_to_string(&archive_path) {
                    if let Ok(existing) = serde_json::from_str::<Vec<Task>>(&raw) {
                        for t in existing {
                            by_id.insert(t.id.clone(), t);
                        }
                    }
                }
            }
            for task in batch {
                match by_id.get(&task.id) {
                    Some(existing) => {
                        let merged = merge_task(existing, &task);
                        by_id.insert(merged.id.clone(), merged);
                    }
                    None => {
                        by_id.insert(task.id.clone(), task);
                    }
                }
            }
            let merged_vec: Vec<Task> = by_id.values().cloned().collect();
            atomic_write_json(&archive_path, &merged_vec, &self.device_state.device_id)?;
            for (tid, t) in by_id {
                self.archived_tasks.insert(tid, t);
            }
        }

        for id in to_remove_active {
            self.active_tasks.remove(&id);
            let active_path = self
                .sync_root
                .join("tasks")
                .join("active")
                .join(format!("{id}.json"));
            if active_path.exists() {
                let _ = fs::remove_file(active_path);
            }
        }

        // Remove note tombstones older than 30 days.
        let mut stale_notes = Vec::new();
        for (id, note) in &self.notes {
            if let Some(ref del_ts) = note.deleted_at {
                if parse_iso_utc(del_ts).is_some_and(|dt| dt < cutoff) {
                    stale_notes.push(id.clone());
                }
            }
        }
        for id in stale_notes {
            self.notes.remove(&id);
            let path = self.sync_root.join("notes").join(format!("{id}.json"));
            if path.exists() {
                let _ = fs::remove_file(path);
            }
            count += 1;
        }

        if count > 0 {
            self.rebuild_index();
        }
        Ok(count)
    }

    fn collect_referenced_assets(&self, now: DateTime<Utc>) -> HashSet<String> {
        let cutoff = now - ChronoDuration::days(ARCHIVE_AFTER_DAYS);
        let mut refs = HashSet::new();
        for note in self.notes.values() {
            let keep = match note.deleted_at.as_deref() {
                Some(del_ts) => parse_iso_utc(del_ts).is_some_and(|dt| dt >= cutoff),
                None => true,
            };
            if !keep {
                continue;
            }
            for a in &note.attachments {
                refs.insert(a.clone());
            }
            for a in extract_asset_refs_from_body(&note.body) {
                refs.insert(a);
            }
        }
        refs
    }

    fn maybe_run_orphan_gc(&mut self, force: bool) -> Result<usize> {
        let now_utc = Utc::now();
        if !force {
            let sync_old_enough = self
                .sync_status
                .last_synced_at
                .as_deref()
                .and_then(parse_iso_utc)
                .map(|dt| (now_utc - dt).num_seconds() >= GC_SYNC_COOLDOWN_SECS)
                .unwrap_or(false);
            let gc_old_enough = self
                .last_gc_at
                .as_deref()
                .and_then(parse_iso_utc)
                .map(|dt| (now_utc - dt).num_seconds() >= GC_SYNC_COOLDOWN_SECS)
                .unwrap_or(true);
            if !(sync_old_enough && gc_old_enough) {
                return Ok(0);
            }
        }
        let referenced = self.collect_referenced_assets(now_utc);
        let removed = gc_orphan_assets(
            &self.sync_root.join("assets"),
            &referenced,
            SystemTime::now(),
            Duration::from_secs(ORPHAN_GC_MAX_AGE_SECS),
        )?;
        self.last_gc_at = Some(now_utc_iso());
        Ok(removed)
    }

    pub fn get_workspace_snapshot(&self, logical_today_override: Option<&str>) -> WorkspaceSnapshot {
        let today = logical_today_override
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| logical_today(self.preferences.rollover_hour));

        let mut today_tasks = Vec::new();
        let mut triage_tasks = Vec::new();
        let mut inbox_tasks = Vec::new();

        for task in self.active_tasks.values() {
            if task.deleted_at.is_some() || task.status == TaskStatus::Dropped {
                continue;
            }
            match task.bucket {
                TaskBucket::Inbox => inbox_tasks.push(task.clone()),
                TaskBucket::Scheduled => match task.scheduled_date.as_deref() {
                    Some(d) if d == today => today_tasks.push(task.clone()),
                    Some(d) if d < today.as_str() && task.status == TaskStatus::Todo => {
                        triage_tasks.push(task.clone());
                    }
                    _ => {}
                },
            }
        }

        today_tasks.sort_by(compare_task_display);
        inbox_tasks.sort_by(compare_task_display);
        triage_tasks.sort_by(|a, b| {
            b.scheduled_date
                .cmp(&a.scheduled_date)
                .then_with(|| compare_task_display(a, b))
        });

        let mut notes: Vec<StickyNote> = self
            .notes
            .values()
            .filter(|n| n.deleted_at.is_none() && !n.archived)
            .cloned()
            .collect();
        notes.sort_by(compare_note_display);

        WorkspaceSnapshot {
            logical_today: today,
            today_tasks,
            triage_tasks,
            inbox_tasks,
            notes,
            tag_counts: self.search_index.tag_counts.clone(),
            preferences: self.preferences.clone(),
            device_state: self.device_state.clone(),
            sync_status: self.sync_status.clone(),
        }
    }

    pub fn search_workspace(
        &self,
        query: &str,
        tag: Option<&str>,
        include_archive: bool,
    ) -> SearchResult {
        self.search_index.search(
            query,
            tag,
            include_archive,
            &self.active_tasks,
            &self.archived_tasks,
            &self.notes,
        )
    }

    pub fn get_calendar_month(&self, year: i32, month: u32) -> CalendarMonthView {
        let mut days: BTreeMap<String, CalendarDaySummary> = BTreeMap::new();
        if !(1..=12).contains(&month) {
            return CalendarMonthView {
                year,
                month,
                days,
                total_done: 0,
                total_todo: 0,
            };
        }
        let prefix = format!("{year:04}-{month:02}-");
        let _max_day = days_in_month(year, month);
        let mut total_done = 0usize;
        let mut total_todo = 0usize;

        for task in self.active_tasks.values().chain(self.archived_tasks.values()) {
            if task.deleted_at.is_some() {
                continue;
            }
            let date_opt = task
                .scheduled_date
                .as_deref()
                .or_else(|| task.completed_at.as_deref().and_then(date_prefix));
            let Some(date) = date_opt else {
                continue;
            };
            if !date.starts_with(&prefix) {
                continue;
            }
            let entry = days.entry(date.to_string()).or_insert_with(|| CalendarDaySummary {
                date: date.to_string(),
                todo_count: 0,
                done_count: 0,
                dropped_count: 0,
                tasks: Vec::new(),
            });
            match task.status {
                TaskStatus::Todo => {
                    entry.todo_count += 1;
                    total_todo += 1;
                }
                TaskStatus::Done => {
                    entry.done_count += 1;
                    total_done += 1;
                }
                TaskStatus::Dropped => {
                    entry.dropped_count += 1;
                }
            }
            entry.tasks.push(task.clone());
        }

        for day in days.values_mut() {
            day.tasks.sort_by(compare_task_display);
        }

        CalendarMonthView {
            year,
            month,
            days,
            total_done,
            total_todo,
        }
    }

    pub fn create_task(&mut self, input: CreateTaskInput) -> Result<Task> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err(EdgeNoteError::InvalidInput("task title cannot be empty".to_string()));
        }

        let bucket = input.bucket.unwrap_or_else(|| {
            if input.scheduled_date.is_some() {
                TaskBucket::Scheduled
            } else {
                TaskBucket::Inbox
            }
        });
        let scheduled_date = match bucket {
            TaskBucket::Inbox => None,
            TaskBucket::Scheduled => {
                let d = input
                    .scheduled_date
                    .unwrap_or_else(|| logical_today(self.preferences.rollover_hour));
                parse_ymd(&d)?;
                Some(d)
            }
        };

        let next_sort = self
            .active_tasks
            .values()
            .filter(|t| t.deleted_at.is_none() && t.bucket == bucket)
            .map(|t| t.sort_order)
            .fold(0.0_f64, |acc, v| if v >= acc { v + 1.0 } else { acc });

        let now = now_utc_iso();
        let subtasks: Vec<Subtask> = input
            .subtasks
            .unwrap_or_default()
            .into_iter()
            .enumerate()
            .filter(|(_, s)| !s.title.trim().is_empty())
            .map(|(idx, s)| Subtask {
                id: s.id.unwrap_or_else(new_uuid_v7),
                title: s.title.trim().to_string(),
                done: s.done,
                sort_order: s.sort_order.unwrap_or(idx as f64),
                updated_at: now.clone(),
            })
            .collect();

        let mut task = Task {
            id: new_uuid_v7(),
            title,
            notes: input.notes.filter(|s| !s.is_empty()),
            status: TaskStatus::Todo,
            bucket,
            scheduled_date,
            due_time: input.due_time.filter(|s| !s.trim().is_empty()),
            priority: input.priority.unwrap_or(TaskPriority::Normal),
            tags: normalize_tags(input.tags.unwrap_or_default()),
            recurrence: input.recurrence,
            subtasks,
            pinned_sticky: false,
            focused_sec: 0,
            source_note_id: input.source_note_id,
            sort_order: next_sort,
            completed_at: None,
            created_at: now.clone(),
            updated_at: now.clone(),
            deleted_at: None,
            device_id: self.device_state.device_id.clone(),
            field_updated_at: BTreeMap::new(),
        };
        task.stamp_all_fields(&now);

        self.persist_task(&task)?;
        self.active_tasks.insert(task.id.clone(), task.clone());
        self.rebuild_index();
        Ok(task)
    }

    pub fn update_task(&mut self, patch: UpdateTaskPatch) -> Result<Task> {
        let current_pinned = self
            .active_tasks
            .get(&patch.id)
            .ok_or_else(|| EdgeNoteError::NotFound(format!("task {}", patch.id)))?
            .pinned_sticky;
        if patch.pinned_sticky == Some(true)
            && !current_pinned
            && self.pinned_sticky_count() >= MAX_PINNED_STICKIES
        {
            return Err(EdgeNoteError::StickyCapReached(MAX_PINNED_STICKIES));
        }

        let mut task = self
            .active_tasks
            .get(&patch.id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("task {}", patch.id)))?;

        let now = now_utc_iso();
        let mut changed = false;

        if let Some(title) = patch.title {
            let trimmed = title.trim().to_string();
            if trimmed.is_empty() {
                return Err(EdgeNoteError::InvalidInput("task title cannot be empty".to_string()));
            }
            if task.title != trimmed {
                task.title = trimmed;
                task.touch_field("title", &now);
                changed = true;
            }
        }
        if let Some(notes) = patch.notes {
            task.notes = notes.filter(|s| !s.is_empty());
            task.touch_field("notes", &now);
            changed = true;
        }
        if let Some(status) = patch.status {
            task.status = status;
            task.touch_field("status", &now);
            if status == TaskStatus::Done {
                task.completed_at = Some(now.clone());
                task.touch_field("completedAt", &now);
                if task.pinned_sticky {
                    task.pinned_sticky = false;
                    task.touch_field("pinnedSticky", &now);
                }
            } else if status == TaskStatus::Todo {
                task.completed_at = None;
                task.touch_field("completedAt", &now);
            } else if task.pinned_sticky {
                task.pinned_sticky = false;
                task.touch_field("pinnedSticky", &now);
            }
            changed = true;
        }
        if let Some(bucket) = patch.bucket {
            task.bucket = bucket;
            task.touch_field("bucket", &now);
            if bucket == TaskBucket::Inbox && patch.scheduled_date.is_none() {
                task.scheduled_date = None;
                task.touch_field("scheduledDate", &now);
            }
            changed = true;
        }
        if let Some(scheduled_date) = patch.scheduled_date {
            if let Some(ref d) = scheduled_date {
                parse_ymd(d)?;
            }
            task.scheduled_date = scheduled_date;
            task.touch_field("scheduledDate", &now);
            changed = true;
        }
        if let Some(due_time) = patch.due_time {
            task.due_time = due_time;
            task.touch_field("dueTime", &now);
            changed = true;
        }
        if let Some(priority) = patch.priority {
            task.priority = priority;
            task.touch_field("priority", &now);
            changed = true;
        }
        if let Some(tags) = patch.tags {
            task.tags = normalize_tags(tags);
            task.touch_field("tags", &now);
            changed = true;
        }
        if let Some(recurrence) = patch.recurrence {
            task.recurrence = recurrence;
            task.touch_field("recurrence", &now);
            changed = true;
        }
        if let Some(subtasks) = patch.subtasks {
            task.subtasks = subtasks;
            task.touch_field("subtasks", &now);
            changed = true;
        }
        if let Some(pinned) = patch.pinned_sticky {
            task.pinned_sticky = pinned;
            task.touch_field("pinnedSticky", &now);
            changed = true;
        }
        if let Some(focused_sec) = patch.focused_sec {
            task.focused_sec = focused_sec;
            task.touch_field("focusedSec", &now);
            changed = true;
        }
        if let Some(source_note_id) = patch.source_note_id {
            task.source_note_id = source_note_id;
            task.touch_field("sourceNoteId", &now);
            changed = true;
        }
        if let Some(sort_order) = patch.sort_order {
            task.sort_order = sort_order;
            task.touch_field("sortOrder", &now);
            changed = true;
        }

        if changed {
            task.updated_at = now;
            task.device_id = self.device_state.device_id.clone();
            self.persist_task(&task)?;
            self.active_tasks.insert(task.id.clone(), task.clone());
            self.rebuild_index();
        }
        Ok(task)
    }

    pub fn toggle_task_done(
        &mut self,
        id: &str,
        logical_today_override: Option<&str>,
    ) -> Result<ToggleDoneResult> {
        let mut task = self
            .active_tasks
            .get(id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("task {id}")))?;

        let now = now_utc_iso();
        let today = logical_today_override
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| logical_today(self.preferences.rollover_hour));

        let (spawned_next, should_close_sticky) = if task.status == TaskStatus::Done {
            task.status = TaskStatus::Todo;
            task.completed_at = None;
            task.touch_field("status", &now);
            task.touch_field("completedAt", &now);
            (None, false)
        } else {
            task.status = TaskStatus::Done;
            task.completed_at = Some(now.clone());
            task.pinned_sticky = false;
            task.touch_field("status", &now);
            task.touch_field("completedAt", &now);
            task.touch_field("pinnedSticky", &now);

            let spawned = if let Some(ref rule) = task.recurrence {
                let base = task.scheduled_date.as_deref().unwrap_or(&today);
                let next_date = next_occurrence_date(base, rule, &today)?;
                let already_exists = self.active_tasks.values().any(|t| {
                    t.deleted_at.is_none()
                        && t.status == TaskStatus::Todo
                        && t.title == task.title
                        && t.scheduled_date.as_deref() == Some(next_date.as_str())
                        && t.recurrence.as_ref() == Some(rule)
                });
                if already_exists {
                    None
                } else {
                    let reset_subtasks: Vec<Subtask> = task
                        .subtasks
                        .iter()
                        .map(|s| Subtask {
                            id: new_uuid_v7(),
                            title: s.title.clone(),
                            done: false,
                            sort_order: s.sort_order,
                            updated_at: now.clone(),
                        })
                        .collect();
                    let mut next_task = Task {
                        id: new_uuid_v7(),
                        title: task.title.clone(),
                        notes: task.notes.clone(),
                        status: TaskStatus::Todo,
                        bucket: TaskBucket::Scheduled,
                        scheduled_date: Some(next_date),
                        due_time: task.due_time.clone(),
                        priority: task.priority,
                        tags: task.tags.clone(),
                        recurrence: Some(rule.clone()),
                        subtasks: reset_subtasks,
                        pinned_sticky: false,
                        focused_sec: 0,
                        source_note_id: task.source_note_id.clone(),
                        sort_order: task.sort_order,
                        completed_at: None,
                        created_at: now.clone(),
                        updated_at: now.clone(),
                        deleted_at: None,
                        device_id: self.device_state.device_id.clone(),
                        field_updated_at: BTreeMap::new(),
                    };
                    next_task.stamp_all_fields(&now);
                    self.persist_task(&next_task)?;
                    self.active_tasks.insert(next_task.id.clone(), next_task.clone());
                    Some(next_task)
                }
            } else {
                None
            };
            (spawned, true)
        };

        task.updated_at = now;
        task.device_id = self.device_state.device_id.clone();
        self.persist_task(&task)?;
        self.active_tasks.insert(task.id.clone(), task.clone());
        self.rebuild_index();

        Ok(ToggleDoneResult {
            task,
            spawned_next,
            should_close_sticky,
        })
    }

    pub fn triage_task(
        &mut self,
        id: &str,
        action: TriageAction,
        target_date: Option<&str>,
        logical_today_override: Option<&str>,
    ) -> Result<Task> {
        let today = logical_today_override
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| logical_today(self.preferences.rollover_hour));

        let mut task = self
            .active_tasks
            .get(id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("task {id}")))?;
        let now = now_utc_iso();

        match action {
            TriageAction::Today => {
                task.bucket = TaskBucket::Scheduled;
                task.scheduled_date = Some(today);
                task.status = TaskStatus::Todo;
                task.touch_field("bucket", &now);
                task.touch_field("scheduledDate", &now);
                task.touch_field("status", &now);
            }
            TriageAction::Inbox => {
                task.bucket = TaskBucket::Inbox;
                task.scheduled_date = None;
                task.status = TaskStatus::Todo;
                task.touch_field("bucket", &now);
                task.touch_field("scheduledDate", &now);
                task.touch_field("status", &now);
            }
            TriageAction::Reschedule => {
                let date = target_date.ok_or_else(|| {
                    EdgeNoteError::InvalidInput(
                        "targetDate is required for reschedule triage action".to_string(),
                    )
                })?;
                parse_ymd(date)?;
                task.bucket = TaskBucket::Scheduled;
                task.scheduled_date = Some(date.to_string());
                task.status = TaskStatus::Todo;
                task.touch_field("bucket", &now);
                task.touch_field("scheduledDate", &now);
                task.touch_field("status", &now);
            }
            TriageAction::Drop => {
                task.status = TaskStatus::Dropped;
                task.pinned_sticky = false;
                task.touch_field("status", &now);
                task.touch_field("pinnedSticky", &now);
            }
        }

        task.updated_at = now;
        task.device_id = self.device_state.device_id.clone();
        self.persist_task(&task)?;
        self.active_tasks.insert(task.id.clone(), task.clone());
        self.rebuild_index();
        Ok(task)
    }

    pub fn reorder_tasks(&mut self, bucket: TaskBucket, ordered_ids: &[String]) -> Result<Vec<Task>> {
        let now = now_utc_iso();
        let mut updated = Vec::new();
        for (idx, id) in ordered_ids.iter().enumerate() {
            if let Some(mut task) = self.active_tasks.get(id).cloned() {
                if task.bucket == bucket && task.deleted_at.is_none() {
                    task.sort_order = idx as f64;
                    task.updated_at = now.clone();
                    task.device_id = self.device_state.device_id.clone();
                    task.touch_field("sortOrder", &now);
                    self.persist_task(&task)?;
                    self.active_tasks.insert(task.id.clone(), task.clone());
                    updated.push(task);
                }
            }
        }
        Ok(updated)
    }

    pub fn delete_task(&mut self, id: &str) -> Result<Task> {
        let mut task = self
            .active_tasks
            .get(id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("task {id}")))?;
        let now = now_utc_iso();
        task.deleted_at = Some(now.clone());
        task.pinned_sticky = false;
        task.updated_at = now.clone();
        task.device_id = self.device_state.device_id.clone();
        task.touch_field("deletedAt", &now);
        task.touch_field("pinnedSticky", &now);

        self.persist_task(&task)?;
        self.active_tasks.insert(task.id.clone(), task.clone());
        self.rebuild_index();
        Ok(task)
    }

    pub fn upsert_note(&mut self, input: UpsertNoteInput) -> Result<StickyNote> {
        let now = now_utc_iso();
        let existing_id = input.id.clone().filter(|s| !s.trim().is_empty());

        if let Some(id) = existing_id {
            if let Some(mut note) = self.notes.get(&id).cloned() {
                if input.pinned_sticky == Some(true)
                    && !note.pinned_sticky
                    && self.pinned_sticky_count() >= MAX_PINNED_STICKIES
                {
                    return Err(EdgeNoteError::StickyCapReached(MAX_PINNED_STICKIES));
                }
                if let Some(title) = input.title {
                    note.title = title;
                    note.touch_field("title", &now);
                }
                if let Some(body) = input.body {
                    note.body = body;
                    note.touch_field("body", &now);
                }
                if let Some(tags) = input.tags {
                    note.tags = normalize_tags(tags);
                    note.touch_field("tags", &now);
                }
                if let Some(color_tone) = input.color_tone {
                    note.color_tone = color_tone;
                    note.touch_field("colorTone", &now);
                }
                if let Some(pinned_in_list) = input.pinned_in_list {
                    note.pinned_in_list = pinned_in_list;
                    note.touch_field("pinnedInList", &now);
                }
                if let Some(pinned_sticky) = input.pinned_sticky {
                    note.pinned_sticky = pinned_sticky;
                    note.touch_field("pinnedSticky", &now);
                }
                if let Some(archived) = input.archived {
                    note.archived = archived;
                    if archived && note.pinned_sticky {
                        note.pinned_sticky = false;
                        note.touch_field("pinnedSticky", &now);
                    }
                    note.touch_field("archived", &now);
                }
                if let Some(attachments) = input.attachments {
                    note.attachments = attachments;
                    note.touch_field("attachments", &now);
                }
                for a in extract_asset_refs_from_body(&note.body) {
                    if !note.attachments.contains(&a) {
                        note.attachments.push(a);
                        note.touch_field("attachments", &now);
                    }
                }
                note.updated_at = now;
                note.device_id = self.device_state.device_id.clone();
                self.persist_note(&note)?;
                self.notes.insert(note.id.clone(), note.clone());
                self.rebuild_index();
                return Ok(note);
            }
        }

        if input.pinned_sticky == Some(true) && self.pinned_sticky_count() >= MAX_PINNED_STICKIES {
            return Err(EdgeNoteError::StickyCapReached(MAX_PINNED_STICKIES));
        }

        let body = input.body.unwrap_or_default();
        let mut attachments = input.attachments.unwrap_or_default();
        for a in extract_asset_refs_from_body(&body) {
            if !attachments.contains(&a) {
                attachments.push(a);
            }
        }
        let mut note = StickyNote {
            id: input.id.filter(|s| !s.trim().is_empty()).unwrap_or_else(new_uuid_v7),
            title: input.title.unwrap_or_default(),
            body,
            tags: normalize_tags(input.tags.unwrap_or_default()),
            color_tone: input.color_tone.unwrap_or(NoteColorTone::Paper),
            pinned_in_list: input.pinned_in_list.unwrap_or(false),
            pinned_sticky: input.pinned_sticky.unwrap_or(false),
            archived: input.archived.unwrap_or(false),
            attachments,
            created_at: now.clone(),
            updated_at: now.clone(),
            deleted_at: None,
            device_id: self.device_state.device_id.clone(),
            field_updated_at: BTreeMap::new(),
        };
        note.stamp_all_fields(&now);

        self.persist_note(&note)?;
        self.notes.insert(note.id.clone(), note.clone());
        self.rebuild_index();
        Ok(note)
    }

    pub fn delete_note(&mut self, id: &str) -> Result<StickyNote> {
        let mut note = self
            .notes
            .get(id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("note {id}")))?;
        let now = now_utc_iso();
        note.deleted_at = Some(now.clone());
        note.pinned_sticky = false;
        note.updated_at = now.clone();
        note.device_id = self.device_state.device_id.clone();
        note.touch_field("deletedAt", &now);
        note.touch_field("pinnedSticky", &now);

        self.persist_note(&note)?;
        self.notes.insert(note.id.clone(), note.clone());
        self.rebuild_index();
        Ok(note)
    }

    fn attach_saved_asset(&mut self, note_id: &str, saved: SavedAssetResult) -> Result<SavedAssetResult> {
        let mut note = self
            .notes
            .get(note_id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("note {note_id}")))?;
        if !note.attachments.contains(&saved.filename) {
            let now = now_utc_iso();
            note.attachments.push(saved.filename.clone());
            note.updated_at = now.clone();
            note.device_id = self.device_state.device_id.clone();
            note.touch_field("attachments", &now);
            self.persist_note(&note)?;
            self.notes.insert(note.id.clone(), note);
        }
        Ok(saved)
    }

    pub fn save_note_image_bytes(&mut self, note_id: &str, bytes: &[u8]) -> Result<SavedAssetResult> {
        if !self.notes.contains_key(note_id) {
            return Err(EdgeNoteError::NotFound(format!("note {note_id}")));
        }
        let saved = store_image_bytes(
            &self.sync_root.join("assets"),
            bytes,
            &self.device_state.device_id,
        )?;
        self.attach_saved_asset(note_id, saved)
    }

    pub fn save_note_rgba_bytes(
        &mut self,
        note_id: &str,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<SavedAssetResult> {
        if !self.notes.contains_key(note_id) {
            return Err(EdgeNoteError::NotFound(format!("note {note_id}")));
        }
        let saved = store_rgba_bytes(
            &self.sync_root.join("assets"),
            width,
            height,
            rgba,
            &self.device_state.device_id,
        )?;
        self.attach_saved_asset(note_id, saved)
    }

    pub fn convert_note_line_to_task(
        &mut self,
        note_id: &str,
        line_text: &str,
        target_bucket: TaskBucket,
        scheduled_date: Option<&str>,
    ) -> Result<ConvertNoteLineResult> {
        let mut note = self
            .notes
            .get(note_id)
            .cloned()
            .ok_or_else(|| EdgeNoteError::NotFound(format!("note {note_id}")))?;
        let cleaned = strip_note_line_prefix(line_text);
        if cleaned.is_empty() {
            return Err(EdgeNoteError::InvalidInput("note line text cannot be empty".to_string()));
        }

        let resolved_date = match target_bucket {
            TaskBucket::Inbox => None,
            TaskBucket::Scheduled => Some(
                scheduled_date
                    .map(str::to_string)
                    .unwrap_or_else(|| logical_today(self.preferences.rollover_hour)),
            ),
        };

        let task = self.create_task(CreateTaskInput {
            title: cleaned.clone(),
            notes: None,
            bucket: Some(target_bucket),
            scheduled_date: resolved_date,
            due_time: None,
            priority: Some(TaskPriority::Normal),
            tags: Some(note.tags.clone()),
            recurrence: None,
            subtasks: None,
            source_note_id: Some(note_id.to_string()),
        })?;

        // Mark the matching line in the note body with `↗ ` to avoid duplicate conversion.
        let mut marked = false;
        let updated_lines: Vec<String> = note
            .body
            .lines()
            .map(|line| {
                if !marked && !line.trim_start().starts_with('↗') && strip_note_line_prefix(line) == cleaned {
                    marked = true;
                    format!("↗ {line}")
                } else {
                    line.to_string()
                }
            })
            .collect();
        if marked {
            let now = now_utc_iso();
            note.body = updated_lines.join("\n");
            note.updated_at = now.clone();
            note.device_id = self.device_state.device_id.clone();
            note.touch_field("body", &now);
            self.persist_note(&note)?;
            self.notes.insert(note.id.clone(), note.clone());
            self.rebuild_index();
        }

        Ok(ConvertNoteLineResult { note, task })
    }

    pub fn update_ear_position(
        &mut self,
        dock_edge: DockEdge,
        y_ratio: f64,
    ) -> Result<LocalDeviceState> {
        self.device_state.dock_edge = dock_edge;
        self.device_state.ear_tab_y_ratio = clamp_ear_tab_y_ratio(y_ratio);
        self.persist_device_state()?;
        Ok(self.device_state.clone())
    }

    /// Toggles `pinned_sticky` on a task or note while enforcing the soft cap
    /// of 3 simultaneously pinned stickies across both entity kinds.
    pub fn toggle_sticky_state(&mut self, kind: StickyKind, id: &str) -> Result<ToggleStickyResult> {
        let now = now_utc_iso();
        match kind {
            StickyKind::Task => {
                let mut task = self
                    .active_tasks
                    .get(id)
                    .cloned()
                    .ok_or_else(|| EdgeNoteError::NotFound(format!("task {id}")))?;
                let target = !task.pinned_sticky;
                if target && self.pinned_sticky_count() >= MAX_PINNED_STICKIES {
                    return Err(EdgeNoteError::StickyCapReached(MAX_PINNED_STICKIES));
                }
                task.pinned_sticky = target;
                task.updated_at = now.clone();
                task.device_id = self.device_state.device_id.clone();
                task.touch_field("pinnedSticky", &now);
                self.persist_task(&task)?;
                self.active_tasks.insert(task.id.clone(), task);
                Ok(ToggleStickyResult {
                    kind,
                    id: id.to_string(),
                    pinned_sticky: target,
                    active_pinned_count: self.pinned_sticky_count(),
                })
            }
            StickyKind::Note => {
                let mut note = self
                    .notes
                    .get(id)
                    .cloned()
                    .ok_or_else(|| EdgeNoteError::NotFound(format!("note {id}")))?;
                let target = !note.pinned_sticky;
                if target && self.pinned_sticky_count() >= MAX_PINNED_STICKIES {
                    return Err(EdgeNoteError::StickyCapReached(MAX_PINNED_STICKIES));
                }
                note.pinned_sticky = target;
                note.updated_at = now.clone();
                note.device_id = self.device_state.device_id.clone();
                note.touch_field("pinnedSticky", &now);
                self.persist_note(&note)?;
                self.notes.insert(note.id.clone(), note);
                Ok(ToggleStickyResult {
                    kind,
                    id: id.to_string(),
                    pinned_sticky: target,
                    active_pinned_count: self.pinned_sticky_count(),
                })
            }
        }
    }

    pub fn generate_report(
        &self,
        start_date: &str,
        end_date: &str,
        format: ReportFormat,
    ) -> Result<String> {
        let all_tasks: Vec<Task> = self
            .active_tasks
            .values()
            .chain(self.archived_tasks.values())
            .cloned()
            .collect();
        build_report(&all_tasks, start_date, end_date, format)
    }

    pub fn configure_sync(&mut self, config: SyncConfigInput) -> Result<LocalDeviceState> {
        match config.backend {
            SyncBackend::LocalOnly => {
                self.device_state.sync_backend = SyncBackend::LocalOnly;
                self.device_state.sync_folder_path = None;
                self.sync_root = self.default_sync_root.clone();
                Self::ensure_sync_layout(&self.sync_root, &self.device_state.device_id)?;
                self.persist_device_state()?;
                let _ = self.absorb_conflicts_and_reload()?;
            }
            SyncBackend::Folder => {
                let raw_path = config
                    .folder_path
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        EdgeNoteError::InvalidInput("folderPath is required for folder sync".to_string())
                    })?;
                let target_root = PathBuf::from(&raw_path);
                Self::ensure_sync_layout(&target_root, &self.device_state.device_id)?;

                // Merge current local entities into the newly chosen folder to avoid hiding user data.
                self.merge_memory_into_dir(&target_root)?;

                self.device_state.sync_backend = SyncBackend::Folder;
                self.device_state.sync_folder_path = Some(raw_path);
                self.sync_root = target_root;
                self.persist_device_state()?;
                let _ = self.absorb_conflicts_and_reload()?;
            }
            SyncBackend::Webdav => {
                let url = config
                    .webdav_url
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        EdgeNoteError::InvalidInput("webdavUrl is required for WebDAV sync".to_string())
                    })?;
                let parsed = reqwest::Url::parse(url.trim())
                    .map_err(|e| EdgeNoteError::InvalidInput(format!("invalid WebDAV URL: {e}")))?;
                if !matches!(parsed.scheme(), "http" | "https") {
                    return Err(EdgeNoteError::InvalidInput(
                        "WebDAV URL must use http:// or https://".to_string(),
                    ));
                }
                // Password is intentionally NOT stored in `device_state.json`.
                self.device_state.sync_backend = SyncBackend::Webdav;
                self.device_state.webdav_url = Some(url.trim().to_string());
                self.device_state.webdav_username = config.webdav_username.filter(|s| !s.trim().is_empty());
                self.persist_device_state()?;
            }
        }
        Ok(self.device_state.clone())
    }

    fn merge_memory_into_dir(&self, target_root: &Path) -> Result<()> {
        let dev = &self.device_state.device_id;

        let prefs_target = target_root.join("preferences.json");
        let merged_prefs = if prefs_target.is_file() {
            match fs::read_to_string(&prefs_target)
                .ok()
                .and_then(|s| serde_json::from_str::<SyncedPreferences>(&s).ok())
            {
                Some(existing) => merge_preferences(&existing, &self.preferences),
                None => self.preferences.clone(),
            }
        } else {
            self.preferences.clone()
        };
        atomic_write_json(&prefs_target, &merged_prefs, dev)?;

        for task in self.active_tasks.values() {
            let p = target_root
                .join("tasks")
                .join("active")
                .join(format!("{}.json", task.id));
            let merged = if p.is_file() {
                match fs::read_to_string(&p)
                    .ok()
                    .and_then(|s| serde_json::from_str::<Task>(&s).ok())
                {
                    Some(existing) => merge_task(&existing, task),
                    None => task.clone(),
                }
            } else {
                task.clone()
            };
            atomic_write_json(&p, &merged, dev)?;
        }

        for note in self.notes.values() {
            let p = target_root.join("notes").join(format!("{}.json", note.id));
            let merged = if p.is_file() {
                match fs::read_to_string(&p)
                    .ok()
                    .and_then(|s| serde_json::from_str::<StickyNote>(&s).ok())
                {
                    Some(existing) => merge_note(&existing, note),
                    None => note.clone(),
                }
            } else {
                note.clone()
            };
            atomic_write_json(&p, &merged, dev)?;
        }

        let src_assets = self.sync_root.join("assets");
        let dst_assets = target_root.join("assets");
        if src_assets.is_dir() && src_assets != dst_assets {
            fs::create_dir_all(&dst_assets)?;
            for entry in fs::read_dir(&src_assets)? {
                let entry = entry?;
                let path = entry.path();
                if path.is_file() {
                    if let Some(name) = path.file_name() {
                        let dst = dst_assets.join(name);
                        if !dst.exists() {
                            let bytes = fs::read(&path)?;
                            atomic_write_bytes(&dst, &bytes, dev)?;
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// Runs a synchronous maintenance/sync pass: absorbs cloud conflict copies,
    /// reloads from disk, compacts 30-day archives, and executes 24h-cooldown GC.
    /// For `SyncBackend::Webdav`, call `trigger_sync_now_webdav` from an async context.
    pub fn trigger_sync_now(&mut self) -> Result<SyncReport> {
        self.sync_status.state = SyncState::Syncing;
        self.sync_status.message = None;

        let conflicts_absorbed = match self.absorb_conflicts_and_reload() {
            Ok(c) => c,
            Err(e) => {
                self.sync_status.state = SyncState::Error;
                self.sync_status.message = Some(e.to_string());
                return Err(e);
            }
        };
        let archived = self.compact_archive_at(Utc::now())?;
        let assets_gc_removed = self.maybe_run_orphan_gc(false)?;
        let finished_at = now_utc_iso();

        self.sync_status = SyncStatus {
            state: SyncState::Idle,
            last_synced_at: Some(finished_at.clone()),
            message: if self.device_state.sync_backend == SyncBackend::Webdav {
                Some("use async trigger_sync_now_webdav for remote WebDAV transfer".to_string())
            } else {
                None
            },
        };

        Ok(SyncReport {
            backend: self.device_state.sync_backend,
            pulled: 0,
            pushed: 0,
            merged: conflicts_absorbed,
            conflicts_absorbed,
            archived,
            assets_gc_removed,
            errors: Vec::new(),
            finished_at,
        })
    }

    /// Executes an async incremental WebDAV sync using the OS-keychain password
    /// supplied by the host, then reloads disk state, compacts archives, and runs GC.
    pub async fn trigger_sync_now_webdav(&mut self, password: Option<String>) -> Result<SyncReport> {
        let Some(url) = self.device_state.webdav_url.clone() else {
            return Err(EdgeNoteError::InvalidInput("WebDAV URL is not configured".to_string()));
        };
        self.sync_status.state = SyncState::Syncing;
        self.sync_status.message = None;

        let conflicts_absorbed = self.absorb_conflicts_and_reload()?;
        let client = WebDavClient::new(WebDavConfig {
            base_url: url,
            username: self.device_state.webdav_username.clone(),
            password,
            timeout_secs: 30,
        })?;

        let mut report = match client
            .sync_workspace(
                &self.sync_root,
                &self.device_state.device_id,
                &mut self.etag_cache,
            )
            .await
        {
            Ok(r) => r,
            Err(e) => {
                self.sync_status.state = SyncState::Error;
                self.sync_status.message = Some(e.to_string());
                return Err(e);
            }
        };

        self.persist_etag_cache()?;
        self.reload_from_disk()?;
        report.conflicts_absorbed = conflicts_absorbed;
        report.archived = self.compact_archive_at(Utc::now())?;
        report.assets_gc_removed = self.maybe_run_orphan_gc(false)?;
        report.finished_at = now_utc_iso();

        self.sync_status = SyncStatus {
            state: if report.errors.is_empty() {
                SyncState::Idle
            } else {
                SyncState::Error
            },
            last_synced_at: Some(report.finished_at.clone()),
            message: if report.errors.is_empty() {
                None
            } else {
                Some(report.errors.join("; "))
            },
        };
        Ok(report)
    }

    pub fn export_full_archive(&self, file_path: impl AsRef<Path>) -> Result<BackupSummary> {
        zip_export(&self.sync_root, file_path.as_ref())
    }

    pub fn import_full_archive(&mut self, file_path: impl AsRef<Path>) -> Result<BackupSummary> {
        let summary = zip_import(
            file_path.as_ref(),
            &self.sync_root,
            &self.device_state.device_id,
        )?;
        self.reload_from_disk()?;
        Ok(summary)
    }

    pub fn update_preferences(
        &mut self,
        patch: UpdatePreferencesPatch,
    ) -> Result<SyncedPreferences> {
        let now = now_utc_iso();
        let mut changed = false;

        if let Some(theme_preset) = patch.theme_preset {
            self.preferences.theme_preset = theme_preset;
            self.preferences.touch_field("themePreset", &now);
            changed = true;
        }
        if let Some(theme_mode) = patch.theme_mode {
            self.preferences.theme_mode = theme_mode;
            self.preferences.touch_field("themeMode", &now);
            changed = true;
        }
        if let Some(rollover_hour) = patch.rollover_hour {
            self.preferences.rollover_hour = rollover_hour.min(23);
            self.preferences.touch_field("rolloverHour", &now);
            changed = true;
        }
        if let Some(sound_enabled) = patch.sound_enabled {
            self.preferences.sound_enabled = sound_enabled;
            self.preferences.touch_field("soundEnabled", &now);
            changed = true;
        }
        if let Some(report_format) = patch.report_format {
            self.preferences.report_format = report_format;
            self.preferences.touch_field("reportFormat", &now);
            changed = true;
        }

        if changed {
            self.preferences.updated_at = now;
            self.preferences.device_id = self.device_state.device_id.clone();
            self.persist_preferences()?;
        }
        Ok(self.preferences.clone())
    }

    pub fn update_local_device_state(
        &mut self,
        patch: UpdateLocalDeviceStatePatch,
    ) -> Result<LocalDeviceState> {
        if let Some(backend) = patch.sync_backend {
            self.device_state.sync_backend = backend;
        }
        if let Some(folder) = patch.sync_folder_path {
            self.device_state.sync_folder_path = folder;
        }
        if let Some(url) = patch.webdav_url {
            self.device_state.webdav_url = url;
        }
        if let Some(username) = patch.webdav_username {
            self.device_state.webdav_username = username;
        }
        if let Some(dock_edge) = patch.dock_edge {
            self.device_state.dock_edge = dock_edge;
        }
        if let Some(ratio) = patch.ear_tab_y_ratio {
            self.device_state.ear_tab_y_ratio = clamp_ear_tab_y_ratio(ratio);
        }
        if let Some(hover) = patch.hover_to_open {
            self.device_state.hover_to_open = hover;
        }
        if let Some(autostart) = patch.autostart_enabled {
            self.device_state.autostart_enabled = autostart;
        }
        if let Some(shortcut) = patch.global_shortcut {
            if !shortcut.trim().is_empty() {
                self.device_state.global_shortcut = shortcut.trim().to_string();
            }
        }
        if let Some(onboarding_done) = patch.onboarding_done {
            self.device_state.onboarding_done = onboarding_done;
        }
        if let Some(bounds) = patch.sticky_window_bounds {
            self.device_state.sticky_window_bounds = bounds;
        }
        self.persist_device_state()?;
        Ok(self.device_state.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{RecurrenceFreq, RecurrenceRule};

    fn open_temp_engine() -> (tempfile::TempDir, tempfile::TempDir, EdgeNoteEngine) {
        let sync_dir = tempfile::tempdir().unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        let engine = EdgeNoteEngine::open(sync_dir.path(), data_dir.path()).unwrap();
        (sync_dir, data_dir, engine)
    }

    #[test]
    fn seeds_three_starter_tasks_once_and_isolates_device_state() {
        let (sync_dir, data_dir, mut engine) = open_temp_engine();
        let snap = engine.get_workspace_snapshot(None);
        assert_eq!(snap.today_tasks.len(), 3);
        assert!(!sync_dir.path().join("device_state.json").exists());
        assert!(data_dir.path().join("device_state.json").exists());

        // Delete all 3 starter tasks and reopen; must NOT re-seed.
        let ids: Vec<String> = snap.today_tasks.iter().map(|t| t.id.clone()).collect();
        for id in ids {
            engine.delete_task(&id).unwrap();
        }
        drop(engine);

        let reopened = EdgeNoteEngine::open(sync_dir.path(), data_dir.path()).unwrap();
        assert_eq!(reopened.get_workspace_snapshot(None).today_tasks.len(), 0);
    }

    #[test]
    fn enforces_soft_cap_of_three_pinned_stickies() {
        let (_s, _d, mut engine) = open_temp_engine();
        let t1 = engine.create_task(CreateTaskInput { title: "1".into(), ..Default::default() }).unwrap();
        let t2 = engine.create_task(CreateTaskInput { title: "2".into(), ..Default::default() }).unwrap();
        let n1 = engine.upsert_note(UpsertNoteInput { title: Some("n1".into()), ..Default::default() }).unwrap();
        let n2 = engine.upsert_note(UpsertNoteInput { title: Some("n2".into()), ..Default::default() }).unwrap();

        assert!(engine.toggle_sticky_state(StickyKind::Task, &t1.id).unwrap().pinned_sticky);
        assert!(engine.toggle_sticky_state(StickyKind::Task, &t2.id).unwrap().pinned_sticky);
        assert!(engine.toggle_sticky_state(StickyKind::Note, &n1.id).unwrap().pinned_sticky);
        assert_eq!(engine.pinned_sticky_count(), 3);

        let err = engine.toggle_sticky_state(StickyKind::Note, &n2.id).unwrap_err();
        assert!(matches!(err, EdgeNoteError::StickyCapReached(3)));

        // Unpinning one frees a slot.
        assert!(!engine.toggle_sticky_state(StickyKind::Task, &t1.id).unwrap().pinned_sticky);
        assert!(engine.toggle_sticky_state(StickyKind::Note, &n2.id).unwrap().pinned_sticky);
    }

    #[test]
    fn toggle_done_spawns_next_recurring_and_resets_subtasks() {
        let (_s, _d, mut engine) = open_temp_engine();
        let task = engine
            .create_task(CreateTaskInput {
                title: "信用卡还款".to_string(),
                bucket: Some(TaskBucket::Scheduled),
                scheduled_date: Some("2026-01-31".to_string()),
                recurrence: Some(RecurrenceRule {
                    freq: RecurrenceFreq::Monthly,
                    weekdays: None,
                    day_of_month: Some(31),
                }),
                subtasks: Some(vec![crate::model::SubtaskDraft {
                    id: None,
                    title: "核对账单".to_string(),
                    done: true,
                    sort_order: Some(0.0),
                }]),
                ..Default::default()
            })
            .unwrap();
        engine.toggle_sticky_state(StickyKind::Task, &task.id).unwrap();

        let res = engine.toggle_task_done(&task.id, Some("2026-01-31")).unwrap();
        assert_eq!(res.task.status, TaskStatus::Done);
        assert!(res.should_close_sticky);
        assert!(!res.task.pinned_sticky);

        let next = res.spawned_next.expect("should spawn next month occurrence");
        assert_eq!(next.scheduled_date.as_deref(), Some("2026-02-28"));
        assert_eq!(next.status, TaskStatus::Todo);
        assert!(!next.subtasks[0].done);
    }

    #[test]
    fn search_and_tag_index_and_note_line_conversion() {
        let (_s, _d, mut engine) = open_temp_engine();
        let note = engine
            .upsert_note(UpsertNoteInput {
                title: Some("周会记录".to_string()),
                body: Some("- [ ] 跟进客户端打包签名\n普通记录".to_string()),
                tags: Some(vec!["会议".to_string()]),
                ..Default::default()
            })
            .unwrap();

        let conv = engine
            .convert_note_line_to_task(
                &note.id,
                "- [ ] 跟进客户端打包签名",
                TaskBucket::Scheduled,
                Some("2026-12-26"),
            )
            .unwrap();
        assert_eq!(conv.task.title, "跟进客户端打包签名");
        assert_eq!(conv.task.source_note_id.as_deref(), Some(note.id.as_str()));
        assert!(conv.note.body.starts_with("↗ - [ ] 跟进客户端打包签名"));

        let res = engine.search_workspace("打包签名", Some("#会议"), false);
        assert_eq!(res.tasks.len(), 1);
        assert_eq!(res.notes.len(), 1);
        assert!(res.matched_tags.contains(&"会议".to_string()));
    }

    #[test]
    fn compacts_old_completed_tasks_into_monthly_archive() {
        let (sync_dir, data_dir, mut engine) = open_temp_engine();
        let mut old_task = engine
            .create_task(CreateTaskInput {
                title: "Old Done".to_string(),
                bucket: Some(TaskBucket::Scheduled),
                scheduled_date: Some("2026-10-01".to_string()),
                ..Default::default()
            })
            .unwrap();
        old_task.status = TaskStatus::Done;
        old_task.completed_at = Some("2026-10-01T12:00:00.000Z".to_string());
        old_task.updated_at = "2026-10-01T12:00:00.000Z".to_string();
        engine.persist_task(&old_task).unwrap();
        engine.active_tasks.insert(old_task.id.clone(), old_task.clone());

        let now = parse_iso_utc("2026-12-26T00:00:00.000Z").unwrap();
        let archived = engine.compact_archive_at(now).unwrap();
        assert_eq!(archived, 1);
        assert!(!sync_dir.path().join("tasks/active").join(format!("{}.json", old_task.id)).exists());
        assert!(sync_dir.path().join("tasks/archive/2026-10.json").exists());

        // Archived task still appears in calendar and archive search.
        let cal = engine.get_calendar_month(2026, 10);
        assert_eq!(cal.total_done, 1);
        assert_eq!(engine.search_workspace("Old Done", None, false).tasks.len(), 0);
        assert_eq!(engine.search_workspace("Old Done", None, true).tasks.len(), 1);

        // Reload confirms persistence.
        drop(engine);
        let reopened = EdgeNoteEngine::open(sync_dir.path(), data_dir.path()).unwrap();
        assert_eq!(reopened.search_workspace("Old Done", None, true).tasks.len(), 1);
    }

    #[test]
    fn triage_reorder_and_ear_position_clamp() {
        let (_s, _d, mut engine) = open_temp_engine();
        let t1 = engine
            .create_task(CreateTaskInput {
                title: "Yesterday 1".to_string(),
                bucket: Some(TaskBucket::Scheduled),
                scheduled_date: Some("2026-12-25".to_string()),
                ..Default::default()
            })
            .unwrap();
        let snap = engine.get_workspace_snapshot(Some("2026-12-26"));
        assert_eq!(snap.triage_tasks.len(), 1);

        engine
            .triage_task(&t1.id, TriageAction::Today, None, Some("2026-12-26"))
            .unwrap();
        let snap2 = engine.get_workspace_snapshot(Some("2026-12-26"));
        assert_eq!(snap2.triage_tasks.len(), 0);
        assert!(snap2.today_tasks.iter().any(|t| t.id == t1.id));

        engine
            .triage_task(&t1.id, TriageAction::Reschedule, Some("2026-12-30"), Some("2026-12-26"))
            .unwrap();
        assert_eq!(engine.get_task(&t1.id).unwrap().scheduled_date.as_deref(), Some("2026-12-30"));

        let t2 = engine
            .create_task(CreateTaskInput {
                title: "Inbox A".to_string(),
                bucket: Some(TaskBucket::Inbox),
                ..Default::default()
            })
            .unwrap();
        let t3 = engine
            .create_task(CreateTaskInput {
                title: "Inbox B".to_string(),
                bucket: Some(TaskBucket::Inbox),
                ..Default::default()
            })
            .unwrap();
        engine
            .reorder_tasks(TaskBucket::Inbox, &[t3.id.clone(), t2.id.clone()])
            .unwrap();
        let snap3 = engine.get_workspace_snapshot(Some("2026-12-26"));
        assert_eq!(snap3.inbox_tasks[0].id, t3.id);

        let dev = engine.update_ear_position(DockEdge::Left, 0.99).unwrap();
        assert_eq!(dev.dock_edge, DockEdge::Left);
        assert!((dev.ear_tab_y_ratio - 0.88).abs() < f64::EPSILON);
    }

    #[test]
    fn configure_folder_sync_and_atomic_reload_round_trip() {
        let (_s, _d, mut engine) = open_temp_engine();
        let cloud_dir = tempfile::tempdir().unwrap();
        engine
            .create_task(CreateTaskInput {
                title: "Carry over".to_string(),
                ..Default::default()
            })
            .unwrap();
        engine
            .configure_sync(SyncConfigInput {
                backend: SyncBackend::Folder,
                folder_path: Some(cloud_dir.path().to_string_lossy().to_string()),
                ..Default::default()
            })
            .unwrap();

        assert_eq!(engine.sync_root(), cloud_dir.path());
        assert_eq!(engine.search_workspace("Carry over", None, false).tasks.len(), 1);
        let report = engine.trigger_sync_now().unwrap();
        assert_eq!(report.backend, SyncBackend::Folder);
    }

    #[test]
    fn save_note_image_attaches_and_deduplicates() {
        let (_s, _d, mut engine) = open_temp_engine();
        let note = engine
            .upsert_note(UpsertNoteInput {
                title: Some("Screenshot".to_string()),
                ..Default::default()
            })
            .unwrap();

        let mut img = image::RgbaImage::new(8, 8);
        for px in img.pixels_mut() {
            *px = image::Rgba([100, 180, 220, 255]);
        }
        let mut cursor = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut cursor, image::ImageFormat::Png)
            .unwrap();
        let png = cursor.into_inner();

        let first = engine.save_note_image_bytes(&note.id, &png).unwrap();
        assert!(!first.deduplicated);
        let second = engine.save_note_image_bytes(&note.id, &png).unwrap();
        assert!(second.deduplicated);
        assert_eq!(
            engine.get_note(&note.id).unwrap().attachments,
            vec![first.filename]
        );
    }

    #[test]
    fn webdav_config_never_persists_password_to_disk() {
        let (_s, data_dir, mut engine) = open_temp_engine();
        engine
            .configure_sync(SyncConfigInput {
                backend: SyncBackend::Webdav,
                webdav_url: Some("https://dav.example.com/edgenote".to_string()),
                webdav_username: Some("alice".to_string()),
                webdav_password: Some("super-secret-password".to_string()),
                ..Default::default()
            })
            .unwrap();

        let raw = fs::read_to_string(data_dir.path().join(DEVICE_STATE_FILENAME)).unwrap();
        assert!(raw.contains("alice"));
        assert!(!raw.contains("super-secret-password"));
    }
}
