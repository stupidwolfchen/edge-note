//! Image attachment compression (max 1920px WebP with PNG fallback),
//! SHA-256 16-char hex content-addressed deduplication, and 30-day orphan GC.

use std::collections::HashSet;
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::time::{Duration, SystemTime};

use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, RgbaImage};
use sha2::{Digest, Sha256};

use crate::model::{EdgeNoteError, Result, SavedAssetResult};
use crate::storage::atomic_write_bytes;

pub const MAX_IMAGE_DIM: u32 = 1920;
pub const ORPHAN_GC_MAX_AGE_SECS: u64 = 30 * 24 * 60 * 60;
pub const GC_SYNC_COOLDOWN_SECS: i64 = 24 * 60 * 60;

fn sha256_prefix_16(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(16);
    for byte in &digest[..8] {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn encode_and_store(
    assets_dir: &Path,
    img: DynamicImage,
    device_id: &str,
) -> Result<SavedAssetResult> {
    let (orig_w, orig_h) = img.dimensions();
    let processed = if orig_w > MAX_IMAGE_DIM || orig_h > MAX_IMAGE_DIM {
        img.resize(MAX_IMAGE_DIM, MAX_IMAGE_DIM, FilterType::Triangle)
    } else {
        img
    };
    let (width, height) = processed.dimensions();

    let mut webp_buf = Cursor::new(Vec::new());
    let (encoded, ext) = match processed.write_to(&mut webp_buf, ImageFormat::WebP) {
        Ok(()) => (webp_buf.into_inner(), "webp"),
        Err(_) => {
            let mut png_buf = Cursor::new(Vec::new());
            processed
                .write_to(&mut png_buf, ImageFormat::Png)
                .map_err(|e| EdgeNoteError::Image(format!("PNG fallback encode failed: {e}")))?;
            (png_buf.into_inner(), "png")
        }
    };

    let hash = sha256_prefix_16(&encoded);
    let filename = format!("{hash}.{ext}");
    let target = assets_dir.join(&filename);
    let deduplicated = target.exists();

    if !deduplicated {
        fs::create_dir_all(assets_dir)?;
        atomic_write_bytes(&target, &encoded, device_id)?;
    }

    let relative_path = format!("assets/{filename}");
    let markdown_ref = format!("![]({relative_path})");

    Ok(SavedAssetResult {
        filename,
        relative_path,
        markdown_ref,
        deduplicated,
        bytes_len: encoded.len(),
        width,
        height,
    })
}

/// Decodes raw PNG/JPEG/WebP image bytes, resizes down to max 1920px on the longest edge,
/// encodes as WebP (falling back to PNG on failure), deduplicates via SHA-256 prefix 16,
/// and writes atomically into `assets_dir`.
pub fn save_note_image_bytes(
    assets_dir: &Path,
    raw_bytes: &[u8],
    device_id: &str,
) -> Result<SavedAssetResult> {
    let img = image::load_from_memory(raw_bytes)
        .map_err(|e| EdgeNoteError::Image(format!("failed to decode image bytes: {e}")))?;
    encode_and_store(assets_dir, img, device_id)
}

/// Compresses and deduplicates raw RGBA8 pixel buffers (e.g. from OS clipboard APIs).
pub fn save_note_rgba_bytes(
    assets_dir: &Path,
    width: u32,
    height: u32,
    rgba: &[u8],
    device_id: &str,
) -> Result<SavedAssetResult> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| EdgeNoteError::Image("image dimensions overflow".to_string()))?;
    if rgba.len() != expected {
        return Err(EdgeNoteError::Image(format!(
            "RGBA buffer length mismatch: expected {expected}, got {}",
            rgba.len()
        )));
    }
    let buffer = RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| EdgeNoteError::Image("failed to construct RGBA image".to_string()))?;
    encode_and_store(assets_dir, DynamicImage::ImageRgba8(buffer), device_id)
}

/// Extracts unique valid attachment filenames referenced as `assets/<name>` inside a note body.
pub fn extract_asset_refs_from_body(body: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    let mut rest = body;

    while let Some(idx) = rest.find("assets/") {
        let after = &rest[idx + "assets/".len()..];
        let name: String = after
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '_' || *c == '-')
            .collect();
        let lower = name.to_lowercase();
        let valid_ext = lower.ends_with(".webp")
            || lower.ends_with(".png")
            || lower.ends_with(".jpg")
            || lower.ends_with(".jpeg");
        if valid_ext && !name.contains("..") && seen.insert(name.clone()) {
            found.push(name);
        }
        rest = after;
    }

    found
}

/// Removes unreferenced files in `assets_dir` whose modification time is strictly
/// older than `max_age` relative to `now`. Temporary `.tmp.` files are skipped.
pub fn gc_orphan_assets(
    assets_dir: &Path,
    referenced_filenames: &HashSet<String>,
    now: SystemTime,
    max_age: Duration,
) -> Result<usize> {
    if !assets_dir.exists() {
        return Ok(0);
    }
    let mut removed = 0usize;
    for entry in fs::read_dir(assets_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.contains(".tmp.") || referenced_filenames.contains(name) {
            continue;
        }
        let metadata = entry.metadata()?;
        let Ok(mtime) = metadata.modified() else {
            continue;
        };
        let Ok(age) = now.duration_since(mtime) else {
            continue;
        };
        if age > max_age {
            fs::remove_file(&path)?;
            removed += 1;
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_png(w: u32, h: u32) -> Vec<u8> {
        let mut img = RgbaImage::new(w, h);
        for (x, y, pixel) in img.enumerate_pixels_mut() {
            *pixel = image::Rgba([
                ((x * 7) % 256) as u8,
                ((y * 13) % 256) as u8,
                (((x + y) * 3) % 256) as u8,
                255,
            ]);
        }
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(img)
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn compresses_resizes_and_deduplicates_images() {
        let dir = tempfile::tempdir().unwrap();
        let raw = make_png(2400, 1200);

        let first = save_note_image_bytes(dir.path(), &raw, "dev-a").unwrap();
        assert!(!first.deduplicated);
        assert_eq!(first.width, 1920);
        assert_eq!(first.height, 960);
        assert!(first.filename.ends_with(".webp") || first.filename.ends_with(".png"));
        assert!(dir.path().join(&first.filename).exists());
        assert_eq!(first.filename.split('.').next().unwrap().len(), 16);

        let second = save_note_image_bytes(dir.path(), &raw, "dev-a").unwrap();
        assert!(second.deduplicated);
        assert_eq!(second.filename, first.filename);
    }

    #[test]
    fn saves_raw_rgba_clipboard_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let rgba = vec![255u8; 4 * 4 * 4];
        let saved = save_note_rgba_bytes(dir.path(), 4, 4, &rgba, "dev-a").unwrap();
        assert_eq!(saved.width, 4);
        assert_eq!(saved.height, 4);
        assert!(saved.markdown_ref.starts_with("![](assets/"));
        assert!(dir.path().join(&saved.filename).exists());
    }

    #[test]
    fn extracts_asset_refs_safely() {
        let body = "hello ![](assets/0123456789abcdef.webp)\n![x](assets/fedcba9876543210.png)\n![](assets/../evil.png)\n![](assets/0123456789abcdef.webp)";
        assert_eq!(
            extract_asset_refs_from_body(body),
            vec!["0123456789abcdef.webp", "fedcba9876543210.png"]
        );
    }

    #[test]
    fn gc_only_removes_unreferenced_assets_older_than_30_days() {
        let dir = tempfile::tempdir().unwrap();
        let kept = dir.path().join("kept.webp");
        let orphan = dir.path().join("orphan.webp");
        fs::write(&kept, b"kept").unwrap();
        fs::write(&orphan, b"orphan").unwrap();

        let mut referenced = HashSet::new();
        referenced.insert("kept.webp".to_string());

        let now = SystemTime::now();
        let max_age = Duration::from_secs(ORPHAN_GC_MAX_AGE_SECS);
        // Fresh files are NOT removed.
        assert_eq!(gc_orphan_assets(dir.path(), &referenced, now, max_age).unwrap(), 0);
        assert!(orphan.exists());

        // Simulate 31 days passing.
        let future = now + Duration::from_secs(31 * 24 * 60 * 60);
        assert_eq!(gc_orphan_assets(dir.path(), &referenced, future, max_age).unwrap(), 1);
        assert!(kept.exists());
        assert!(!orphan.exists());
    }
}
