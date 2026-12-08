//! The game's `screenshots/` folder of an instance.
use crate::error::{AppError, Result};
use crate::models::Screenshot;
use crate::paths::safe_file;
use crate::state::AppState;
use std::io::{BufReader, Cursor};
use std::time::UNIX_EPOCH;

/// Newest first.
pub fn list(state: &AppState, id: &str) -> Result<Vec<Screenshot>> {
    let Ok(entries) = std::fs::read_dir(state.paths.instance_dir(id)?.join("screenshots")) else { return Ok(vec![]) };
    let mut shots: Vec<Screenshot> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let file = e.file_name().to_string_lossy().to_string();
            let meta = e.metadata().ok().filter(|m| m.is_file() && file.ends_with(".png"))?;
            let taken = meta.modified().ok()?.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            Some(Screenshot { file, size: meta.len(), taken })
        })
        .collect();
    shots.sort_by(|a, b| b.taken.cmp(&a.taken).then_with(|| b.file.cmp(&a.file)));
    Ok(shots)
}

pub fn read(state: &AppState, id: &str, file: &str) -> Result<Vec<u8>> {
    Ok(std::fs::read(state.paths.instance_dir(id)?.join("screenshots").join(safe_file(file)?))?)
}

pub fn thumbnail(state: &AppState, id: &str, file: &str) -> Result<Vec<u8>> {
    let path = state.paths.instance_dir(id)?.join("screenshots").join(safe_file(file)?);
    let file = std::fs::File::open(path)?;
    let invalid = |e: image::ImageError| AppError::Invalid(format!("Could not create screenshot preview: {e}"));
    let mut reader = image::ImageReader::with_format(BufReader::new(file), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let source = reader.decode().map_err(invalid)?;
    let preview = if source.width() > 640 || source.height() > 360 { source.thumbnail(640, 360) } else { source };
    let mut bytes = Cursor::new(Vec::new());
    preview.write_to(&mut bytes, image::ImageFormat::Png).map_err(invalid)?;
    Ok(bytes.into_inner())
}

pub fn delete(state: &AppState, id: &str, file: &str) -> Result<()> {
    std::fs::remove_file(state.paths.instance_dir(id)?.join("screenshots").join(safe_file(file)?))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_fits_without_changing_original() {
        let root = std::env::temp_dir().join(format!("tn-preview-{}", std::process::id()));
        let state = AppState::new(root.clone()).unwrap();
        let dir = state.paths.instance_dir("fixture").unwrap().join("screenshots");
        std::fs::create_dir_all(&dir).unwrap();
        image::RgbImage::new(1920, 1080).save(dir.join("test.png")).unwrap();
        let bytes = thumbnail(&state, "fixture", "test.png").unwrap();
        let preview = image::load_from_memory(&bytes).unwrap();
        assert_eq!((preview.width(), preview.height()), (640, 360));
        assert_eq!(image::image_dimensions(dir.join("test.png")).unwrap(), (1920, 1080));
        assert!(thumbnail(&state, "fixture", "../test.png").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
