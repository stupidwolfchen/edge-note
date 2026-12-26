//! Field-level Last-Write-Wins (LWW) merger, subtask union merge, deterministic
//! deviceId tie-breaking, and cloud-drive conflict copy detection/absorption.

use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::assets::extract_asset_refs_from_body;
use crate::model::{Result, StickyNote, Subtask, SyncedPreferences, Task};

/// Compares two `(timestamp, device_id)` stamps deterministically.
/// Higher timestamp wins; exact timestamp ties break by lexicographical `device_id`.
pub fn compare_stamp(ts_a: &str, dev_a: &str, ts_b: &str, dev_b: &str) -> Ordering {
    match ts_a.cmp(ts_b) {
        Ordering::Equal => dev_a.cmp(dev_b),
        ord => ord,
    }
}

fn field_ts<'a>(map: &'a BTreeMap<String, String>, field: &str, fallback: &'a str) -> &'a str {
    map.get(field).map(String::as_str).unwrap_or(fallback)
}

macro_rules! lww_pick {
    ($local:expr, $remote:expr, $merged_ts:expr, $field_key:literal, $prop:ident) => {{
        let l_ts = field_ts(&$local.field_updated_at, $field_key, &$local.updated_at);
        let r_ts = field_ts(&$remote.field_updated_at, $field_key, &$remote.updated_at);
        let remote_wins =
            compare_stamp(r_ts, &$remote.device_id, l_ts, &$local.device_id) == Ordering::Greater;
        let winner_ts = if remote_wins { r_ts } else { l_ts };
        $merged_ts.insert($field_key.to_string(), winner_ts.to_string());
        if remote_wins {
            $remote.$prop.clone()
        } else {
            $local.$prop.clone()
        }
    }};
}

/// Merges two versions of the same `Task` using field-level LWW for scalar fields
/// and union-by-`id` merge for `subtasks`.
pub fn merge_task(local: &Task, remote: &Task) -> Task {
    let mut merged_ts = BTreeMap::new();

    let title = lww_pick!(local, remote, merged_ts, "title", title);
    let notes = lww_pick!(local, remote, merged_ts, "notes", notes);
    let status = lww_pick!(local, remote, merged_ts, "status", status);
    let bucket = lww_pick!(local, remote, merged_ts, "bucket", bucket);
    let scheduled_date = lww_pick!(local, remote, merged_ts, "scheduledDate", scheduled_date);
    let due_time = lww_pick!(local, remote, merged_ts, "dueTime", due_time);
    let priority = lww_pick!(local, remote, merged_ts, "priority", priority);
    let tags = lww_pick!(local, remote, merged_ts, "tags", tags);
    let recurrence = lww_pick!(local, remote, merged_ts, "recurrence", recurrence);
    let pinned_sticky = lww_pick!(local, remote, merged_ts, "pinnedSticky", pinned_sticky);
    let focused_sec = lww_pick!(local, remote, merged_ts, "focusedSec", focused_sec);
    let source_note_id = lww_pick!(local, remote, merged_ts, "sourceNoteId", source_note_id);
    let sort_order = lww_pick!(local, remote, merged_ts, "sortOrder", sort_order);
    let completed_at = lww_pick!(local, remote, merged_ts, "completedAt", completed_at);
    let deleted_at = lww_pick!(local, remote, merged_ts, "deletedAt", deleted_at);

    // Union subtasks by `subtask.id`, breaking per-subtask ties deterministically.
    let mut sub_map: BTreeMap<String, (Subtask, String)> = BTreeMap::new();
    for s in &local.subtasks {
        sub_map.insert(s.id.clone(), (s.clone(), local.device_id.clone()));
    }
    for rs in &remote.subtasks {
        match sub_map.get(&rs.id) {
            Some((ls, l_dev)) => {
                if compare_stamp(&rs.updated_at, &remote.device_id, &ls.updated_at, l_dev)
                    == Ordering::Greater
                {
                    sub_map.insert(rs.id.clone(), (rs.clone(), remote.device_id.clone()));
                }
            }
            None => {
                sub_map.insert(rs.id.clone(), (rs.clone(), remote.device_id.clone()));
            }
        }
    }
    let mut subtasks: Vec<Subtask> = sub_map.into_values().map(|(s, _)| s).collect();
    subtasks.sort_by(|a, b| {
        a.sort_order
            .partial_cmp(&b.sort_order)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.id.cmp(&b.id))
    });

    let l_sub_ts = field_ts(&local.field_updated_at, "subtasks", &local.updated_at);
    let r_sub_ts = field_ts(&remote.field_updated_at, "subtasks", &remote.updated_at);
    let mut max_sub_ts = if compare_stamp(r_sub_ts, &remote.device_id, l_sub_ts, &local.device_id)
        == Ordering::Greater
    {
        r_sub_ts.to_string()
    } else {
        l_sub_ts.to_string()
    };
    for s in &subtasks {
        if s.updated_at > max_sub_ts {
            max_sub_ts = s.updated_at.clone();
        }
    }
    merged_ts.insert("subtasks".to_string(), max_sub_ts);

    let created_at = if local.created_at <= remote.created_at {
        local.created_at.clone()
    } else {
        remote.created_at.clone()
    };

    let remote_entity_newer = compare_stamp(
        &remote.updated_at,
        &remote.device_id,
        &local.updated_at,
        &local.device_id,
    ) == Ordering::Greater;
    let mut updated_at = if remote_entity_newer {
        remote.updated_at.clone()
    } else {
        local.updated_at.clone()
    };
    for ts in merged_ts.values() {
        if ts.as_str() > updated_at.as_str() {
            updated_at = ts.clone();
        }
    }
    let device_id = if remote_entity_newer {
        remote.device_id.clone()
    } else {
        local.device_id.clone()
    };

    Task {
        id: local.id.clone(),
        title,
        notes,
        status,
        bucket,
        scheduled_date,
        due_time,
        priority,
        tags,
        recurrence,
        subtasks,
        pinned_sticky,
        focused_sec,
        source_note_id,
        sort_order,
        completed_at,
        created_at,
        updated_at,
        deleted_at,
        device_id,
        field_updated_at: merged_ts,
    }
}

/// Merges two versions of the same `StickyNote` using field-level LWW.
/// Also ensures any `assets/<file>` referenced by the winning `body` remains
/// recorded in `attachments` so orphan GC never removes an active image.
pub fn merge_note(local: &StickyNote, remote: &StickyNote) -> StickyNote {
    let mut merged_ts = BTreeMap::new();

    let title = lww_pick!(local, remote, merged_ts, "title", title);
    let body = lww_pick!(local, remote, merged_ts, "body", body);
    let tags = lww_pick!(local, remote, merged_ts, "tags", tags);
    let color_tone = lww_pick!(local, remote, merged_ts, "colorTone", color_tone);
    let pinned_in_list = lww_pick!(local, remote, merged_ts, "pinnedInList", pinned_in_list);
    let pinned_sticky = lww_pick!(local, remote, merged_ts, "pinnedSticky", pinned_sticky);
    let archived = lww_pick!(local, remote, merged_ts, "archived", archived);
    let mut attachments = lww_pick!(local, remote, merged_ts, "attachments", attachments);
    let deleted_at = lww_pick!(local, remote, merged_ts, "deletedAt", deleted_at);

    for filename in extract_asset_refs_from_body(&body) {
        if !attachments.contains(&filename) {
            attachments.push(filename);
        }
    }

    let created_at = if local.created_at <= remote.created_at {
        local.created_at.clone()
    } else {
        remote.created_at.clone()
    };

    let remote_entity_newer = compare_stamp(
        &remote.updated_at,
        &remote.device_id,
        &local.updated_at,
        &local.device_id,
    ) == Ordering::Greater;
    let mut updated_at = if remote_entity_newer {
        remote.updated_at.clone()
    } else {
        local.updated_at.clone()
    };
    for ts in merged_ts.values() {
        if ts.as_str() > updated_at.as_str() {
            updated_at = ts.clone();
        }
    }
    let device_id = if remote_entity_newer {
        remote.device_id.clone()
    } else {
        local.device_id.clone()
    };

    StickyNote {
        id: local.id.clone(),
        title,
        body,
        tags,
        color_tone,
        pinned_in_list,
        pinned_sticky,
        archived,
        attachments,
        created_at,
        updated_at,
        deleted_at,
        device_id,
        field_updated_at: merged_ts,
    }
}

/// Merges two versions of `SyncedPreferences` using field-level LWW.
pub fn merge_preferences(
    local: &SyncedPreferences,
    remote: &SyncedPreferences,
) -> SyncedPreferences {
    let mut merged_ts = BTreeMap::new();

    let theme_preset = lww_pick!(local, remote, merged_ts, "themePreset", theme_preset);
    let theme_mode = lww_pick!(local, remote, merged_ts, "themeMode", theme_mode);
    let rollover_hour = lww_pick!(local, remote, merged_ts, "rolloverHour", rollover_hour);
    let sound_enabled = lww_pick!(local, remote, merged_ts, "soundEnabled", sound_enabled);
    let report_format = lww_pick!(local, remote, merged_ts, "reportFormat", report_format);

    let remote_entity_newer = compare_stamp(
        &remote.updated_at,
        &remote.device_id,
        &local.updated_at,
        &local.device_id,
    ) == Ordering::Greater;
    let mut updated_at = if remote_entity_newer {
        remote.updated_at.clone()
    } else {
        local.updated_at.clone()
    };
    for ts in merged_ts.values() {
        if ts.as_str() > updated_at.as_str() {
            updated_at = ts.clone();
        }
    }
    let device_id = if remote_entity_newer {
        remote.device_id.clone()
    } else {
        local.device_id.clone()
    };

    SyncedPreferences {
        theme_preset,
        theme_mode,
        rollover_hour,
        sound_enabled,
        report_format,
        updated_at,
        device_id,
        field_updated_at: merged_ts,
    }
}

/// Detects cloud-drive conflict copy filenames across Dropbox, OneDrive, iCloud,
/// Google Drive, and Syncthing without needing regex dependencies.
///
/// Examples matched:
/// - `<uuid> (MacBook's conflicted copy 2026-12-26).json`
/// - `<uuid> (MacBook 的冲突副本).json`
/// - `<uuid> 2.json`
/// - `<uuid> (1).json`
/// - `<uuid>.sync-conflict-20261226-090000.json`
/// - `<uuid>-conflict.json`
pub fn is_cloud_conflict_filename(filename: &str) -> bool {
    let lower = filename.to_lowercase();
    if lower.contains(".tmp.") || !lower.ends_with(".json") {
        return false;
    }
    let stem = &lower[..lower.len() - ".json".len()];
    if stem.is_empty() {
        return false;
    }

    const MARKERS: &[&str] = &[
        "conflicted copy",
        "sync-conflict",
        "-conflict",
        "_conflict",
        "冲突副本",
        "衝突副本",
        "（冲突",
        "(冲突",
    ];
    if MARKERS.iter().any(|m| stem.contains(m)) {
        return true;
    }

    // Trailing ` <digits>` (e.g. iCloud / Finder "<uuid> 2.json").
    if let Some((prefix, suffix)) = stem.rsplit_once(' ') {
        if !prefix.is_empty() && !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
        // Trailing ` (<digits>)` (e.g. Google Drive / OneDrive "<uuid> (1).json").
        if let Some(inner) = suffix.strip_prefix('(').and_then(|s| s.strip_suffix(')')) {
            if !prefix.is_empty() && !inner.is_empty() && inner.chars().all(|c| c.is_ascii_digit())
            {
                return true;
            }
        }
    }

    false
}

/// Scans `dir` for cloud conflict copy JSON files matching `is_cloud_conflict_filename`,
/// parses each conflict copy, merges it into the canonical primary file (`primary_path`),
/// writes the merged result atomically via `write_fn`, and removes the conflict copy.
pub fn absorb_conflict_copies_in_dir<T, IdFn, PrimaryPathFn, MergeFn, WriteFn>(
    dir: &Path,
    get_id: IdFn,
    primary_path: PrimaryPathFn,
    merge_fn: MergeFn,
    write_fn: WriteFn,
) -> Result<usize>
where
    T: serde::de::DeserializeOwned + serde::Serialize,
    IdFn: Fn(&T) -> &str,
    PrimaryPathFn: Fn(&Path, &str) -> std::path::PathBuf,
    MergeFn: Fn(&T, &T) -> T,
    WriteFn: Fn(&Path, &T) -> Result<()>,
{
    if !dir.exists() {
        return Ok(0);
    }

    let mut absorbed = 0usize;
    let mut conflict_files = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if is_cloud_conflict_filename(name) {
            conflict_files.push(path);
        }
    }
    conflict_files.sort();

    for conflict_path in conflict_files {
        let Ok(raw) = fs::read_to_string(&conflict_path) else {
            continue;
        };
        let Ok(conflict_entity) = serde_json::from_str::<T>(&raw) else {
            continue;
        };
        let target = primary_path(dir, get_id(&conflict_entity));
        let merged = if target.exists() {
            let primary_raw = fs::read_to_string(&target)?;
            match serde_json::from_str::<T>(&primary_raw) {
                Ok(primary_entity) => merge_fn(&primary_entity, &conflict_entity),
                Err(_) => conflict_entity,
            }
        } else {
            conflict_entity
        };

        write_fn(&target, &merged)?;
        fs::remove_file(&conflict_path)?;
        absorbed += 1;
    }

    Ok(absorbed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{
        NoteColorTone, ReportFormat, TaskBucket, TaskPriority, TaskStatus, ThemeMode, ThemePreset,
    };
    use crate::storage::atomic_write_json;

    fn sample_task(id: &str, device_id: &str, ts: &str) -> Task {
        let mut t = Task {
            id: id.to_string(),
            title: "Original".to_string(),
            notes: None,
            status: TaskStatus::Todo,
            bucket: TaskBucket::Scheduled,
            scheduled_date: Some("2026-12-26".to_string()),
            due_time: None,
            priority: TaskPriority::Normal,
            tags: vec!["work".to_string()],
            recurrence: None,
            subtasks: Vec::new(),
            pinned_sticky: false,
            focused_sec: 0,
            source_note_id: None,
            sort_order: 1.0,
            completed_at: None,
            created_at: "2026-12-26T01:00:00.000Z".to_string(),
            updated_at: ts.to_string(),
            deleted_at: None,
            device_id: device_id.to_string(),
            field_updated_at: BTreeMap::new(),
        };
        t.stamp_all_fields(ts);
        t
    }

    #[test]
    fn merge_task_preserves_independent_field_edits_and_subtask_union() {
        let mut local = sample_task("t-1", "dev-a", "2026-12-26T02:00:00.000Z");
        local.title = "Renamed on A".to_string();
        local.touch_field("title", "2026-12-26T03:00:00.000Z");
        local.subtasks.push(Subtask {
            id: "s-1".to_string(),
            title: "Sub A".to_string(),
            done: true,
            sort_order: 0.0,
            updated_at: "2026-12-26T03:00:00.000Z".to_string(),
        });
        local.subtasks.push(Subtask {
            id: "s-common".to_string(),
            title: "Shared old".to_string(),
            done: false,
            sort_order: 1.0,
            updated_at: "2026-12-26T02:00:00.000Z".to_string(),
        });
        local.updated_at = "2026-12-26T03:00:00.000Z".to_string();

        let mut remote = sample_task("t-1", "dev-b", "2026-12-26T02:00:00.000Z");
        remote.priority = TaskPriority::High;
        remote.touch_field("priority", "2026-12-26T03:05:00.000Z");
        remote.status = TaskStatus::Done;
        remote.touch_field("status", "2026-12-26T03:05:00.000Z");
        remote.subtasks.push(Subtask {
            id: "s-2".to_string(),
            title: "Sub B".to_string(),
            done: false,
            sort_order: 2.0,
            updated_at: "2026-12-26T03:05:00.000Z".to_string(),
        });
        remote.subtasks.push(Subtask {
            id: "s-common".to_string(),
            title: "Shared updated".to_string(),
            done: true,
            sort_order: 1.0,
            updated_at: "2026-12-26T03:05:00.000Z".to_string(),
        });
        remote.updated_at = "2026-12-26T03:05:00.000Z".to_string();

        let merged = merge_task(&local, &remote);
        assert_eq!(merged.title, "Renamed on A");
        assert_eq!(merged.priority, TaskPriority::High);
        assert_eq!(merged.status, TaskStatus::Done);
        assert_eq!(merged.subtasks.len(), 3);
        let common = merged.subtasks.iter().find(|s| s.id == "s-common").unwrap();
        assert_eq!(common.title, "Shared updated");
        assert!(common.done);
    }

    #[test]
    fn merge_task_breaks_exact_timestamp_tie_by_device_id() {
        let mut a = sample_task("t-2", "dev-alpha", "2026-12-26T05:00:00.000Z");
        a.title = "From Alpha".to_string();
        let mut b = sample_task("t-2", "dev-zeta", "2026-12-26T05:00:00.000Z");
        b.title = "From Zeta".to_string();

        let m1 = merge_task(&a, &b);
        let m2 = merge_task(&b, &a);
        assert_eq!(m1.title, "From Zeta");
        assert_eq!(m2.title, "From Zeta");
    }

    #[test]
    fn merge_note_keeps_body_referenced_attachments() {
        let mut local = StickyNote {
            id: "n-1".to_string(),
            title: "Local".to_string(),
            body: "pic ![](assets/aaaaaaaaaaaaaaaa.webp)".to_string(),
            tags: vec![],
            color_tone: NoteColorTone::Paper,
            pinned_in_list: false,
            pinned_sticky: false,
            archived: false,
            attachments: vec![],
            created_at: "2026-12-26T01:00:00.000Z".to_string(),
            updated_at: "2026-12-26T03:00:00.000Z".to_string(),
            deleted_at: None,
            device_id: "dev-a".to_string(),
            field_updated_at: BTreeMap::new(),
        };
        local.stamp_all_fields("2026-12-26T03:00:00.000Z");

        let mut remote = local.clone();
        remote.device_id = "dev-b".to_string();
        remote.color_tone = NoteColorTone::Sage;
        remote.touch_field("colorTone", "2026-12-26T04:00:00.000Z");
        remote.touch_field("body", "2026-12-26T02:00:00.000Z");
        remote.updated_at = "2026-12-26T04:00:00.000Z".to_string();

        let merged = merge_note(&local, &remote);
        assert_eq!(merged.color_tone, NoteColorTone::Sage);
        assert!(merged.body.contains("assets/aaaaaaaaaaaaaaaa.webp"));
        assert_eq!(merged.attachments, vec!["aaaaaaaaaaaaaaaa.webp"]);
    }

    #[test]
    fn merge_preferences_merges_per_field() {
        let mut a = SyncedPreferences::default_for_device("dev-a");
        a.updated_at = "2026-12-26T01:00:00.000Z".to_string();
        for ts in a.field_updated_at.values_mut() {
            *ts = "2026-12-26T01:00:00.000Z".to_string();
        }
        a.theme_preset = ThemePreset::Celadon;
        a.touch_field("themePreset", "2026-12-26T04:00:00.000Z");
        a.report_format = ReportFormat::Plain;

        let mut b = SyncedPreferences::default_for_device("dev-b");
        b.updated_at = "2026-12-26T01:00:00.000Z".to_string();
        for ts in b.field_updated_at.values_mut() {
            *ts = "2026-12-26T01:00:00.000Z".to_string();
        }
        b.theme_preset = ThemePreset::Paper;
        b.touch_field("themePreset", "2026-12-26T02:00:00.000Z");
        b.theme_mode = ThemeMode::Dark;
        b.touch_field("themeMode", "2026-12-26T05:00:00.000Z");
        b.rollover_hour = 5;
        b.touch_field("rolloverHour", "2026-12-26T05:00:00.000Z");

        let merged = merge_preferences(&a, &b);
        assert_eq!(merged.theme_preset, ThemePreset::Celadon);
        assert_eq!(merged.theme_mode, ThemeMode::Dark);
        assert_eq!(merged.rollover_hour, 5);
    }

    #[test]
    fn detects_cloud_conflict_filenames() {
        assert!(is_cloud_conflict_filename(
            "0193a-task (MacBook's conflicted copy 2026-12-26).json"
        ));
        assert!(is_cloud_conflict_filename(
            "0193a-task (MacBook 的冲突副本).json"
        ));
        assert!(is_cloud_conflict_filename("0193a-task 2.json"));
        assert!(is_cloud_conflict_filename("0193a-task (1).json"));
        assert!(is_cloud_conflict_filename(
            "0193a-task.sync-conflict-20261226-090000.json"
        ));
        assert!(is_cloud_conflict_filename("preferences-conflict.json"));

        assert!(!is_cloud_conflict_filename(
            "0193a2b4-7c8d-7000-8000-000000000001.json"
        ));
        assert!(!is_cloud_conflict_filename("2026-12.json"));
        assert!(!is_cloud_conflict_filename("preferences.json"));
        assert!(!is_cloud_conflict_filename("task.json.tmp.dev.1234"));
    }

    #[test]
    fn absorbs_conflict_copy_and_removes_file() {
        let dir = tempfile::tempdir().unwrap();
        let primary_path = dir.path().join("t-1.json");
        let conflict_path = dir.path().join("t-1 (MacBook 的冲突副本).json");

        let mut primary = sample_task("t-1", "dev-a", "2026-12-26T02:00:00.000Z");
        primary.title = "Title from A".to_string();
        primary.touch_field("title", "2026-12-26T03:00:00.000Z");
        primary.updated_at = "2026-12-26T03:00:00.000Z".to_string();

        let mut conflict = sample_task("t-1", "dev-b", "2026-12-26T02:00:00.000Z");
        conflict.due_time = Some("15:30".to_string());
        conflict.touch_field("dueTime", "2026-12-26T03:10:00.000Z");
        conflict.updated_at = "2026-12-26T03:10:00.000Z".to_string();

        atomic_write_json(&primary_path, &primary, "dev-a").unwrap();
        atomic_write_json(&conflict_path, &conflict, "dev-b").unwrap();

        let count = absorb_conflict_copies_in_dir(
            dir.path(),
            |t: &Task| &t.id,
            |d, id| d.join(format!("{id}.json")),
            merge_task,
            |p, t| atomic_write_json(p, t, "dev-a"),
        )
        .unwrap();

        assert_eq!(count, 1);
        assert!(!conflict_path.exists());
        let saved: Task = serde_json::from_str(&fs::read_to_string(&primary_path).unwrap()).unwrap();
        assert_eq!(saved.title, "Title from A");
        assert_eq!(saved.due_time.as_deref(), Some("15:30"));
    }
}
