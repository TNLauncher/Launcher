//! Signed TNLauncher Cosmetics catalog. Only the reserved jar is managed. Other mods belong to the player.
use super::content::jar_files;
use crate::error::{AppError, Result};
use crate::minecraft::{http, loader::cmp_version};
use crate::models::{Instance, Loader};
use crate::state::AppState;
use crate::storage;
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::Duration;

const RELEASES: &str = "https://github.com/TNLauncher/Cosmetics/releases";
pub(super) const PUBLIC_KEY: &str = "2rrlK5sl/NESGbBKqarA+J/QGITkELQ/UqvT4xKVQmQ=";
// Keep the managed filename and cache across upgrades from TNLauncher 1.1.0.
const FILE: &str = "tnlauncher-skins.jar";
// Launcher 1.1.0 could install the 26.4 fallback without caching its catalog.
const SKINS_120_SHA256: &str = "0ac6c7e044a411f9d844afe2550d6842c471e737211dbea29d64c1f303531471";
const DEFAULT: &[u8] = include_bytes!("cosmetics-default.json");

#[derive(Deserialize, Serialize)]
pub(super) struct SignedCatalog {
    data: String,
    signature: String,
}

#[derive(Deserialize)]
struct Catalog {
    // The same key signs the separately versioned accessory index.
    format: Option<String>,
    version: String,
    variants: Vec<Variant>,
    legacy: Option<LegacyAgent>,
}

#[derive(Deserialize)]
struct LegacyAgent {
    games: Vec<String>,
    sha256: String,
}

#[derive(Deserialize)]
struct Variant {
    game: String,
    loaders: HashMap<Loader, String>,
    // Optional when loaders share a universal build for this Minecraft version.
    #[serde(default)]
    flavor: String,
    sha256: String,
}

impl SignedCatalog {
    pub(super) fn verified_data(&self, key: &str) -> Option<Vec<u8>> {
        let data = STANDARD.decode(&self.data).ok()?;
        let sig = STANDARD.decode(&self.signature).ok()?;
        UnparsedPublicKey::new(&ED25519, STANDARD.decode(key).ok()?).verify(&data, &sig).ok()?;
        Some(data)
    }

    fn verify(&self) -> Option<Catalog> {
        let c: Catalog = serde_json::from_slice(&self.verified_data(PUBLIC_KEY)?).ok()?;
        let numeric = |s: &str| s.split('.').all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        (c.format.is_none()
            && numeric(&c.version)
            && c.legacy
                .as_ref()
                .is_none_or(|a| hash(&a.sha256) && a.games.iter().all(|v| numeric(v) && v.starts_with("1.")))
            && c.variants.iter().all(|v| {
                numeric(&v.game)
                    && v.flavor.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                    && hash(&v.sha256)
            }))
        .then_some(c)
    }
}

impl Variant {
    fn url(&self, version: &str) -> String {
        let suffix = if self.flavor.is_empty() { String::new() } else { format!("-{}", self.flavor) };
        let prefix = if version == "1.2.0" { "tnskins" } else { "tncosmetics" };
        format!("{RELEASES}/download/v{version}/{prefix}-{version}%2B{}{suffix}.jar", self.game)
    }
}

impl Catalog {
    fn select(&self, inst: &Instance) -> Option<&Variant> {
        self.variants.iter().find(|v| {
            v.game == inst.version
                && v.loaders.get(&inst.loader).is_some_and(|min| cmp_version(&inst.loader_version, min).is_ge())
        })
    }
}

async fn latest(client: &reqwest::Client, cache: &Path, previous: &Catalog) -> Option<(SignedCatalog, Catalog)> {
    let fresh = fs::metadata(cache)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < Duration::from_secs(3600));
    if fresh {
        return None;
    }
    let bytes = client
        .get(format!("{RELEASES}/latest/download/cosmetics.json"))
        .timeout(Duration::from_secs(4))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .bytes()
        .await
        .ok()?;
    let signed: SignedCatalog = serde_json::from_slice(&bytes).ok()?;
    let catalog = signed.verify()?;
    cmp_version(&catalog.version, &previous.version).is_ge().then_some((signed, catalog))
}

fn conflict(mods: &Path) -> bool {
    jar_files(mods, false).iter().any(|(file, _)| {
        let name = file.to_ascii_lowercase();
        [
            "tncosmetics",
            "tnskins",
            "customskinloader",
            "offlineskins",
            "skinrestorer",
            "hdskins",
            "fabrictailor",
            "tlskincape",
        ]
        .iter()
        .any(|id| name.starts_with(id))
    })
}

pub(super) async fn prepare(
    state: &AppState,
    inst: &Instance,
    provider: &str,
    jvm_args: &mut Vec<String>,
) -> Result<String> {
    let mods = state.paths.mods_dir(&inst.id)?;
    let jar = mods.join(FILE);
    if mods.is_symlink() || jar.is_symlink() || (!jar.exists() && mods.join(format!("{FILE}.disabled")).exists()) {
        return Ok("disabled or linked".into());
    }
    let enabled = provider == "tnaccount";
    if !enabled && !jar.exists() {
        return Ok("not applicable".into());
    }
    let cache = state.paths.root.join("cache/skin-mods").join(format!("{}.json", inst.id));
    let cached = fs::read(&cache)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<SignedCatalog>(&bytes).ok())
        .and_then(|s| s.verify());
    let was_managed = cached.is_some();
    let bundled = serde_json::from_slice::<SignedCatalog>(DEFAULT)?
        .verify()
        .ok_or_else(|| AppError::Invalid("Invalid bundled cosmetics catalog".into()))?;
    let old = cached.as_ref().unwrap_or(&bundled);
    // A cached 1.1.0 catalog can still identify an installed mod but lacks the legacy agent.
    let baseline = if cmp_version(&old.version, &bundled.version).is_lt() { &bundled } else { old };
    let allowed = enabled && !conflict(&mods);
    let update = if allowed { latest(&state.http, &cache, baseline).await } else { None };
    let catalog = update.as_ref().map_or(baseline, |(_, c)| c);
    let variant = catalog.select(inst).filter(|_| allowed);
    let agent = catalog.legacy.as_ref().filter(|a| allowed && variant.is_none() && a.games.contains(&inst.version));
    let existing = if jar.exists() {
        let mut hash = Sha256::new();
        std::io::copy(&mut fs::File::open(&jar)?, &mut hash)?;
        let digest = http::hex(&hash.finalize());
        if digest == SKINS_120_SHA256 || old.variants.iter().chain(&catalog.variants).any(|v| v.sha256 == digest) {
            Some(digest)
        } else {
            // Preserve an unexpected file and never pass it to the game as a verified mod.
            let backup = mods.join(format!("{FILE}.unverified"));
            if !was_managed || backup.exists() {
                return Err(AppError::Conflict(format!("Unrecognized {FILE}. Move it out of mods before launching.")));
            }
            fs::rename(&jar, backup)?;
            None
        }
    } else {
        None
    };
    let compatible = (existing.as_deref() == Some(SKINS_120_SHA256) && inst.version == "26.4")
        || old.select(inst).into_iter().chain(variant).any(|v| Some(&v.sha256) == existing.as_ref());
    if existing.is_some() && (!compatible || variant.is_none()) {
        // Only remove a previously verified launcher copy when changing accounts, loaders or games.
        fs::remove_file(&jar)?;
    }
    let artifact = if let Some(a) = agent {
        let version = &catalog.version;
        let name = format!("tncosmetics-legacy-{version}.jar");
        let path = state.paths.root.join("cache/cosmetics").join(&a.sha256).join(&name);
        if path.is_symlink() || path.to_str().is_none_or(|s| s.contains('=')) {
            return Ok("cannot safely pass agent path to Java".into());
        }
        Some((format!("{RELEASES}/download/v{version}/{name}"), path, &a.sha256))
    } else {
        variant.map(|v| (v.url(&catalog.version), jar, &v.sha256))
    };
    if let Some((url, path, sha256)) = artifact {
        let download = http::download_verified(&state.http, &url, &path, sha256);
        match tokio::time::timeout(Duration::from_secs(10), download).await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => return Ok(format!("download failed ({e}), keeping existing setup")),
            Err(_) => return Ok("download timed out, keeping existing setup".into()),
        }
        if agent.is_some() {
            jvm_args.push(format!("-javaagent:{}", path.display()));
        }
    }
    if let Some((signed, _)) = &update {
        fs::create_dir_all(cache.parent().unwrap())?;
        storage::write(&cache, signed)?;
    }
    Ok(if agent.is_some() {
        format!("legacy agent v{}", catalog.version)
    } else if variant.is_some() {
        format!("active v{}", catalog.version)
    } else {
        "unsupported or another skin provider is installed".into()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn instance() -> Instance {
        Instance {
            id: "fixture".into(),
            loader: Loader::Fabric,
            version: "26.4".into(),
            loader_version: "0.20.1".into(),
            ..Default::default()
        }
    }

    fn fixture(name: &str) -> AppState {
        let path = std::env::temp_dir().join(format!("tn-skins-{name}-{}", std::process::id()));
        AppState::new(path).unwrap()
    }

    #[test]
    fn catalog_requires_a_valid_signature_and_supported_build() {
        let mut signed: SignedCatalog = serde_json::from_slice(DEFAULT).unwrap();
        let c = signed.verify().unwrap();
        let mut inst = instance();
        let current = c.select(&inst).unwrap();
        assert!(current.url(&c.version).ends_with("tncosmetics-1.4.0%2B26.4.jar"));
        assert!(current.url("1.2.0").ends_with("tnskins-1.2.0%2B26.4.jar"));
        let fabric: Variant =
            serde_json::from_str(r#"{"game":"1.21.1","loaders":{"fabric":"0.16.0"},"flavor":"fabric","sha256":""}"#)
                .unwrap();
        assert!(fabric.url("2.0.0").ends_with("tncosmetics-2.0.0%2B1.21.1-fabric.jar"));
        inst.loader_version = "0.20.0".into();
        assert!(c.select(&inst).is_none());
        for game in ["26.1", "26.1.1", "26.1.2", "26.2", "26.3", "26.4"] {
            inst.version = game.into();
            let build = c.variants.iter().find(|v| v.game == game).unwrap();
            for loader in [Loader::Fabric, Loader::Forge, Loader::NeoForge] {
                inst.loader_version = build.loaders[&loader].clone();
                inst.loader = loader;
                assert_eq!(c.select(&inst).unwrap().sha256, build.sha256);
            }
        }
        inst.version = "1.21.1".into();
        assert!(c.select(&inst).is_none());
        let games = &c.legacy.as_ref().unwrap().games;
        assert_eq!(games.len(), 47);
        for game in ["1.12.2", "1.13", "1.13.1", "1.16.5", "1.20.1", "1.21.11"] {
            assert!(games.iter().any(|v| v == game));
        }
        assert!(!games.iter().any(|v| v == "1.12.1" || v == "1.21.11-pre1"));
        signed.data = STANDARD.encode(br#"{"version":"9.9.9","variants":[]}"#);
        assert!(signed.verify().is_none());
    }

    #[tokio::test]
    async fn respects_opt_out_other_accounts_and_existing_mods() {
        let state = fixture("skip");
        let inst = instance();
        let mods = state.paths.mods_dir(&inst.id).unwrap();
        fs::create_dir_all(&mods).unwrap();
        for provider in ["microsoft", "offline", "elyby"] {
            assert_eq!(prepare(&state, &inst, provider, &mut vec![]).await.unwrap(), "not applicable");
        }
        for file in [
            "tnlauncher-skins.jar.disabled",
            "CustomSkinLoader_Universal.jar",
            "tnskins-manual.jar",
            "tncosmetics-manual.jar",
        ] {
            fs::write(mods.join(file), "manual").unwrap();
            prepare(&state, &inst, "tnaccount", &mut vec![]).await.unwrap();
            assert!(!mods.join(FILE).exists());
            assert_eq!(fs::read(mods.join(file)).unwrap(), b"manual");
            fs::remove_file(mods.join(file)).unwrap();
        }
        fs::write(mods.join(FILE), "unknown").unwrap();
        assert!(prepare(&state, &inst, "offline", &mut vec![]).await.is_err());
        assert_eq!(fs::read(mods.join(FILE)).unwrap(), b"unknown");
        fs::remove_dir_all(&state.paths.root).unwrap();
    }

    #[tokio::test]
    #[ignore = "downloads the published catalog and mod"]
    async fn published_mod_installs_reuses_and_retires() {
        let state = fixture("live");
        let mut inst = instance();
        let jar = state.paths.mods_dir(&inst.id).unwrap().join(FILE);
        let legacy = format!("{RELEASES}/download/v1.2.0/tnskins-1.2.0%2B26.4.jar");
        http::download_verified(&state.http, &legacy, &jar, SKINS_120_SHA256).await.unwrap();
        let status = prepare(&state, &inst, "tnaccount", &mut vec![]).await.unwrap();
        assert!(status.starts_with("active v"), "{status}");
        let cache = state.paths.root.join("cache/skin-mods/fixture.json");
        let catalog = serde_json::from_slice::<SignedCatalog>(&fs::read(cache).unwrap()).unwrap().verify().unwrap();
        assert_eq!(http::hex(&Sha256::digest(fs::read(&jar).unwrap())), catalog.select(&inst).unwrap().sha256);
        let modified = jar.metadata().unwrap().modified().unwrap();
        prepare(&state, &inst, "tnaccount", &mut vec![]).await.unwrap();
        assert_eq!(jar.metadata().unwrap().modified().unwrap(), modified);
        fs::write(&jar, "damaged").unwrap();
        prepare(&state, &inst, "tnaccount", &mut vec![]).await.unwrap();
        assert_eq!(fs::read(jar.with_extension("jar.unverified")).unwrap(), b"damaged");
        assert_eq!(http::hex(&Sha256::digest(fs::read(&jar).unwrap())), catalog.select(&inst).unwrap().sha256);
        inst.loader = Loader::Vanilla;
        prepare(&state, &inst, "tnaccount", &mut vec![]).await.unwrap();
        assert!(!jar.exists());
        inst.version = "1.12.2".into();
        let mut args = vec![String::from("-javaagent:authlib.jar")];
        let status = prepare(&state, &inst, "tnaccount", &mut args).await.unwrap();
        assert!(status.starts_with("legacy agent"), "{status}");
        assert_eq!(args.len(), 2);
        let path = Path::new(args[1].strip_prefix("-javaagent:").unwrap());
        assert_eq!(http::hex(&Sha256::digest(fs::read(path).unwrap())), catalog.legacy.unwrap().sha256);
        assert!(!jar.exists());
        let modified = path.metadata().unwrap().modified().unwrap();
        for (loader, game) in [
            (Loader::Forge, "1.12.2"),
            (Loader::LiteLoader, "1.12.2"),
            (Loader::Fabric, "1.16.5"),
            (Loader::Quilt, "1.20.1"),
            (Loader::NeoForge, "1.21.11"),
        ] {
            inst.loader = loader;
            inst.version = game.into();
            let mut next = vec![];
            prepare(&state, &inst, "tnaccount", &mut next).await.unwrap();
            assert_eq!(next, args[1..]);
            assert_eq!(path.metadata().unwrap().modified().unwrap(), modified);
        }
        let mut offline = vec![];
        prepare(&state, &inst, "offline", &mut offline).await.unwrap();
        assert!(offline.is_empty());
        inst.version = "1.12.1".into();
        let mut args = vec![];
        prepare(&state, &inst, "tnaccount", &mut args).await.unwrap();
        assert!(args.is_empty());
        fs::remove_dir_all(&state.paths.root).unwrap();
    }
}
