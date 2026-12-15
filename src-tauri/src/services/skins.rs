//! Account skins for Profiles. Textures are fetched here rather than in the webview: no CORS or mixed
//! content, a disk cache keeps them showing offline, and links a plugin hands out stay on its hosts.
use super::account::{self, Account, MICROSOFT};
use crate::error::{AppError, Result};
use crate::minecraft::http;
use crate::plugins::{self, host::host_allowed, api::{Outfit, Skin, WardrobeSlot}};
use crate::state::AppState;
use crate::storage;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};

/// HD skins (up to 1024×1024) stay far below this.
const MAX_BYTES: usize = 2 << 20;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_UPLOAD: usize = 128 * 1024;

#[derive(Deserialize, Serialize)]
pub struct SkinUpload {
    png: String,
    slim: bool,
}

fn validate_upload(png: &str, height: u32) -> Result<()> {
    let invalid = || AppError::Invalid(format!("Choose a 64×{height} PNG up to 128 KiB"));
    if png.len() > MAX_UPLOAD.div_ceil(3) * 4 {
        return Err(invalid());
    }
    let bytes = STANDARD.decode(png).map_err(|_| invalid())?;
    if !valid_texture(&bytes, height) {
        return Err(invalid());
    }
    Ok(())
}

fn valid_texture(bytes: &[u8], height: u32) -> bool {
    bytes.len() <= MAX_UPLOAD && bytes.starts_with(PNG)
        && decode_png(bytes, 64).is_some_and(|image| image.width() == 64 && image.height() == height)
}

pub(super) fn decode_png(bytes: &[u8], size: u32) -> Option<image::DynamicImage> {
    let mut reader = image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(size);
    limits.max_image_height = Some(size);
    limits.max_alloc = Some(4 << 20);
    reader.limits(limits);
    reader.decode().ok()
}

pub async fn set_skin(state: &AppState, id: &str, skin: Option<SkinUpload>) -> Result<()> {
    let acc = account::find(state, id)?;
    if acc.provider == MICROSOFT {
        return Err(AppError::Invalid("Manage this skin through Minecraft".into()));
    }
    let plugin = plugins::enabled(state, &acc.provider)?;
    if !plugin.manifest.contributes.account.as_ref().is_some_and(|s| s.skin_upload) {
        return Err(AppError::Invalid("This provider does not support skin uploads".into()));
    }
    if let Some(upload) = &skin {
        validate_upload(&upload.png, 64)?;
    }
    plugin.account()?.set_skin(json!({ "name": acc.name, "uuid": acc.uuid, "data": acc.data }), json!(skin)).await?;
    let _ = std::fs::remove_file(state.paths.skins_dir().join(format!("{}.json", hash(id))));
    Ok(())
}

pub(super) fn wardrobe_provider(state: &AppState, id: &str) -> Result<(std::sync::Arc<plugins::Plugin>, Value)> {
    let acc = account::find(state, id)?;
    let plugin = plugins::enabled(state, &acc.provider)?;
    if !plugin.manifest.contributes.account.as_ref().is_some_and(|s| s.wardrobe) {
        return Err(AppError::Invalid("This provider does not support a wardrobe".into()));
    }
    let mut player = json!({ "name": acc.name, "uuid": acc.uuid, "data": acc.data });
    if plugin.manifest.contributes.account.as_ref().is_some_and(|s| s.pets) {
        player["pets"] = json!(true);
    }
    Ok((plugin, player))
}

pub async fn wardrobe(state: &AppState, id: &str) -> Result<Vec<WardrobeSlot>> {
    let (plugin, player) = wardrobe_provider(state, id)?;
    let uuid = player["uuid"].clone();
    let mut rows = plugin.account()?.wardrobe(player).await?;
    let mut seen = [false; 11];
    let supported = plugin.manifest.contributes.account.as_ref().is_some_and(|s| s.accessories);
    for row in &mut rows {
        let o = &mut row.outfit;
        if !supported {
            o.accessories = None;
        }
        if let Some(items) = &o.accessories {
            super::accessories::validate(items)?;
        }
        if row.slot > 10 || std::mem::replace(&mut seen[row.slot as usize], true) || o.name.encode_utf16().count() > 32 {
            return Err(AppError::Invalid("Invalid wardrobe slot".into()));
        }
        for url in [&o.skin, &o.cape, &o.elytra].into_iter().flatten() {
            if !host_allowed(&plugin.manifest.permissions.hosts, url) {
                return Err(AppError::Invalid("Invalid wardrobe texture host".into()));
            }
        }
    }
    load_textures(state, &mut rows).await;
    if account::find(state, id)?.uuid != uuid {
        return Err(AppError::Conflict("Account changed while loading wardrobe".into()));
    }
    Ok(rows)
}

async fn load_textures(state: &AppState, rows: &mut [WardrobeSlot]) {
    use futures_util::{stream, StreamExt};
    let mut urls = std::collections::HashSet::new();
    for row in rows.iter() {
        let o = &row.outfit;
        for (field, height) in [(&o.skin, 64), (&o.cape, 32), (&o.elytra, 32)] {
            if let Some(url) = field {
                urls.insert((url.clone(), height));
            }
        }
    }
    let mut downloads = stream::iter(urls).map(|(url, height)| async move {
        let png = texture(state, &url, Some(height)).await;
        ((url, height), png)
    }).buffer_unordered(4);
    let mut images = std::collections::HashMap::new();
    while let Some((key, result)) = downloads.next().await {
        if let Ok(png) = result {
            images.insert(key, STANDARD.encode(png));
        }
    }
    for row in rows {
        let o = &mut row.outfit;
        for (field, height) in [(&mut o.skin, 64), (&mut o.cape, 32), (&mut o.elytra, 32)] {
            if let Some(url) = field.take() {
                *field = images.get(&(url, height)).cloned();
                row.unavailable |= field.is_none();
            }
        }
    }
}

pub async fn set_outfit(state: &AppState, id: &str, slot: u8, outfit: Option<Outfit>) -> Result<()> {
    let (plugin, player) = wardrobe_provider(state, id)?;
    if slot > 10 || (slot == 0 && outfit.is_none()) {
        return Err(AppError::Invalid("Invalid wardrobe slot".into()));
    }
    if let Some(o) = &outfit {
        if o.name.encode_utf16().count() > 32 || (slot != 0 && o.name.trim().is_empty()) || (o.slim && o.skin.is_none()) {
            return Err(AppError::Invalid("Invalid outfit".into()));
        }
        for (field, height) in [(&o.skin, 64), (&o.cape, 32), (&o.elytra, 32)] {
            if let Some(png) = field {
                validate_upload(png, height)?;
            }
        }
        if let Some(items) = &o.accessories {
            super::accessories::validate(items)?;
            let catalog = super::accessories::catalog(state, id).await?;
            catalog.check_outfit(items)?;
            let (current, owner) = wardrobe_provider(state, id)?;
            if !std::sync::Arc::ptr_eq(&current, &plugin) || owner != player {
                return Err(AppError::Conflict("Account changed while saving".into()));
            }
        }
    }
    plugin.account()?.set_outfit(player, slot, outfit).await?;
    if slot == 0 {
        let _ = std::fs::remove_file(state.paths.skins_dir().join(format!("{}.json", hash(id))));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct SkinView {
    /// `data:image/png;base64,...`
    pub texture: String,
    pub slim: bool,
}

/// The account's skin. Offline or when the provider fails, the last one seen is shown.
pub async fn skin(state: &AppState, id: &str) -> Result<Option<SkinView>> {
    let acc = account::find(state, id)?;
    // Account ids are our own (hex or `microsoft-<uuid>`), hashed anyway to keep the name a plain file.
    let last = state.paths.skins_dir().join(format!("{}.json", hash(&acc.id)));
    let skin = match resolve(state, &acc).await {
        Ok(skin) => {
            std::fs::create_dir_all(state.paths.skins_dir())?;
            storage::write(&last, &skin)?;
            skin
        }
        Err(_) if last.exists() => storage::read::<Option<Skin>>(&last),
        Err(e) => return Err(e),
    };
    let Some(skin) = skin else { return Ok(None) };
    let png = texture(state, &skin.url, None).await?;
    Ok(Some(SkinView { texture: format!("data:image/png;base64,{}", STANDARD.encode(png)), slim: skin.slim }))
}

/// Where the skin is: Mojang's session server for Microsoft accounts, the plugin's `skin` otherwise.
async fn resolve(state: &AppState, acc: &Account) -> Result<Option<Skin>> {
    let (skin, hosts) = if acc.provider == MICROSOFT {
        let url = format!("https://sessionserver.mojang.com/session/minecraft/profile/{}", acc.uuid);
        (textures_of(&http::get_json(&state.http, &url).await?), vec!["textures.minecraft.net".to_string()])
    } else {
        let plugin = plugins::enabled(state, &acc.provider)?;
        let skin = plugin.account()?.skin(json!({ "name": acc.name, "uuid": acc.uuid, "data": acc.data })).await?;
        (skin, plugin.manifest.permissions.hosts.clone())
    };
    let Some(skin) = skin else { return Ok(None) };
    let url = secure_url(&skin.url).filter(|u| host_allowed(&hosts, u)).ok_or_else(|| AppError::Invalid(format!("{} is not an allowed skin host", skin.url)))?;
    Ok(Some(Skin { url, slim: skin.slim }))
}

/// The PNG behind `url`, from the cache when seen before. Texture links are content-addressed, so it never goes stale.
// ponytail: no eviction, a skin is a few KB; prune the folder if it ever grows.
async fn texture(state: &AppState, url: &str, height: Option<u32>) -> Result<Vec<u8>> {
    let path = state.paths.skins_dir().join(format!("{}.png", hash(url)));
    let valid = |png: &[u8]| match height {
        Some(h) => valid_texture(png, h),
        None => png.len() <= MAX_BYTES && png.starts_with(PNG) && decode_png(png, 1024).is_some(),
    };
    if let Ok(png) = std::fs::read(&path) {
        if valid(&png) {
            return Ok(png);
        }
    }
    let png = http::fetch_bytes(&state.http, url).await?;
    if !valid(&png) {
        return Err(AppError::Invalid(format!("{url} is not a skin")));
    }
    std::fs::create_dir_all(state.paths.skins_dir())?;
    let _guard = state.store_lock.lock().unwrap();
    storage::write_bytes(&path, &png)?;
    Ok(png)
}

/// The skin in a Yggdrasil profile: its `textures` property is base64 JSON.
fn textures_of(profile: &Value) -> Option<Skin> {
    let b64 = profile["properties"].as_array()?.iter().find(|p| p["name"] == "textures")?["value"].as_str()?;
    let v: Value = serde_json::from_slice(&STANDARD.decode(b64).ok()?).ok()?;
    let skin = &v["textures"]["SKIN"];
    Some(Skin { url: skin["url"].as_str()?.into(), slim: skin["metadata"]["model"] == "slim" })
}

/// Texture hosts hand out http:// links; they all serve https too.
fn secure_url(url: &str) -> Option<String> {
    match url.strip_prefix("http://") {
        Some(rest) => Some(format!("https://{rest}")),
        None => url.starts_with("https://").then(|| url.into()),
    }
}

fn hash(s: &str) -> String {
    Sha1::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn repairs_a_corrupt_texture_and_reuses_the_valid_copy() {
        let root = std::env::temp_dir().join(format!("tn-skin-repair-{}", std::process::id()));
        let state = AppState::new(root.clone()).unwrap();
        let mut out = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(64, 32).write_to(&mut out, image::ImageFormat::Png).unwrap();
        let png = out.into_inner();
        let (url, server) = http::tests::serve_responses(vec![(200, png.clone())]);
        let path = state.paths.skins_dir().join(format!("{}.png", hash(&url)));
        std::fs::create_dir_all(state.paths.skins_dir()).unwrap();
        std::fs::write(&path, PNG).unwrap();
        assert_eq!(texture(&state, &url, Some(32)).await.unwrap(), png);
        server.join().unwrap();
        let mut rows: Vec<WardrobeSlot> = serde_json::from_value(json!([
            {"slot":0,"name":"","slim":false,"cape":url},
            {"slot":1,"name":"Bad","slim":false,"skin":url},
        ])).unwrap();
        load_textures(&state, &mut rows).await;
        assert!(!rows[0].unavailable);
        assert_eq!(rows[0].outfit.cape, Some(STANDARD.encode(&png)));
        assert!(rows[1].unavailable && rows[1].outfit.skin.is_none());
        assert_eq!(std::fs::read(path).unwrap(), png);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_accepts_complete_standard_skins() {
        let png = |width, height| {
            let mut out = std::io::Cursor::new(Vec::new());
            image::RgbImage::new(width, height).write_to(&mut out, image::ImageFormat::Png).unwrap();
            STANDARD.encode(out.into_inner())
        };
        assert!(validate_upload(&png(64, 64), 64).is_ok());
        assert!(validate_upload(&png(64, 32), 32).is_ok());
        assert!(validate_upload(&png(64, 64), 32).is_err());
        assert!(validate_upload(&png(63, 64), 64).is_err());
        assert!(validate_upload(&png(128, 64), 64).is_err());
        assert!(validate_upload(&STANDARD.encode(PNG), 64).is_err());
        assert!(validate_upload(&"A".repeat(MAX_UPLOAD * 2), 64).is_err());
        assert!(validate_upload("!", 64).is_err());
    }

    fn profile(textures: &str) -> Value {
        json!({ "properties": [{ "name": "textures", "value": STANDARD.encode(textures) }] })
    }

    #[test]
    fn reads_profile_textures() {
        let classic = profile(r#"{"textures":{"SKIN":{"url":"http://textures.minecraft.net/texture/abc"}}}"#);
        assert_eq!(textures_of(&classic), Some(Skin { url: "http://textures.minecraft.net/texture/abc".into(), slim: false }));
        let slim = profile(r#"{"textures":{"SKIN":{"url":"https://x/s.png","metadata":{"model":"slim"}}}}"#);
        assert!(textures_of(&slim).unwrap().slim);
        assert_eq!(textures_of(&profile(r#"{"textures":{}}"#)), None);
        assert_eq!(textures_of(&json!({ "properties": [{ "name": "textures", "value": "%%%" }] })), None);
        assert_eq!(textures_of(&json!({})), None);
    }

    #[test]
    fn keeps_links_on_https() {
        assert_eq!(secure_url("http://ely.by/s.png").as_deref(), Some("https://ely.by/s.png"));
        assert_eq!(secure_url("https://ely.by/s.png").as_deref(), Some("https://ely.by/s.png"));
        assert_eq!(secure_url("file:///etc/passwd"), None);
        let hosts = ["textures.minecraft.net".to_string()];
        assert!(host_allowed(&hosts, "https://textures.minecraft.net/texture/abc"));
        assert!(!host_allowed(&hosts, "https://127.0.0.1/texture/abc"));
    }
}
