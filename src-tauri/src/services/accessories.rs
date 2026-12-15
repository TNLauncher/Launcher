//! Public, signed preview assets. IPC supplies an account and item ID, never a URL or file name.
use super::{
    cosmetics::{SignedCatalog, PUBLIC_KEY},
    skins::wardrobe_provider,
};
use crate::error::{AppError, Result};
use crate::minecraft::http::hex;
use crate::plugins::api::Accessories;
use crate::state::AppState;
use crate::storage;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::Duration;

const MAX_INDEX: usize = 1024 * 1024;
const MAX_MODEL: usize = 256 * 1024;
const SLOTS: [&str; 13] =
    ["head", "face", "neck", "chest", "back", "wings", "hands", "waist", "legs", "feet", "tail", "shoulders", "pets"];

fn invalid() -> AppError {
    AppError::Invalid("Invalid accessory data".into())
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && !id.starts_with('-')
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub(super) fn validate(items: &Accessories) -> Result<()> {
    if items.len() > SLOTS.len() || (items.contains_key("back") && items.contains_key("wings")) {
        return Err(invalid());
    }
    for (slot, item) in items {
        if let Some(color) = item.get("color") {
            let hex = color.as_str().and_then(|s| s.strip_prefix('#')).ok_or_else(invalid)?;
            if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(invalid());
            }
        }
        if !SLOTS.contains(&slot.as_str())
            || !item.get("id").and_then(|v| v.as_str()).is_some_and(valid_id)
            || item.keys().any(|k| k != "id" && k != "color")
        {
            return Err(invalid());
        }
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Catalog {
    format: String,
    revision: i32,
    items: Vec<Item>,
    #[serde(skip_deserializing)]
    offline: bool,
}

#[derive(Deserialize, Serialize)]
struct Item {
    id: String,
    name: String,
    slot: String,
    conflicts: Vec<String>,
    colorable: bool,
    sha256: String,
    size: usize,
}

impl Catalog {
    fn verify(bytes: &[u8], key: &str) -> Option<Self> {
        let signed: SignedCatalog = serde_json::from_slice(bytes).ok()?;
        let index: Self = serde_json::from_slice(&signed.verified_data(key)?).ok()?;
        let mut ids = HashSet::new();
        let mut sizes = HashMap::new();
        if index.format != "tn-accessories-v1" || index.revision < 1 {
            return None;
        }
        for item in &index.items {
            if !valid_id(&item.id)
                || !ids.insert(&item.id)
                || item.name.trim().is_empty()
                || item.name.chars().count() > 64
                || !item.name.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-'))
                || !SLOTS.contains(&item.slot.as_str())
                || item.conflicts.len() > SLOTS.len()
                || item.conflicts.iter().collect::<HashSet<_>>().len() != item.conflicts.len()
                || item.conflicts.iter().any(|s| !SLOTS.contains(&s.as_str()) || s == &item.slot)
                || item.sha256.len() != 64
                || !item.sha256.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                || !(1..=MAX_MODEL).contains(&item.size)
                || sizes.insert(&item.sha256, item.size).is_some_and(|n| n != item.size)
            {
                return None;
            }
        }
        Some(index)
    }

    pub(super) fn check_outfit(&self, items: &Accessories) -> Result<()> {
        if self.offline {
            return Err(AppError::Unsupported("Accessory catalog is offline".into()));
        }
        for (slot, chosen) in items {
            // Only the server knows whether a retired ID is unchanged in the destination slot.
            if let Some(item) = self.items.iter().find(|i| chosen["id"] == i.id) {
                if slot != &item.slot
                    || (!item.colorable && chosen.contains_key("color"))
                    || item.conflicts.iter().any(|s| items.contains_key(s))
                {
                    return Err(invalid());
                }
            }
        }
        Ok(())
    }
}

pub(crate) struct Source {
    base: String,
    key: String,
    client: reqwest::Client,
}

impl Source {
    pub(crate) fn new() -> Result<Self> {
        Ok(Self {
            base: "https://api.tnlauncher.fun/v1/accessories".into(),
            key: PUBLIC_KEY.into(),
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(5))
                .build()?,
        })
    }

    async fn get(&self, suffix: &str, limit: usize) -> Result<Vec<u8>> {
        let url = format!("{}/{suffix}", self.base);
        let mut response = self.client.get(&url).send().await?;
        if response.status() != 200 {
            return Err(AppError::Status { url, status: response.status().as_u16() });
        }
        if response.content_length().is_some_and(|n| n > limit as u64) {
            return Err(invalid());
        }
        let mut bytes = vec![];
        while let Some(chunk) = response.chunk().await? {
            if bytes.len() + chunk.len() > limit {
                return Err(invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}

fn catalog_paths(state: &AppState, id: &str) -> Result<(&'static str, &'static str)> {
    let (plugin, _) = wardrobe_provider(state, id)?;
    let account = plugin.manifest.contributes.account.as_ref().filter(|s| s.accessories)
        .ok_or_else(|| AppError::Unsupported("This provider does not support accessories".into()))?;
    Ok(if account.pets { ("catalog?pets=1", "catalog-pets.json") } else { ("catalog", "catalog.json") })
}

fn read(path: &Path, limit: usize) -> Option<Vec<u8>> {
    let mut bytes = vec![];
    fs::File::open(path).ok()?.take(limit as u64 + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() <= limit).then_some(bytes)
}

pub async fn catalog(state: &AppState, id: &str) -> Result<Catalog> {
    let (endpoint, file) = catalog_paths(state, id)?;
    let source = &state.accessories;
    let fresh = match source.get(endpoint, MAX_INDEX).await {
        Err(AppError::Status { status: 404, .. }) => {
            return Err(AppError::Unsupported("Server does not support accessories".into()));
        }
        response => response,
    };
    let path = state.paths.root.join("cache/accessories").join(file);
    // Serialize comparison and replacement so a slower request can't roll back the cache.
    let _guard = state.store_lock.lock().unwrap();
    let cached = read(&path, MAX_INDEX).and_then(|b| Catalog::verify(&b, &source.key));
    let fresh = fresh.and_then(|bytes| {
        let index = Catalog::verify(&bytes, &source.key).ok_or_else(invalid)?;
        if cached.as_ref().is_some_and(|old| index.revision < old.revision) {
            return Err(invalid());
        }
        fs::create_dir_all(path.parent().unwrap())?;
        storage::write_bytes(&path, &bytes)?;
        Ok(index)
    });
    fresh.or_else(|error| {
        let mut index = cached.ok_or(error)?;
        index.offline = true;
        Ok(index)
    })
}

pub async fn model(state: &AppState, id: &str, item_id: &str) -> Result<Model> {
    let (_, file) = catalog_paths(state, id)?;
    if !valid_id(item_id) {
        return Err(invalid());
    }
    let dir = state.paths.root.join("cache/accessories");
    let source = &state.accessories;
    let index = read(&dir.join(file), MAX_INDEX)
        .and_then(|b| Catalog::verify(&b, &source.key))
        .ok_or_else(invalid)?;
    let item = index.items.iter().find(|i| i.id == item_id).ok_or_else(invalid)?;
    let path = dir.join(format!("{}.json", item.sha256));
    if let Some(model) = read(&path, item.size).and_then(|b| item.decode(&b)) {
        return Ok(model);
    }
    let bytes = source.get(&format!("assets/{}", item.sha256), item.size).await?;
    let model = item.decode(&bytes).ok_or_else(invalid)?;
    let _guard = state.store_lock.lock().unwrap();
    let _ = storage::write_bytes(&path, &bytes);
    Ok(model)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    version: u8,
    texture: String,
    bones: Vec<Bone>,
    clips: HashMap<String, Clip>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Bone {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    attach_to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
    pivot: [f64; 3],
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation: Option<[f64; 3]>,
    cubes: Vec<Cube>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Cube {
    from: [f64; 3],
    size: [u16; 3],
    uv: [u16; 2],
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Clip {
    duration: f64,
    tracks: HashMap<String, Vec<[f64; 4]>>,
}

impl Item {
    fn decode(&self, bytes: &[u8]) -> Option<Model> {
        if bytes.len() != self.size || hex(&Sha256::digest(bytes)) != self.sha256 {
            return None;
        }
        let model: Model = serde_json::from_slice(bytes).ok()?;
        if model.version != 1
            || !(1..=16).contains(&model.bones.len())
            || !(1..=64).contains(&model.bones.iter().map(|b| b.cubes.len()).sum::<usize>())
        {
            return None;
        }
        let png = STANDARD.decode(&model.texture).ok()?;
        let texture = super::skins::decode_png(&png, 256)?;
        let parts: &[&str] = match self.slot.as_str() {
            "head" | "face" => &["head"],
            "chest" => &["body", "armL", "armR"],
            "hands" => &["armL", "armR"],
            "legs" | "feet" => &["legL", "legR"],
            _ => &["body"],
        };
        let bounded = |v: &[f64], limit: f64| v.iter().all(|n| n.abs() <= limit);
        let mut names = HashSet::new();
        for bone in &model.bones {
            match (bone.attach_to.as_deref(), bone.parent.as_deref()) {
                (Some(part), None) if parts.contains(&part) => {}
                (None, Some(parent)) if names.contains(parent) => {}
                _ => return None,
            }
            if !(1..=64).contains(&bone.name.len())
                || !bone.name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                || !names.insert(bone.name.as_str())
                || !bounded(&bone.pivot, 64.)
                || bone.rotation.is_some_and(|r| !bounded(&r, 360.))
            {
                return None;
            }
            for cube in &bone.cubes {
                let [w, h, d] = cube.size.map(u32::from);
                let [u, v] = cube.uv.map(u32::from);
                if !bounded(&cube.from, 64.)
                    || cube.size.iter().any(|n| !(1..=64).contains(n))
                    || u + (w + d) * 2 > texture.width()
                    || v + h + d > texture.height()
                {
                    return None;
                }
            }
        }
        for (name, clip) in &model.clips {
            if !matches!(name.as_str(), "idle" | "walk" | "fly")
                || !(0.01..=60.).contains(&clip.duration)
                || clip.tracks.is_empty()
            {
                return None;
            }
            for (bone, keys) in &clip.tracks {
                if !names.contains(bone.as_str())
                    || !(2..=256).contains(&keys.len())
                    || keys[0][0] != 0.
                    || keys.last()?[0] != clip.duration
                    || keys[0][1..] != keys.last()?[1..]
                    || keys.iter().any(|k| !(0.0..=clip.duration).contains(&k[0]) || !bounded(&k[1..], 360.))
                    || keys.windows(2).any(|p| p[0][0] as f32 >= p[1][0] as f32)
                {
                    return None;
                }
            }
        }
        Some(model)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::minecraft::http::tests::serve_responses;
    use crate::plugins::{bridge::Bridge, Registry};
    use crate::services::{account, skins};
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex, Weak};

    fn model_json() -> Value {
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbaImage::new(32, 32).write_to(&mut png, image::ImageFormat::Png).unwrap();
        json!({"version":1,"texture":STANDARD.encode(png.into_inner()),"clips":{},
            "bones":[{"name":"base","attachTo":"head","pivot":[0,0,0],
                "cubes":[{"from":[-4,-9,-4],"size":[8,1,8],"uv":[0,0]}]}]})
    }

    fn item(asset: &str) -> Value {
        json!({"id":"hat","slot":"head","name":"Hat","conflicts":["face"],"colorable":false,
            "size":asset.len(),"sha256":hex(&Sha256::digest(asset))})
    }

    fn sign(data: Value, key: &Ed25519KeyPair) -> String {
        let bytes = serde_json::to_vec(&data).unwrap();
        json!({"data":STANDARD.encode(&bytes),"signature":STANDARD.encode(key.sign(&bytes))}).to_string()
    }

    #[test]
    fn checks_index_type_signature_limits_and_geometry() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let public = STANDARD.encode(key.public_key());
        let asset = model_json();
        let entry = item(&asset.to_string());
        let mut index = json!({"format":"tn-accessories-v1","revision":1,"items":[entry]});
        let signed = sign(index.clone(), &key);
        let catalog = Catalog::verify(signed.as_bytes(), &public).unwrap();
        assert!(Catalog::verify(signed.as_bytes(), PUBLIC_KEY).is_none());
        assert!(Catalog::verify(include_bytes!("cosmetics-default.json"), PUBLIC_KEY).is_none());
        for selection in [
            json!({"head":{"id":"hat","color":"#001122"}}),
            json!({"feet":{"id":"hat"}}),
            json!({"head":{"id":"hat"},"face":{"id":"mask"}}),
        ] {
            assert!(catalog.check_outfit(&serde_json::from_value(selection).unwrap()).is_err());
        }
        for (field, value) in [
            ("format", json!("other")),
            ("version", json!("1.0")),
            ("revision", json!(0)),
            ("items", json!([entry, entry])),
        ] {
            let mut bad = index.clone();
            bad[field] = value;
            assert!(Catalog::verify(sign(bad, &key).as_bytes(), &public).is_none());
        }
        index["items"][0]["size"] = json!(MAX_MODEL + 1);
        assert!(Catalog::verify(sign(index, &key).as_bytes(), &public).is_none());

        assert!(catalog.items[0].decode(asset.to_string().as_bytes()).is_some());
        for (path, value) in [
            ("/version", json!(2)),
            ("/texture", json!("https://example.org")),
            ("/bones/0/attachTo", json!("body")),
            ("/bones/0/cubes/0/uv", json!([1, 0])),
            ("/bones/0/cubes", json!(vec![asset["bones"][0]["cubes"][0].clone(); 65])),
            ("/clips", json!({"fly":{"duration":1,"tracks":{"base":[[0,0,0,0],[1,0,1,0]]}}})),
            ("/bones", json!([{"name":"x","parent":"x","pivot":[0,0,0],"cubes":asset["bones"][0]["cubes"]}])),
        ] {
            let mut bad = asset.clone();
            *bad.pointer_mut(path).unwrap() = value;
            let file = bad.to_string();
            let entry: Item = serde_json::from_value(item(&file)).unwrap();
            assert!(entry.decode(file.as_bytes()).is_none(), "{path}");
        }
    }

    #[tokio::test]
    async fn bridge_round_trip_requires_a_live_catalog_and_the_same_account() {
        let root = std::env::temp_dir().join(format!("tn-accessories-{}", std::process::id()));
        let mut state = AppState::new(root.clone()).unwrap();
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        state.accessories.key = STANDARD.encode(key.public_key());
        let asset = model_json().to_string();
        let index =
            |revision| sign(json!({"format":"tn-accessories-v1","revision":revision,"items":[item(&asset)]}), &key);
        let (url, server) = serve_responses(vec![
            (404, String::new()),
            (503, String::new()),
            (200, index(2)),
            (200, asset.clone()),
            (200, index(2)),
            (200, index(2)),
            (200, index(1)),
            (200, "bad".into()),
            (404, String::new()),
            (503, String::new()),
            (200, index(2)),
        ]);
        state.accessories.base = url;
        let dir = state.paths.plugins_dir().join("test");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("main.js"), "").unwrap();
        let saved = Arc::new(Mutex::new(json!([])));
        let bridge = Arc::new_cyclic(|weak: &Weak<Bridge>| {
            let weak = weak.clone();
            let saved = saved.clone();
            Bridge::new(move |call| {
                assert_eq!(call.args[0]["data"]["sessionToken"], "test");
                if call.method == "wardrobe" {
                    assert_eq!(call.args[0]["pets"], true);
                }
                let mut rows = saved.lock().unwrap();
                let result = match call.method {
                    "wardrobe" => rows.clone(),
                    "setOutfit" => {
                        let mut row = call.args[2].clone();
                        row["slot"] = call.args[1].clone();
                        *rows = json!([row]);
                        Value::Null
                    }
                    _ => panic!("unexpected bridge call"),
                };
                weak.upgrade().unwrap().reply(call.id, Ok(result));
            })
        });
        bridge.listening();
        let load = |enabled| {
            let manifest = json!({"api":1,"id":"test","name":"Test","version":"1",
                "contributes":{"account":{"fields":[],"wardrobe":true,"accessories":enabled,"pets":enabled}}});
            fs::write(dir.join("manifest.json"), manifest.to_string()).unwrap();
            *state.plugins.write().unwrap() =
                Registry::load(&[(state.paths.plugins_dir(), false)], vec![], bridge.clone());
        };
        let id = "test-account";
        let account_file = state.paths.accounts_file();
        let player =
            json!({"id":id,"provider":"test","name":"Alex","uuid":"a".repeat(32),"data":{"sessionToken":"test"}});
        storage::write(&account_file, &json!({"accounts":[player]})).unwrap();
        let plain = json!({"name":"Set","skin":null,"cape":null,"elytra":null,"slim":false});
        let mut outfit = plain.clone();
        outfit["accessories"] = json!({"head":{"id":"hat"},"feet":{"id":"retired","color":"#1122ff"}});
        let save =
            |value: &Value| skins::set_outfit(&state, id, 0, Some(serde_json::from_value(value.clone()).unwrap()));

        load(false);
        assert!(save(&outfit).await.is_err());
        save(&plain).await.unwrap();
        assert!(saved.lock().unwrap()[0].get("accessories").is_none());
        *saved.lock().unwrap() = json!([]);
        load(true);
        assert!(skins::wardrobe(&state, id).await.unwrap().is_empty());
        assert!(matches!(catalog(&state, id).await, Err(AppError::Unsupported(_))));
        assert!(catalog(&state, id).await.is_err());
        assert!(!catalog(&state, id).await.unwrap().offline);
        assert!(model(&state, id, "../hat").await.is_err());
        assert!(model(&state, id, "hat").await.is_ok());
        save(&outfit).await.unwrap();
        let read = || skins::wardrobe(&state, id);
        assert_eq!(serde_json::to_value(read().await.unwrap()).unwrap()[0]["accessories"], outfit["accessories"]);
        outfit["accessories"] = json!({});
        save(&outfit).await.unwrap();
        assert_eq!(serde_json::to_value(read().await.unwrap()).unwrap()[0]["accessories"], json!({}));
        for bad in [
            json!(null),
            json!([]),
            json!({"x":{"id":"hat"}}),
            json!({"head":{"id":"../hat"}}),
            json!({"feet":{"id":"boots","color":null}}),
            json!({"head":{"id":"x","url":"file"}}),
            json!({"back":{"id":"bag"},"wings":{"id":"wings"}}),
        ] {
            saved.lock().unwrap()[0]["accessories"] = bad;
            assert!(read().await.is_err());
        }
        let older = catalog(&state, id).await.unwrap();
        assert!(older.offline && older.revision == 2);
        assert!(catalog(&state, id).await.unwrap().offline);
        assert!(matches!(catalog(&state, id).await, Err(AppError::Unsupported(_))));
        assert!(save(&outfit).await.is_err());
        let mut pending = std::pin::pin!(save(&outfit));
        assert!(futures_util::poll!(&mut pending).is_pending());
        account::remove(&state, id).unwrap();
        assert!(matches!(pending.await, Err(AppError::NotFound(_))));
        server.join().unwrap();

        storage::write(&account_file, &json!({"accounts":[player]})).unwrap();
        assert!(catalog(&state, id).await.unwrap().offline);
        assert!(model(&state, id, "hat").await.is_ok());
        let dir = root.join("cache/accessories");
        fs::write(dir.join(format!("{}.json", item(&asset)["sha256"].as_str().unwrap())), " ".repeat(asset.len()))
            .unwrap();
        assert!(model(&state, id, "hat").await.is_err());
        fs::write(dir.join("catalog-pets.json"), "invalid").unwrap();
        assert!(catalog(&state, id).await.is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires TNLauncher-Cosmetics content fixtures next to this checkout"]
    fn reads_shared_content() {
        let dir = Path::new("../../TNLauncher-Cosmetics/content/fixtures");
        let pem = fs::read_to_string(dir.join("catalog.pub")).unwrap();
        let key = pem.lines().nth(1).unwrap().strip_prefix("MCowBQYDK2VwAyEA").unwrap();
        let bytes = fs::read(dir.join("catalog.json")).unwrap();
        assert!(Catalog::verify(&bytes, PUBLIC_KEY).is_none());
        let catalog = Catalog::verify(&bytes, key).unwrap();
        assert!(!catalog.items.is_empty());
        for item in &catalog.items {
            let bytes = fs::read(dir.join(format!("{}.json", item.id))).unwrap();
            assert!(item.decode(&bytes).is_some(), "{}", item.id);
        }
    }
}
