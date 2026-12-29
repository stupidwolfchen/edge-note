//! Full `.zip` backup export and safe merge-based import bundling `schema.json`,
//! `preferences.json`, `tasks/`, `notes/`, and `assets/`.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::{SystemTime, UNIX_EPOCH};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::merge::{is_cloud_conflict_filename, merge_note, merge_preferences, merge_task};
use crate::model::{BackupSummary, EdgeNoteError, Result, SchemaMeta, StickyNote, SyncedPreferences, Task};
use crate::storage::{atomic_replace_file, atomic_write_bytes, atomic_write_json};

static EXPORT_TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn should_skip_file(name: &str) -> bool {
    name.contains(".tmp.") || is_cloud_conflict_filename(name)
}

fn add_file_to_zip<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    disk_path: &Path,
    archive_path: &str,
    method: CompressionMethod,
) -> Result<()> {
    let bytes = fs::read(disk_path)?;
    let options = SimpleFileOptions::default().compression_method(method);
    zip.start_file(archive_path, options)
        .map_err(|e| EdgeNoteError::Zip(e.to_string()))?;
    zip.write_all(&bytes)?;
    Ok(())
}

/// Exports the full `<sync-root>` workspace into an atomic `.zip` archive.
pub fn export_full_archive(sync_root: &Path, zip_path: &Path) -> Result<BackupSummary> {
    if let Some(parent) = zip_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = EXPORT_TMP_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
    let tmp_name = format!(
        "{}.tmp.export.{epoch_ms}.{seq}",
        zip_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("backup.zip")
    );
    let tmp_path = zip_path.with_file_name(tmp_name);

    let file = File::create(&tmp_path)?;
    let mut zip = ZipWriter::new(file);

    let mut tasks_count = 0usize;
    let mut archived_files_count = 0usize;
    let mut notes_count = 0usize;
    let mut assets_count = 0usize;

    let schema_path = sync_root.join("schema.json");
    if schema_path.is_file() {
        add_file_to_zip(&mut zip, &schema_path, "schema.json", CompressionMethod::Deflated)?;
    }

    let prefs_path = sync_root.join("preferences.json");
    if prefs_path.is_file() {
        add_file_to_zip(
            &mut zip,
            &prefs_path,
            "preferences.json",
            CompressionMethod::Deflated,
        )?;
    }

    let active_dir = sync_root.join("tasks").join("active");
    if active_dir.is_dir() {
        let mut paths = collect_sorted_files(&active_dir, Some("json"))?;
        for p in paths.drain(..) {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if !should_skip_file(name) {
                    add_file_to_zip(
                        &mut zip,
                        &p,
                        &format!("tasks/active/{name}"),
                        CompressionMethod::Deflated,
                    )?;
                    tasks_count += 1;
                }
            }
        }
    }

    let archive_dir = sync_root.join("tasks").join("archive");
    if archive_dir.is_dir() {
        let mut paths = collect_sorted_files(&archive_dir, Some("json"))?;
        for p in paths.drain(..) {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if !should_skip_file(name) {
                    add_file_to_zip(
                        &mut zip,
                        &p,
                        &format!("tasks/archive/{name}"),
                        CompressionMethod::Deflated,
                    )?;
                    archived_files_count += 1;
                }
            }
        }
    }

    let notes_dir = sync_root.join("notes");
    if notes_dir.is_dir() {
        let mut paths = collect_sorted_files(&notes_dir, Some("json"))?;
        for p in paths.drain(..) {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if !should_skip_file(name) {
                    add_file_to_zip(
                        &mut zip,
                        &p,
                        &format!("notes/{name}"),
                        CompressionMethod::Deflated,
                    )?;
                    notes_count += 1;
                }
            }
        }
    }

    let assets_dir = sync_root.join("assets");
    if assets_dir.is_dir() {
        let mut paths = collect_sorted_files(&assets_dir, None)?;
        for p in paths.drain(..) {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if !should_skip_file(name) {
                    // Images are already compressed, use Deflated for uniformity or Stored for speed.
                    add_file_to_zip(
                        &mut zip,
                        &p,
                        &format!("assets/{name}"),
                        CompressionMethod::Stored,
                    )?;
                    assets_count += 1;
                }
            }
        }
    }

    let finished_file = zip.finish().map_err(|e| EdgeNoteError::Zip(e.to_string()))?;
    finished_file.sync_all()?;
    drop(finished_file);

    if let Err(err) = atomic_replace_file(&tmp_path, zip_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(EdgeNoteError::Io(err));
    }

    Ok(BackupSummary {
        file_path: zip_path.to_string_lossy().to_string(),
        tasks_count,
        archived_files_count,
        notes_count,
        assets_count,
    })
}

fn collect_sorted_files(dir: &Path, required_ext: Option<&str>) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Some(ext) = required_ext {
            let matches = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case(ext))
                .unwrap_or(false);
            if !matches {
                continue;
            }
        }
        files.push(path);
    }
    files.sort();
    Ok(files)
}

fn safe_relative_zip_path(name: &str) -> Option<PathBuf> {
    let normalized = name.replace('\\', "/");
    let path = Path::new(&normalized);
    let mut clean = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// Imports a `.zip` backup into `sync_root` safely using LWW merge for JSON entities
/// and content-addressed skip-if-exists for immutable asset files.
/// Blocks Zip Slip path traversal and unexpected archive paths.
pub fn import_full_archive(
    zip_path: &Path,
    sync_root: &Path,
    device_id: &str,
) -> Result<BackupSummary> {
    let file = File::open(zip_path)?;
    let mut archive = ZipArchive::new(file).map_err(|e| EdgeNoteError::Zip(e.to_string()))?;

    fs::create_dir_all(sync_root.join("tasks").join("active"))?;
    fs::create_dir_all(sync_root.join("tasks").join("archive"))?;
    fs::create_dir_all(sync_root.join("notes"))?;
    fs::create_dir_all(sync_root.join("assets"))?;

    let mut tasks_count = 0usize;
    let mut archived_files_count = 0usize;
    let mut notes_count = 0usize;
    let mut assets_count = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| EdgeNoteError::Zip(e.to_string()))?;
        if entry.is_dir() {
            continue;
        }
        let Some(rel) = entry.enclosed_name().and_then(|p| {
            p.to_str().and_then(safe_relative_zip_path)
        }) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");

        let mut buf = Vec::new();
        entry.read_to_end(&mut buf)?;

        if rel_str == "schema.json" {
            let incoming: SchemaMeta = serde_json::from_slice(&buf)?;
            let target = sync_root.join("schema.json");
            let write_it = if target.exists() {
                fs::read_to_string(&target)
                    .ok()
                    .and_then(|s| serde_json::from_str::<SchemaMeta>(&s).ok())
                    .map(|cur| incoming.protocol_version >= cur.protocol_version)
                    .unwrap_or(true)
            } else {
                true
            };
            if write_it {
                atomic_write_json(&target, &incoming, device_id)?;
            }
        } else if rel_str == "preferences.json" {
            let incoming: SyncedPreferences = serde_json::from_slice(&buf)?;
            let target = sync_root.join("preferences.json");
            let merged = if target.exists() {
                match fs::read_to_string(&target)
                    .ok()
                    .and_then(|s| serde_json::from_str::<SyncedPreferences>(&s).ok())
                {
                    Some(local) => merge_preferences(&local, &incoming),
                    None => incoming,
                }
            } else {
                incoming
            };
            atomic_write_json(&target, &merged, device_id)?;
        } else if rel_str.starts_with("tasks/active/") && rel_str.ends_with(".json") {
            let incoming: Task = serde_json::from_slice(&buf)?;
            let target = sync_root
                .join("tasks")
                .join("active")
                .join(format!("{}.json", incoming.id));
            let merged = if target.exists() {
                match fs::read_to_string(&target)
                    .ok()
                    .and_then(|s| serde_json::from_str::<Task>(&s).ok())
                {
                    Some(local) => merge_task(&local, &incoming),
                    None => incoming,
                }
            } else {
                incoming
            };
            atomic_write_json(&target, &merged, device_id)?;
            tasks_count += 1;
        } else if rel_str.starts_with("tasks/archive/") && rel_str.ends_with(".json") {
            let filename = rel
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or_else(|| EdgeNoteError::Zip("invalid archive filename".to_string()))?;
            let incoming_tasks: Vec<Task> = serde_json::from_slice(&buf)?;
            let target = sync_root.join("tasks").join("archive").join(filename);
            let mut by_id: BTreeMap<String, Task> = BTreeMap::new();
            if target.exists() {
                if let Some(local_tasks) = fs::read_to_string(&target)
                    .ok()
                    .and_then(|s| serde_json::from_str::<Vec<Task>>(&s).ok())
                {
                    for t in local_tasks {
                        by_id.insert(t.id.clone(), t);
                    }
                }
            }
            for t in incoming_tasks {
                match by_id.get(&t.id) {
                    Some(existing) => {
                        let merged = merge_task(existing, &t);
                        by_id.insert(merged.id.clone(), merged);
                    }
                    None => {
                        by_id.insert(t.id.clone(), t);
                    }
                }
            }
            let merged_vec: Vec<Task> = by_id.into_values().collect();
            atomic_write_json(&target, &merged_vec, device_id)?;
            archived_files_count += 1;
        } else if rel_str.starts_with("notes/") && rel_str.ends_with(".json") {
            let incoming: StickyNote = serde_json::from_slice(&buf)?;
            let target = sync_root
                .join("notes")
                .join(format!("{}.json", incoming.id));
            let merged = if target.exists() {
                match fs::read_to_string(&target)
                    .ok()
                    .and_then(|s| serde_json::from_str::<StickyNote>(&s).ok())
                {
                    Some(local) => merge_note(&local, &incoming),
                    None => incoming,
                }
            } else {
                incoming
            };
            atomic_write_json(&target, &merged, device_id)?;
            notes_count += 1;
        } else if rel_str.starts_with("assets/") {
            if let Some(filename) = rel.file_name().and_then(|n| n.to_str()) {
                if !should_skip_file(filename) {
                    let target = sync_root.join("assets").join(filename);
                    if !target.exists() {
                        atomic_write_bytes(&target, &buf, device_id)?;
                    }
                    assets_count += 1;
                }
            }
        }
    }

    Ok(BackupSummary {
        file_path: zip_path.to_string_lossy().to_string(),
        tasks_count,
        archived_files_count,
        notes_count,
        assets_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{
        NoteColorTone, TaskBucket, TaskPriority, TaskStatus, ThemePreset,
    };

    #[test]
    fn backup_export_and_import_round_trip() {
        let src_dir = tempfile::tempdir().unwrap();
        let dst_dir = tempfile::tempdir().unwrap();
        let zip_dir = tempfile::tempdir().unwrap();
        let zip_path = zip_dir.path().join("edgenote-backup.zip");

        fs::create_dir_all(src_dir.path().join("tasks/active")).unwrap();
        fs::create_dir_all(src_dir.path().join("tasks/archive")).unwrap();
        fs::create_dir_all(src_dir.path().join("notes")).unwrap();
        fs::create_dir_all(src_dir.path().join("assets")).unwrap();

        atomic_write_json(
            &src_dir.path().join("schema.json"),
            &SchemaMeta::default(),
            "dev-a",
        )
        .unwrap();

        let mut prefs = SyncedPreferences::default_for_device("dev-a");
        prefs.theme_preset = ThemePreset::Celadon;
        atomic_write_json(&src_dir.path().join("preferences.json"), &prefs, "dev-a").unwrap();

        let mut task = Task {
            id: "t-1".to_string(),
            title: "Backup me".to_string(),
            notes: None,
            status: TaskStatus::Todo,
            bucket: TaskBucket::Scheduled,
            scheduled_date: Some("2026-12-26".to_string()),
            due_time: None,
            priority: TaskPriority::High,
            tags: vec!["sync".to_string()],
            recurrence: None,
            subtasks: vec![],
            pinned_sticky: false,
            focused_sec: 120,
            source_note_id: None,
            sort_order: 0.0,
            completed_at: None,
            created_at: "2026-12-26T01:00:00.000Z".to_string(),
            updated_at: "2026-12-26T01:00:00.000Z".to_string(),
            deleted_at: None,
            device_id: "dev-a".to_string(),
            field_updated_at: BTreeMap::new(),
        };
        task.stamp_all_fields("2026-12-26T01:00:00.000Z");
        atomic_write_json(&src_dir.path().join("tasks/active/t-1.json"), &task, "dev-a").unwrap();
        atomic_write_json(
            &src_dir.path().join("tasks/archive/2026-10.json"),
            &vec![task.clone()],
            "dev-a",
        )
        .unwrap();

        let mut note = StickyNote {
            id: "n-1".to_string(),
            title: "Note".to_string(),
            body: "![](assets/abc123def4567890.webp)".to_string(),
            tags: vec![],
            color_tone: NoteColorTone::Sage,
            pinned_in_list: true,
            pinned_sticky: false,
            archived: false,
            attachments: vec!["abc123def4567890.webp".to_string()],
            created_at: "2026-12-26T01:00:00.000Z".to_string(),
            updated_at: "2026-12-26T01:00:00.000Z".to_string(),
            deleted_at: None,
            device_id: "dev-a".to_string(),
            field_updated_at: BTreeMap::new(),
        };
        note.stamp_all_fields("2026-12-26T01:00:00.000Z");
        atomic_write_json(&src_dir.path().join("notes/n-1.json"), &note, "dev-a").unwrap();
        atomic_write_bytes(
            &src_dir.path().join("assets/abc123def4567890.webp"),
            b"fake-webp-bytes",
            "dev-a",
        )
        .unwrap();

        // Also place a temporary file that must NOT be archived.
        fs::write(src_dir.path().join("tasks/active/ignore.json.tmp.dev.1"), b"{}").unwrap();

        let exported = export_full_archive(src_dir.path(), &zip_path).unwrap();
        assert_eq!(exported.tasks_count, 1);
        assert_eq!(exported.archived_files_count, 1);
        assert_eq!(exported.notes_count, 1);
        assert_eq!(exported.assets_count, 1);

        let imported = import_full_archive(&zip_path, dst_dir.path(), "dev-b").unwrap();
        assert_eq!(imported.tasks_count, 1);
        assert_eq!(imported.archived_files_count, 1);
        assert_eq!(imported.notes_count, 1);
        assert_eq!(imported.assets_count, 1);

        assert!(dst_dir.path().join("tasks/active/t-1.json").exists());
        assert!(dst_dir.path().join("tasks/archive/2026-10.json").exists());
        assert!(dst_dir.path().join("notes/n-1.json").exists());
        assert_eq!(
            fs::read(dst_dir.path().join("assets/abc123def4567890.webp")).unwrap(),
            b"fake-webp-bytes"
        );
        let restored_prefs: SyncedPreferences =
            serde_json::from_str(&fs::read_to_string(dst_dir.path().join("preferences.json")).unwrap())
                .unwrap();
        assert_eq!(restored_prefs.theme_preset, ThemePreset::Celadon);
    }
}
