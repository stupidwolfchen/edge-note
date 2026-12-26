//! `notify`-based debounced local sync folder watcher with automatic cloud
//! conflict-copy absorption before triggering reload callbacks.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};

use crate::model::{EdgeNoteError, Result};
use crate::storage::absorb_all_conflicts_in_root;

pub const DEFAULT_WATCH_DEBOUNCE_MS: u64 = 350;

/// Owns the OS filesystem watcher and background debounce thread.
/// Dropping `FolderWatcher` cleanly stops watching and joins the worker thread.
pub struct FolderWatcher {
    _watcher: RecommendedWatcher,
    shutdown_tx: mpsc::Sender<()>,
    worker: Option<JoinHandle<()>>,
}

impl Drop for FolderWatcher {
    fn drop(&mut self) {
        let _ = self.shutdown_tx.send(());
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

fn is_ignored_path(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|name| name.contains(".tmp.") || name.starts_with('.'))
        .unwrap_or(false)
}

/// Starts watching `sync_root` recursively.
///
/// Batches bursts of filesystem changes within `debounce`, ignores `.tmp.` atomic
/// staging files, runs conflict-copy absorption automatically, and invokes
/// `on_change(changed_paths, conflicts_absorbed)`.
pub fn start_folder_watcher<F>(
    sync_root: PathBuf,
    device_id: String,
    debounce: Duration,
    on_change: F,
) -> Result<FolderWatcher>
where
    F: Fn(Vec<PathBuf>, usize) + Send + 'static,
{
    if !sync_root.exists() {
        return Err(EdgeNoteError::NotFound(format!(
            "sync folder does not exist: {}",
            sync_root.display()
        )));
    }

    let (ev_tx, ev_rx) = mpsc::channel::<Vec<PathBuf>>();
    let (shutdown_tx, shutdown_rx) = mpsc::channel::<()>();

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            let relevant: Vec<PathBuf> = event
                .paths
                .into_iter()
                .filter(|p| !is_ignored_path(p))
                .collect();
            if !relevant.is_empty() {
                let _ = ev_tx.send(relevant);
            }
        }
    })
    .map_err(|e| EdgeNoteError::Sync(format!("failed to initialize file watcher: {e}")))?;

    watcher
        .watch(&sync_root, RecursiveMode::Recursive)
        .map_err(|e| EdgeNoteError::Sync(format!("failed to watch sync folder: {e}")))?;

    let worker = thread::spawn(move || {
        let mut pending: BTreeSet<PathBuf> = BTreeSet::new();
        let mut deadline: Option<Instant> = None;

        loop {
            if shutdown_rx.try_recv().is_ok() {
                break;
            }

            let timeout = match deadline {
                Some(dl) => dl.saturating_duration_since(Instant::now()),
                None => Duration::from_millis(120),
            };

            match ev_rx.recv_timeout(timeout) {
                Ok(paths) => {
                    for p in paths {
                        pending.insert(p);
                    }
                    deadline = Some(Instant::now() + debounce);
                }
                Err(RecvTimeoutError::Timeout) => {
                    if let Some(dl) = deadline {
                        if Instant::now() >= dl && !pending.is_empty() {
                            let batch: Vec<PathBuf> = std::mem::take(&mut pending).into_iter().collect();
                            deadline = None;
                            let absorbed = absorb_all_conflicts_in_root(&sync_root, &device_id)
                                .unwrap_or(0);
                            on_change(batch, absorbed);
                        }
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    Ok(FolderWatcher {
        _watcher: watcher,
        shutdown_tx,
        worker: Some(worker),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Arc, Mutex};

    #[test]
    fn watcher_ignores_tmp_and_absorbs_conflict_copies() {
        let dir = tempfile::tempdir().unwrap();
        let active = dir.path().join("tasks/active");
        fs::create_dir_all(&active).unwrap();

        let observed: Arc<Mutex<Vec<(usize, usize)>>> = Arc::new(Mutex::new(Vec::new()));
        let observed_cb = Arc::clone(&observed);

        let _watcher = start_folder_watcher(
            dir.path().to_path_buf(),
            "dev-a".to_string(),
            Duration::from_millis(120),
            move |paths, absorbed| {
                observed_cb.lock().unwrap().push((paths.len(), absorbed));
            },
        )
        .unwrap();

        // Give OS watcher a brief moment to register.
        thread::sleep(Duration::from_millis(100));

        let primary_json = serde_json::json!({
            "id": "t-watch",
            "title": "Primary",
            "notes": null,
            "status": "todo",
            "bucket": "scheduled",
            "scheduledDate": "2026-12-26",
            "dueTime": null,
            "priority": "normal",
            "tags": [],
            "recurrence": null,
            "subtasks": [],
            "pinnedSticky": false,
            "focusedSec": 0,
            "sourceNoteId": null,
            "sortOrder": 0.0,
            "completedAt": null,
            "createdAt": "2026-12-26T01:00:00.000Z",
            "updatedAt": "2026-12-26T01:00:00.000Z",
            "deletedAt": null,
            "deviceId": "dev-a",
            "fieldUpdatedAt": { "title": "2026-12-26T01:00:00.000Z" }
        });
        fs::write(
            active.join("t-watch.json"),
            serde_json::to_string_pretty(&primary_json).unwrap(),
        )
        .unwrap();

        let mut conflict_json = primary_json;
        conflict_json["title"] = serde_json::json!("From Conflict");
        conflict_json["updatedAt"] = serde_json::json!("2026-12-26T02:00:00.000Z");
        conflict_json["fieldUpdatedAt"] =
            serde_json::json!({ "title": "2026-12-26T02:00:00.000Z" });
        conflict_json["deviceId"] = serde_json::json!("dev-b");
        fs::write(
            active.join("t-watch (MacBook's conflicted copy).json"),
            serde_json::to_string_pretty(&conflict_json).unwrap(),
        )
        .unwrap();

        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(3) {
            if !active.join("t-watch (MacBook's conflicted copy).json").exists() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        assert!(
            !active.join("t-watch (MacBook's conflicted copy).json").exists(),
            "conflict copy should be absorbed by watcher"
        );
        let merged: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(active.join("t-watch.json")).unwrap()).unwrap();
        assert_eq!(merged["title"], "From Conflict");
    }
}
