//! Async WebDAV incremental sync client using `PROPFIND`, `ETag` change detection,
//! `GET` + field-level LWW merge, and `PUT` with `If-Match` / 412 retry (max 3 attempts).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::time::Duration;

use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::{header, Client, Method, StatusCode, Url};
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::merge::{is_cloud_conflict_filename, merge_note, merge_preferences, merge_task};
use crate::model::{
    now_utc_iso, EdgeNoteError, Result, SchemaMeta, StickyNote, SyncBackend, SyncReport,
    SyncedPreferences, Task,
};
use crate::storage::{atomic_write_bytes, atomic_write_json};

pub const MAX_PUT_RETRIES: usize = 3;

const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:getetag/>
    <d:resourcetype/>
    <d:getcontentlength/>
  </d:prop>
</d:propfind>"#;

#[derive(Debug, Clone)]
pub struct WebDavConfig {
    pub base_url: String,
    pub username: Option<String>,
    pub password: Option<String>,
    pub timeout_secs: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebDavEntry {
    pub href: String,
    pub relative_path: String,
    pub etag: Option<String>,
    pub is_collection: bool,
    pub content_length: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PutOutcome {
    Uploaded { etag: Option<String> },
    PreconditionFailed,
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn normalize_relative_path(href: &str, base_url_path: &str) -> String {
    let raw_path = if href.starts_with("http://") || href.starts_with("https://") {
        Url::parse(href)
            .map(|u| u.path().to_string())
            .unwrap_or_else(|_| href.to_string())
    } else {
        href.to_string()
    };

    let decoded_href = percent_decode(&raw_path);
    let decoded_base = percent_decode(base_url_path);
    let trimmed_base = decoded_base.trim_end_matches('/');

    let stripped = if !trimmed_base.is_empty() {
        if let Some(rest) = decoded_href.strip_prefix(trimmed_base) {
            rest
        } else {
            &decoded_href
        }
    } else {
        &decoded_href
    };

    stripped.trim_matches('/').to_string()
}

/// Parses a WebDAV `PROPFIND` `207 Multi-Status` XML document into normalized entries.
/// Namespace-agnostic (`d:`, `D:`, or default `DAV:` xmlns).
pub fn parse_propfind_xml(xml: &str, base_url_path: &str) -> Result<Vec<WebDavEntry>> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut entries = Vec::new();
    let mut buf = Vec::new();

    let mut in_response = false;
    let mut in_propstat = false;
    let mut current_tag: Option<String> = None;

    let mut href = String::new();
    let mut propstat_status: Option<String> = None;
    let mut propstat_etag: Option<String> = None;
    let mut propstat_is_col = false;
    let mut propstat_len: Option<u64> = None;

    let mut resp_etag: Option<String> = None;
    let mut resp_is_col = false;
    let mut resp_len: Option<u64> = None;

    let commit_propstat = |status: &Option<String>,
                           etag: Option<String>,
                           is_col: bool,
                           len: Option<u64>,
                           out_etag: &mut Option<String>,
                           out_col: &mut bool,
                           out_len: &mut Option<u64>| {
        let ok = status
            .as_deref()
            .map(|s| s.contains(" 200 ") || s.contains(" 201 ") || s.contains(" 204 "))
            .unwrap_or(true);
        if ok {
            if etag.is_some() {
                *out_etag = etag;
            }
            if is_col {
                *out_col = true;
            }
            if len.is_some() {
                *out_len = len;
            }
        }
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let local = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                match local.as_str() {
                    "response" => {
                        in_response = true;
                        href.clear();
                        resp_etag = None;
                        resp_is_col = false;
                        resp_len = None;
                    }
                    "propstat" if in_response => {
                        in_propstat = true;
                        propstat_status = None;
                        propstat_etag = None;
                        propstat_is_col = false;
                        propstat_len = None;
                    }
                    "collection" if in_propstat => {
                        propstat_is_col = true;
                    }
                    "href" | "status" | "getetag" | "getcontentlength" if in_response => {
                        current_tag = Some(local);
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let local = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                if in_propstat && local == "collection" {
                    propstat_is_col = true;
                }
            }
            Ok(Event::Text(e)) => {
                if let Some(tag) = current_tag.as_deref() {
                    let text = e
                        .unescape()
                        .map_err(|err| EdgeNoteError::Sync(format!("XML unescape error: {err}")))?
                        .trim()
                        .to_string();
                    match tag {
                        "href" if in_response && !in_propstat => href.push_str(&text),
                        "status" if in_propstat => propstat_status = Some(text),
                        "getetag" if in_propstat && !text.is_empty() => propstat_etag = Some(text),
                        "getcontentlength" if in_propstat => {
                            propstat_len = text.parse::<u64>().ok();
                        }
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                let local = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                if current_tag.as_deref() == Some(local.as_str()) {
                    current_tag = None;
                }
                match local.as_str() {
                    "propstat" if in_propstat => {
                        commit_propstat(
                            &propstat_status,
                            propstat_etag.take(),
                            propstat_is_col,
                            propstat_len.take(),
                            &mut resp_etag,
                            &mut resp_is_col,
                            &mut resp_len,
                        );
                        in_propstat = false;
                    }
                    "response" if in_response => {
                        let rel = normalize_relative_path(&href, base_url_path);
                        if !href.is_empty() && !rel.is_empty() {
                            entries.push(WebDavEntry {
                                href: href.clone(),
                                relative_path: rel,
                                etag: resp_etag.take(),
                                is_collection: resp_is_col,
                                content_length: resp_len.take(),
                            });
                        }
                        in_response = false;
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(EdgeNoteError::Sync(format!("PROPFIND XML parse error: {e}")));
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(entries)
}

pub struct WebDavClient {
    client: Client,
    base_url: Url,
    username: Option<String>,
    password: Option<String>,
}

impl WebDavClient {
    pub fn new(config: WebDavConfig) -> Result<Self> {
        let mut normalized = config.base_url.trim().to_string();
        if !normalized.ends_with('/') {
            normalized.push('/');
        }
        let base_url = Url::parse(&normalized)
            .map_err(|e| EdgeNoteError::InvalidInput(format!("invalid WebDAV URL: {e}")))?;

        let timeout = Duration::from_secs(config.timeout_secs.max(5));
        let client = Client::builder()
            .timeout(timeout)
            .build()
            .map_err(|e| EdgeNoteError::Sync(format!("failed to build HTTP client: {e}")))?;

        Ok(Self {
            client,
            base_url,
            username: config.username.filter(|u| !u.is_empty()),
            password: config.password,
        })
    }

    fn apply_auth(&self, builder: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match (&self.username, &self.password) {
            (Some(user), pass) => builder.basic_auth(user, pass.as_deref()),
            _ => builder,
        }
    }

    fn url_for(&self, rel_path: &str) -> Result<Url> {
        let trimmed = rel_path.trim_start_matches('/');
        self.base_url
            .join(trimmed)
            .map_err(|e| EdgeNoteError::InvalidInput(format!("invalid relative WebDAV path: {e}")))
    }

    /// Performs `PROPFIND` at `rel_path` with the requested `Depth` (`"1"` or `"infinity"`).
    pub async fn propfind(&self, rel_path: &str, depth: &str) -> Result<Vec<WebDavEntry>> {
        let method = Method::from_bytes(b"PROPFIND")
            .map_err(|e| EdgeNoteError::Sync(format!("invalid HTTP method: {e}")))?;
        let url = self.url_for(rel_path)?;
        let resp = self
            .apply_auth(
                self.client
                    .request(method, url)
                    .header("Depth", depth)
                    .header(header::CONTENT_TYPE, "application/xml; charset=utf-8")
                    .body(PROPFIND_BODY),
            )
            .send()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("PROPFIND request failed: {e}")))?;

        if !resp.status().is_success() && resp.status() != StatusCode::MULTI_STATUS {
            return Err(EdgeNoteError::Sync(format!(
                "PROPFIND failed with HTTP {}",
                resp.status()
            )));
        }

        let xml = resp
            .text()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("PROPFIND body read failed: {e}")))?;
        parse_propfind_xml(&xml, self.base_url.path())
    }

    /// Lists all files recursively, preferring `Depth: infinity` and falling back
    /// to breadth-first `Depth: 1` traversal if the server rejects infinity depth.
    pub async fn list_all_files(&self) -> Result<Vec<WebDavEntry>> {
        if let Ok(entries) = self.propfind("", "infinity").await {
            return Ok(entries.into_iter().filter(|e| !e.is_collection).collect());
        }

        let mut files = Vec::new();
        let mut queue = vec!["".to_string()];
        let mut visited = BTreeSet::new();

        while let Some(dir) = queue.pop() {
            if !visited.insert(dir.clone()) {
                continue;
            }
            let dir_url_path = if dir.is_empty() {
                String::new()
            } else {
                format!("{}/", dir.trim_end_matches('/'))
            };
            let entries = self.propfind(&dir_url_path, "1").await?;
            for entry in entries {
                if entry.relative_path == dir.trim_matches('/') {
                    continue;
                }
                if entry.is_collection {
                    if !visited.contains(&entry.relative_path) {
                        queue.push(entry.relative_path);
                    }
                } else {
                    files.push(entry);
                }
            }
        }

        Ok(files)
    }

    /// Creates a remote collection (`MKCOL`), ignoring 405 Method Not Allowed / 301 already exists.
    pub async fn ensure_collection(&self, rel_path: &str) -> Result<()> {
        let method = Method::from_bytes(b"MKCOL")
            .map_err(|e| EdgeNoteError::Sync(format!("invalid HTTP method: {e}")))?;
        let trimmed = format!("{}/", rel_path.trim_matches('/'));
        let url = self.url_for(&trimmed)?;
        let resp = self
            .apply_auth(self.client.request(method, url))
            .send()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("MKCOL {rel_path} failed: {e}")))?;

        match resp.status() {
            s if s.is_success() => Ok(()),
            StatusCode::METHOD_NOT_ALLOWED | StatusCode::MOVED_PERMANENTLY => Ok(()),
            other => Err(EdgeNoteError::Sync(format!(
                "MKCOL {rel_path} failed with HTTP {other}"
            ))),
        }
    }

    pub async fn get_bytes(&self, rel_path: &str) -> Result<(Vec<u8>, Option<String>)> {
        let url = self.url_for(rel_path)?;
        let resp = self
            .apply_auth(self.client.get(url))
            .send()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("GET {rel_path} failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(EdgeNoteError::Sync(format!(
                "GET {rel_path} failed with HTTP {}",
                resp.status()
            )));
        }
        let etag = resp
            .headers()
            .get(header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("GET body {rel_path} failed: {e}")))?;
        Ok((bytes.to_vec(), etag))
    }

    pub async fn put_bytes(
        &self,
        rel_path: &str,
        bytes: &[u8],
        content_type: &str,
        if_match: Option<&str>,
    ) -> Result<PutOutcome> {
        let url = self.url_for(rel_path)?;
        let mut req = self
            .apply_auth(self.client.put(url))
            .header(header::CONTENT_TYPE, content_type)
            .body(bytes.to_vec());
        if let Some(etag) = if_match {
            req = req.header(header::IF_MATCH, etag);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| EdgeNoteError::Sync(format!("PUT {rel_path} failed: {e}")))?;

        if resp.status() == StatusCode::PRECONDITION_FAILED {
            return Ok(PutOutcome::PreconditionFailed);
        }
        if !resp.status().is_success() {
            return Err(EdgeNoteError::Sync(format!(
                "PUT {rel_path} failed with HTTP {}",
                resp.status()
            )));
        }
        let etag = resp
            .headers()
            .get(header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        Ok(PutOutcome::Uploaded { etag })
    }

    /// Uploads JSON with `If-Match`, retrying `GET -> merge -> PUT` on HTTP `412`
    /// up to `max_retries` attempts.
    pub async fn put_json_with_retry<T, M>(
        &self,
        rel_path: &str,
        mut current: T,
        mut expected_etag: Option<String>,
        max_retries: usize,
        merge_fn: M,
    ) -> Result<(T, Option<String>, usize)>
    where
        T: Serialize + DeserializeOwned,
        M: Fn(&T, &T) -> T,
    {
        let mut merges = 0usize;
        for attempt in 0..max_retries {
            let payload = serde_json::to_vec_pretty(&current)?;
            match self
                .put_bytes(
                    rel_path,
                    &payload,
                    "application/json; charset=utf-8",
                    expected_etag.as_deref(),
                )
                .await?
            {
                PutOutcome::Uploaded { etag } => {
                    return Ok((current, etag.or(expected_etag), merges));
                }
                PutOutcome::PreconditionFailed => {
                    if attempt + 1 >= max_retries {
                        return Err(EdgeNoteError::Conflict(format!(
                            "WebDAV 412 conflict persisted after {max_retries} attempts for {rel_path}"
                        )));
                    }
                    let (remote_bytes, remote_etag) = self.get_bytes(rel_path).await?;
                    let remote_entity: T = serde_json::from_slice(&remote_bytes)?;
                    current = merge_fn(&current, &remote_entity);
                    expected_etag = remote_etag;
                    merges += 1;
                }
            }
        }
        Err(EdgeNoteError::Conflict(format!(
            "WebDAV upload retries exhausted for {rel_path}"
        )))
    }

    /// Performs incremental ETag-based bidirectional sync against `sync_root`.
    pub async fn sync_workspace(
        &self,
        sync_root: &Path,
        device_id: &str,
        etag_cache: &mut BTreeMap<String, String>,
    ) -> Result<SyncReport> {
        let mut pulled = 0usize;
        let mut pushed = 0usize;
        let mut merged = 0usize;
        let mut errors = Vec::new();

        for dir in ["tasks", "tasks/active", "tasks/archive", "notes", "assets"] {
            if let Err(e) = self.ensure_collection(dir).await {
                errors.push(e.to_string());
            }
        }

        let remote_files = self.list_all_files().await?;
        let mut remote_map: BTreeMap<String, WebDavEntry> = BTreeMap::new();
        for entry in remote_files {
            if !is_cloud_conflict_filename(&entry.relative_path) {
                remote_map.insert(entry.relative_path.clone(), entry);
            }
        }

        // 1. Pull and merge remote files whose ETag differs from local cache.
        for (rel, entry) in &remote_map {
            let known_etag = etag_cache.get(rel).map(String::as_str);
            let local_path = sync_root.join(rel);
            let needs_pull = !local_path.exists()
                || entry.etag.is_none()
                || entry.etag.as_deref() != known_etag;

            if !needs_pull {
                continue;
            }

            let (remote_bytes, new_etag) = match self.get_bytes(rel).await {
                Ok(res) => res,
                Err(e) => {
                    errors.push(e.to_string());
                    continue;
                }
            };
            pulled += 1;

            let effective_etag = new_etag.or_else(|| entry.etag.clone());
            let mut should_push_merged = false;

            if rel == "schema.json" {
                if !local_path.exists() {
                    if let Ok(meta) = serde_json::from_slice::<SchemaMeta>(&remote_bytes) {
                        atomic_write_json(&local_path, &meta, device_id)?;
                    }
                }
            } else if rel == "preferences.json" {
                let remote_prefs: SyncedPreferences = serde_json::from_slice(&remote_bytes)?;
                if local_path.exists() {
                    let local_prefs: SyncedPreferences =
                        serde_json::from_str(&fs::read_to_string(&local_path)?)?;
                    let merged_prefs = merge_preferences(&local_prefs, &remote_prefs);
                    if merged_prefs != local_prefs {
                        atomic_write_json(&local_path, &merged_prefs, device_id)?;
                        merged += 1;
                    }
                    if merged_prefs != remote_prefs {
                        should_push_merged = true;
                    }
                } else {
                    atomic_write_json(&local_path, &remote_prefs, device_id)?;
                }
            } else if rel.starts_with("tasks/active/") && rel.ends_with(".json") {
                let remote_task: Task = serde_json::from_slice(&remote_bytes)?;
                if local_path.exists() {
                    let local_task: Task = serde_json::from_str(&fs::read_to_string(&local_path)?)?;
                    let merged_task = merge_task(&local_task, &remote_task);
                    if merged_task != local_task {
                        atomic_write_json(&local_path, &merged_task, device_id)?;
                        merged += 1;
                    }
                    if merged_task != remote_task {
                        should_push_merged = true;
                    }
                } else {
                    atomic_write_json(&local_path, &remote_task, device_id)?;
                }
            } else if rel.starts_with("tasks/archive/") && rel.ends_with(".json") {
                let remote_tasks: Vec<Task> = serde_json::from_slice(&remote_bytes)?;
                let mut by_id: BTreeMap<String, Task> = BTreeMap::new();
                if local_path.exists() {
                    let local_tasks: Vec<Task> =
                        serde_json::from_str(&fs::read_to_string(&local_path)?)?;
                    for t in local_tasks {
                        by_id.insert(t.id.clone(), t);
                    }
                }
                let local_snapshot_len = by_id.len();
                for rt in &remote_tasks {
                    match by_id.get(&rt.id) {
                        Some(lt) => {
                            let mt = merge_task(lt, rt);
                            by_id.insert(mt.id.clone(), mt);
                        }
                        None => {
                            by_id.insert(rt.id.clone(), rt.clone());
                        }
                    }
                }
                if by_id.len() != remote_tasks.len() {
                    should_push_merged = true;
                }
                if by_id.len() != local_snapshot_len || !remote_tasks.is_empty() {
                    let out: Vec<Task> = by_id.into_values().collect();
                    atomic_write_json(&local_path, &out, device_id)?;
                    merged += 1;
                }
            } else if rel.starts_with("notes/") && rel.ends_with(".json") {
                let remote_note: StickyNote = serde_json::from_slice(&remote_bytes)?;
                if local_path.exists() {
                    let local_note: StickyNote =
                        serde_json::from_str(&fs::read_to_string(&local_path)?)?;
                    let merged_note = merge_note(&local_note, &remote_note);
                    if merged_note != local_note {
                        atomic_write_json(&local_path, &merged_note, device_id)?;
                        merged += 1;
                    }
                    if merged_note != remote_note {
                        should_push_merged = true;
                    }
                } else {
                    atomic_write_json(&local_path, &remote_note, device_id)?;
                }
            } else if rel.starts_with("assets/") && !local_path.exists() {
                atomic_write_bytes(&local_path, &remote_bytes, device_id)?;
            }

            if let Some(etag) = effective_etag.clone() {
                etag_cache.insert(rel.clone(), etag);
            }

            if should_push_merged {
                let content = fs::read(&local_path)?;
                match self
                    .put_bytes(
                        rel,
                        &content,
                        "application/json; charset=utf-8",
                        effective_etag.as_deref(),
                    )
                    .await
                {
                    Ok(PutOutcome::Uploaded { etag }) => {
                        pushed += 1;
                        if let Some(et) = etag {
                            etag_cache.insert(rel.clone(), et);
                        }
                    }
                    Ok(PutOutcome::PreconditionFailed) => {
                        // Retry via typed JSON merge on 412.
                        if let Err(e) = self
                            .retry_merge_push(rel, &local_path, effective_etag, etag_cache)
                            .await
                        {
                            errors.push(e.to_string());
                        } else {
                            pushed += 1;
                            merged += 1;
                        }
                    }
                    Err(e) => errors.push(e.to_string()),
                }
            }
        }

        // 2. Push local-only files missing from remote.
        let local_files = collect_sync_files(sync_root)?;
        for rel in local_files {
            if remote_map.contains_key(&rel) {
                continue;
            }
            let local_path = sync_root.join(&rel);
            let bytes = fs::read(&local_path)?;
            let ct = if rel.ends_with(".json") {
                "application/json; charset=utf-8"
            } else if rel.ends_with(".webp") {
                "image/webp"
            } else if rel.ends_with(".png") {
                "image/png"
            } else {
                "application/octet-stream"
            };
            match self.put_bytes(&rel, &bytes, ct, None).await {
                Ok(PutOutcome::Uploaded { etag }) => {
                    pushed += 1;
                    if let Some(et) = etag {
                        etag_cache.insert(rel, et);
                    }
                }
                Ok(PutOutcome::PreconditionFailed) => {
                    errors.push(format!("unexpected 412 uploading new file {rel}"));
                }
                Err(e) => errors.push(e.to_string()),
            }
        }

        Ok(SyncReport {
            backend: SyncBackend::Webdav,
            pulled,
            pushed,
            merged,
            conflicts_absorbed: 0,
            archived: 0,
            assets_gc_removed: 0,
            errors,
            finished_at: now_utc_iso(),
        })
    }

    async fn retry_merge_push(
        &self,
        rel: &str,
        local_path: &Path,
        etag: Option<String>,
        etag_cache: &mut BTreeMap<String, String>,
    ) -> Result<()> {
        if rel == "preferences.json" {
            let local: SyncedPreferences = serde_json::from_str(&fs::read_to_string(local_path)?)?;
            let (final_val, new_etag, _) = self
                .put_json_with_retry(rel, local, etag, MAX_PUT_RETRIES, merge_preferences)
                .await?;
            atomic_write_json(local_path, &final_val, &final_val.device_id)?;
            if let Some(et) = new_etag {
                etag_cache.insert(rel.to_string(), et);
            }
        } else if rel.starts_with("tasks/active/") {
            let local: Task = serde_json::from_str(&fs::read_to_string(local_path)?)?;
            let (final_val, new_etag, _) = self
                .put_json_with_retry(rel, local, etag, MAX_PUT_RETRIES, merge_task)
                .await?;
            atomic_write_json(local_path, &final_val, &final_val.device_id)?;
            if let Some(et) = new_etag {
                etag_cache.insert(rel.to_string(), et);
            }
        } else if rel.starts_with("notes/") {
            let local: StickyNote = serde_json::from_str(&fs::read_to_string(local_path)?)?;
            let (final_val, new_etag, _) = self
                .put_json_with_retry(rel, local, etag, MAX_PUT_RETRIES, merge_note)
                .await?;
            atomic_write_json(local_path, &final_val, &final_val.device_id)?;
            if let Some(et) = new_etag {
                etag_cache.insert(rel.to_string(), et);
            }
        }
        Ok(())
    }
}

fn collect_sync_files(sync_root: &Path) -> Result<Vec<String>> {
    let mut out = Vec::new();
    for fixed in ["schema.json", "preferences.json"] {
        if sync_root.join(fixed).is_file() {
            out.push(fixed.to_string());
        }
    }
    for sub in ["tasks/active", "tasks/archive", "notes", "assets"] {
        let dir = sync_root.join(sub);
        if !dir.is_dir() {
            continue;
        }
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if !name.contains(".tmp.") && !is_cloud_conflict_filename(name) {
                    out.push(format!("{sub}/{name}"));
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_propfind_xml_with_namespaces_and_filters_404_propstats() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/EdgeNote/</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype><D:collection/></D:resourcetype>
        <D:getetag>"root-etag"</D:getetag>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/EdgeNote/tasks/active/0193-task%20demo.json</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype/>
        <D:getetag>"etag-123"</D:getetag>
        <D:getcontentlength>412</D:getcontentlength>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
    <D:propstat>
      <D:prop>
        <D:getetag>"ignored-404"</D:getetag>
      </D:prop>
      <D:status>HTTP/1.1 404 Not Found</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/EdgeNote/assets/</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>"#;

        let entries = parse_propfind_xml(xml, "/dav/EdgeNote/").unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].relative_path, "tasks/active/0193-task demo.json");
        assert_eq!(entries[0].etag.as_deref(), Some("\"etag-123\""));
        assert!(!entries[0].is_collection);
        assert_eq!(entries[0].content_length, Some(412));

        assert_eq!(entries[1].relative_path, "assets");
        assert!(entries[1].is_collection);
    }

    #[test]
    fn parses_propfind_xml_without_namespace_prefix() {
        let xml = r#"<multistatus xmlns="DAV:">
  <response>
    <href>/sync/preferences.json</href>
    <propstat>
      <prop>
        <getetag>W/"abc"</getetag>
        <getcontentlength>128</getcontentlength>
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>"#;

        let entries = parse_propfind_xml(xml, "/sync").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].relative_path, "preferences.json");
        assert_eq!(entries[0].etag.as_deref(), Some("W/\"abc\""));
    }

    #[tokio::test]
    async fn put_json_with_retry_handles_412_and_merges() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let mut remote_prefs = SyncedPreferences::default_for_device("dev-remote");
        remote_prefs.rollover_hour = 6;
        remote_prefs.touch_field("rolloverHour", "2026-12-26T05:00:00.000Z");
        remote_prefs.touch_field("themeMode", "2026-12-26T01:00:00.000Z");
        remote_prefs.updated_at = "2026-12-26T05:00:00.000Z".to_string();
        let remote_body = serde_json::to_string(&remote_prefs).unwrap();

        let handle = thread::spawn(move || {
            // 1. First PUT fails with 412 Precondition Failed.
            let (mut s1, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s1.read(&mut buf).unwrap();
            let req1 = String::from_utf8_lossy(&buf[..n]);
            assert!(req1.starts_with("PUT /preferences.json "));
            assert!(req1.to_lowercase().contains("if-match: \"etag-v1\""));
            s1.write_all(b"HTTP/1.1 412 Precondition Failed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();

            // 2. Client issues GET to fetch latest remote state and ETag.
            let (mut s2, _) = listener.accept().unwrap();
            let n2 = s2.read(&mut buf).unwrap();
            let req2 = String::from_utf8_lossy(&buf[..n2]);
            assert!(req2.starts_with("GET /preferences.json "));
            let resp2 = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: \"etag-v2\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                remote_body.len(),
                remote_body
            );
            s2.write_all(resp2.as_bytes()).unwrap();

            // 3. Client retries PUT with merged JSON and If-Match: "etag-v2".
            let (mut s3, _) = listener.accept().unwrap();
            let mut full = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let k = s3.read(&mut chunk).unwrap();
                if k == 0 {
                    break;
                }
                full.extend_from_slice(&chunk[..k]);
                if let Some(hdr_end) = full.windows(4).position(|w| w == b"\r\n\r\n") {
                    let hdr = String::from_utf8_lossy(&full[..hdr_end]);
                    let cl = hdr
                        .lines()
                        .find_map(|l| {
                            let lower = l.to_ascii_lowercase();
                            lower
                                .strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if full.len() >= hdr_end + 4 + cl {
                        break;
                    }
                }
            }
            let req3 = String::from_utf8_lossy(&full);
            assert!(req3.starts_with("PUT /preferences.json "));
            assert!(req3.to_lowercase().contains("if-match: \"etag-v2\""));
            s3.write_all(b"HTTP/1.1 200 OK\r\nETag: \"etag-v3\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });

        let client = WebDavClient::new(WebDavConfig {
            base_url: format!("http://{addr}/"),
            username: None,
            password: None,
            timeout_secs: 5,
        })
        .unwrap();

        let mut local_prefs = SyncedPreferences::default_for_device("dev-local");
        local_prefs.theme_mode = crate::model::ThemeMode::Dark;
        local_prefs.touch_field("themeMode", "2026-12-26T04:00:00.000Z");
        local_prefs.touch_field("rolloverHour", "2026-12-26T01:00:00.000Z");
        local_prefs.updated_at = "2026-12-26T04:00:00.000Z".to_string();

        let (final_prefs, final_etag, merges) = client
            .put_json_with_retry(
                "preferences.json",
                local_prefs,
                Some("\"etag-v1\"".to_string()),
                MAX_PUT_RETRIES,
                merge_preferences,
            )
            .await
            .unwrap();

        handle.join().unwrap();
        assert_eq!(merges, 1);
        assert_eq!(final_etag.as_deref(), Some("\"etag-v3\""));
        assert_eq!(final_prefs.theme_mode, crate::model::ThemeMode::Dark);
        assert_eq!(final_prefs.rollover_hour, 6);
    }
}
