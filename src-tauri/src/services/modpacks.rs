//! Modpack import for any content source: the source reads the archive's manifest into a `PackPlan`,
//! the launcher downloads its files and copies the archive's override folders over the game directory.
use crate::error::{AppError, Result};
use crate::minecraft::http::{self, Job};
use crate::models::{Instance, Loader, PackRef};
use crate::plugins::{
    self,
    api::{PackFile, PackPlan, ProjectKind, Version, VersionFilter},
    Plugin,
};
use crate::paths::safe_rel;
use crate::services::instances;
use crate::state::AppState;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Top-level archive files bigger than this are not handed to the source.
const MAX_MANIFEST: u64 = 16 * 1024 * 1024;

/// The pack's file list, kept in the instance so a repair knows what belongs there without the archive.
const PACK_FILES: &str = ".pack-files.json";

/// How often Downloads is checked for hand-downloaded files.
const MANUAL_POLL: Duration = Duration::from_secs(1);

/// Files downloaded so far; streamed to the UI.
#[derive(Clone, Serialize)]
pub struct ImportProgress {
    pub done: usize,
    pub total: usize,
    /// Files the user downloads by hand; empty for most packs.
    pub manual: Vec<ManualFile>,
}

/// A pack file whose author does not allow launchers: the user downloads it from `page` into Downloads.
#[derive(Clone, Serialize)]
pub struct ManualFile {
    pub name: String,
    pub page: String,
    /// Found in Downloads and copied into the instance.
    pub done: bool,
}

fn loader_of(plan: &PackPlan) -> Result<Loader> {
    match plan.loader.as_str() {
        "" => Ok(Loader::Vanilla),
        "fabric" => Ok(Loader::Fabric),
        "quilt" => Ok(Loader::Quilt),
        "forge" => Ok(Loader::Forge),
        "neoforge" => Ok(Loader::NeoForge),
        other => Err(AppError::Unsupported(format!("{other} modpacks are not supported"))),
    }
}

pub(crate) fn jobs(dir: &Path, allowed: &dyn Fn(&str) -> bool, files: &[PackFile]) -> Result<Vec<Job>> {
    files
        .iter()
        .map(|f| {
            let url = f.urls.iter().find(|u| allowed(u)).ok_or_else(|| AppError::Invalid(format!("No allowed download for {}", f.path)))?;
            Ok(Job { url: url.clone(), path: dir.join(safe_rel(&f.path)?), size: f.size, sha1: f.sha1.clone() })
        })
        .collect()
}

/// Splits pack files into the ones the launcher may download and the ones the user fetches by hand.
pub(crate) fn split_manual(files: Vec<PackFile>) -> (Vec<PackFile>, Vec<PackFile>) {
    files.into_iter().partition(|f| f.urls.is_empty() && f.page.is_some())
}

pub(crate) fn file_name(f: &PackFile) -> String {
    Path::new(&f.path).file_name().map_or(f.path.clone(), |n| n.to_string_lossy().into())
}

/// Copies each hand-downloaded file into `dir` as it appears, keeping Downloads available for a retry.
// shortcut: polls for exact file names, support renamed downloads if browsers routinely add a suffix.
async fn collect_manual(files: &[PackFile], downloads: Option<&Path>, dir: &Path, copied: &(dyn Fn(usize) + Sync)) -> Result<()> {
    if files.is_empty() {
        return Ok(());
    }
    let downloads = downloads.ok_or_else(|| AppError::NotFound("No Downloads folder to pick hand-downloaded files from".into()))?;
    let mut left: Vec<usize> = (0..files.len()).collect();
    loop {
        let mut still = vec![];
        for i in left {
            let file = &files[i];
            let name = file_name(file);
            let src = downloads.join(&name);
            // Browsers write to a temporary name and rename when done, so the final name means a whole file.
            if !src.is_file() {
                still.push(i);
                continue;
            }
            let out = dir.join(safe_rel(&file.path)?);
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let size = std::fs::copy(&src, &out)?;
            if file.size.is_some_and(|expected| size != expected) {
                return Err(AppError::Invalid(format!("{name} in Downloads has the wrong size")));
            }
            if let Some(expected) = &file.sha1 {
                if !http::sha1_file(&out).await?.eq_ignore_ascii_case(expected) {
                    return Err(AppError::Invalid(format!("{name} in Downloads does not match its checksum")));
                }
            }
            copied(i);
        }
        if still.is_empty() {
            return Ok(());
        }
        left = still;
        tokio::time::sleep(MANUAL_POLL).await;
    }
}

trait ReadSeek: Read + Seek + Send {}
impl<T: Read + Seek + Send> ReadSeek for T {}

/// A modpack archive: downloaded into memory, or a file the user picked (which may be gigabytes of worlds).
enum Archive {
    Bytes(Vec<u8>),
    File(PathBuf),
}

impl Archive {
    fn open(&self) -> Result<zip::ZipArchive<Box<dyn ReadSeek + '_>>> {
        let reader: Box<dyn ReadSeek> = match self {
            Self::Bytes(b) => Box::new(Cursor::new(b.as_slice())),
            Self::File(p) => Box::new(std::io::BufReader::new(std::fs::File::open(p)?)),
        };
        Ok(zip::ZipArchive::new(reader)?)
    }
}

/// Text files at the top of the archive and one folder down, which is where pack formats keep their manifest
/// (MultiMC exports wrap the instance in a folder).
fn root_files(archive: &Archive) -> Result<HashMap<String, String>> {
    let mut zip = archive.open()?;
    let mut out = HashMap::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let Ok(name) = entry.name().map(|n| n.into_owned()) else { continue };
        if entry.is_dir() || name.matches('/').count() > 1 || entry.size() > MAX_MANIFEST {
            continue;
        }
        let mut buf = String::new();
        // Binary files (icons) are not manifests: skip them.
        if entry.read_to_string(&mut buf).is_ok() {
            out.insert(name, buf);
        }
    }
    Ok(out)
}

fn extract_overrides(archive: &Archive, dir: &Path, prefixes: &[String]) -> Result<()> {
    let mut zip = archive.open()?;
    for prefix in prefixes {
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            let Some(name) = entry.enclosed_name() else { continue };
            let Ok(rel) = name.strip_prefix(prefix) else { continue };
            if entry.is_dir() || rel.as_os_str().is_empty() {
                continue;
            }
            let out: PathBuf = dir.join(rel);
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::io::copy(&mut entry, &mut std::fs::File::create(out)?)?;
        }
    }
    Ok(())
}

/// Image bytes as a `data:` URL; `None` for formats a webview may not sniff or icons too big to store.
fn icon_data_url(bytes: &[u8]) -> Option<String> {
    let mime = match bytes {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xFF, 0xD8, 0xFF, ..] => "jpeg",
        [b'G', b'I', b'F', ..] => "gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        _ => return None,
    };
    let url = format!("data:image/{mime};base64,{}", STANDARD.encode(bytes));
    (url.len() <= instances::MAX_ICON_LEN).then_some(url)
}

/// Deletes a half-installed instance dir unless disarmed: covers errors and cancels, which drop the future mid-await.
struct Cleanup<'a>(Option<&'a Path>);

impl Drop for Cleanup<'_> {
    fn drop(&mut self) {
        if let Some(dir) = self.0 {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

/// Installs `version` (an id) of a modpack project as a new instance, or its newest version when `None`.
/// [`cancel`] with the same project stops it.
pub async fn import(
    state: &AppState,
    source_id: &str,
    project: &str,
    version: Option<&str>,
    downloads: Option<&Path>,
    progress: &(dyn Fn(ImportProgress) + Sync),
) -> Result<Instance> {
    state.imports.run(project, install(state, source_id, project, version, downloads, progress)).await
}

/// Installs a modpack archive from disk as a new instance: the first enabled plugin that reads its
/// manifest (a content source's `planPack` or an importer) plans it. [`cancel`] with the path stops it.
pub async fn import_file(state: &AppState, path: &Path, downloads: Option<&Path>, progress: &(dyn Fn(ImportProgress) + Sync)) -> Result<Instance> {
    state.imports.run(&path.to_string_lossy(), install_file(state, path, downloads, progress)).await
}

async fn install_file(state: &AppState, path: &Path, downloads: Option<&Path>, progress: &(dyn Fn(ImportProgress) + Sync)) -> Result<Instance> {
    let archive = Archive::File(path.into());
    let root = root_files(&archive)?;
    for plugin in plugins::all_enabled(state) {
        let plan = match (&plugin.source, &plugin.importer) {
            (Some(source), _) => source.plan_pack(&root).await,
            (None, Some(importer)) => importer.plan(&root).await,
            (None, None) => continue,
        };
        // A plugin that does not know the format throws; the next one gets a try.
        if let Ok(plan) = plan {
            return unpack(state, &plugin, &archive, plan, None, String::new(), downloads, progress).await;
        }
    }
    Err(AppError::Unsupported("No plugin can read this archive. Install one that supports its format.".into()))
}

/// Stops the import of `project`, if one is running.
pub fn cancel(state: &AppState, project: &str) {
    state.imports.cancel(project);
}

/// A modpack version's archive and the plan its source reads from it.
struct Fetched {
    plugin: Arc<Plugin>,
    picked: Version,
    archive: Archive,
    plan: PackPlan,
}

/// Downloads the archive of the first version `pick` accepts (versions come newest first).
async fn fetch_pack(state: &AppState, source_id: &str, project: &str, pick: &(dyn Fn(&Version) -> bool + Sync)) -> Result<Fetched> {
    let plugin = plugins::enabled(state, source_id)?;
    let source = plugin.source()?;
    let filter = VersionFilter { kind: ProjectKind::Modpack, game_version: None, loader: None };
    let picked = source
        .versions(project, &filter)
        .await?
        .into_iter()
        .find(|v| pick(v))
        .ok_or_else(|| AppError::NotFound("This modpack has no version the launcher can run".into()))?;
    let file = picked.primary_file().ok_or_else(|| AppError::NotFound("This modpack version has no file".into()))?;
    if file.url.is_empty() {
        return Err(AppError::Unsupported("The author of this modpack does not allow launchers to download it.".into()));
    }
    if !plugin.may_download(&file.url) {
        return Err(AppError::Invalid(format!("{} is not an allowed download", file.url)));
    }
    let archive = Archive::Bytes(http::fetch_bytes(&state.http, &file.url).await?);
    let plan = source.plan_pack(&root_files(&archive)?).await?;
    Ok(Fetched { plugin: plugin.clone(), picked, archive, plan })
}

/// The files the instance's modpack ships, from the copy kept at import; packs imported before that are fetched once.
pub async fn pack_files(state: &AppState, inst: &Instance) -> Result<Option<(Arc<Plugin>, Vec<PackFile>)>> {
    let Some(pack) = &inst.pack else { return Ok(None) };
    let plugin = plugins::enabled(state, &pack.source)?;
    let saved = state.paths.instance_dir(&inst.id)?.join(PACK_FILES);
    if let Some(files) = std::fs::read(&saved).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
        return Ok(Some((plugin, files)));
    }
    let fetched = fetch_pack(state, &pack.source, &pack.project, &|v| v.number == pack.version).await?;
    std::fs::write(&saved, serde_json::to_vec(&fetched.plan.files)?)?;
    Ok(Some((plugin, fetched.plan.files)))
}

async fn install(
    state: &AppState,
    source_id: &str,
    project: &str,
    version: Option<&str>,
    downloads: Option<&Path>,
    progress: &(dyn Fn(ImportProgress) + Sync),
) -> Result<Instance> {
    let Fetched { plugin, picked, archive, plan } = fetch_pack(state, source_id, project, &|v| version.is_none_or(|id| v.id == id)).await?;
    // Kept locally so the row does not hit the source on every render; a missing icon is not worth failing over.
    let icon = match plugin.source()?.project(project).await.ok().and_then(|p| p.icon_url) {
        Some(url) => http::fetch_bytes(&state.http, &url).await.ok().and_then(|b| icon_data_url(&b)),
        None => None,
    };
    let pack = PackRef { source: source_id.into(), project: project.into(), version: picked.number.clone() };
    unpack(state, &plugin, &archive, plan, Some(pack), icon.unwrap_or_default(), downloads, progress).await
}

/// Creates the instance `plan` describes: downloads its files (from `plugin`'s download hosts), waits for the
/// hand-downloaded ones and copies the archive's overrides.
#[allow(clippy::too_many_arguments)]
async fn unpack(
    state: &AppState,
    plugin: &Plugin,
    archive: &Archive,
    mut plan: PackPlan,
    pack: Option<PackRef>,
    icon: String,
    downloads: Option<&Path>,
    progress: &(dyn Fn(ImportProgress) + Sync),
) -> Result<Instance> {
    let allowed = |url: &str| plugin.may_download(url);
    let loader = loader_of(&plan)?;
    let listed = serde_json::to_vec(&plan.files)?;
    let (manual, auto) = split_manual(std::mem::take(&mut plan.files));
    let instance = Instance { pack, icon, ..instances::new(&plan.name, &plan.game_version, loader, plan.loader_version.clone()) };
    let dir = state.paths.instance_dir(&instance.id)?;
    let mut cleanup = Cleanup(Some(&dir));

    let jobs = jobs(&dir, &allowed, &auto)?;
    let shown = Mutex::new(ImportProgress {
        done: 0,
        total: jobs.len(),
        manual: manual.iter().map(|f| ManualFile { name: file_name(f), page: f.page.clone().unwrap_or_default(), done: false }).collect(),
    });
    let update = |f: &dyn Fn(&mut ImportProgress)| {
        let mut p = shown.lock().unwrap();
        f(&mut p);
        progress(p.clone());
    };
    update(&|_| {});
    let ticked = |done: usize, total: usize| update(&|p| (p.done, p.total) = (done, total));
    let copied = |i: usize| update(&|p| p.manual[i].done = true);
    // The user fetches blocked files while the rest downloads.
    futures_util::try_join!(
        http::download_all(&state.http, jobs, http::Check::Size, &ticked),
        collect_manual(&manual, downloads, &dir, &copied)
    )?;
    extract_overrides(archive, &dir, &plan.overrides)?;
    std::fs::write(dir.join(PACK_FILES), listed)?;
    instances::add(state, &instance)?;
    cleanup.0 = None;
    Ok(instance)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_escaping_paths() {
        assert!(safe_rel("../evil.jar").is_err());
        assert!(safe_rel("/etc/passwd").is_err());
        assert!(safe_rel("mods/sodium.jar").is_ok());
    }

    #[test]
    fn skips_foreign_hosts() {
        let hosts = |u: &str| u.starts_with("https://cdn.modrinth.com/");
        let file = |url: &str| PackFile { path: "mods/a.jar".into(), urls: vec!["https://evil.com/a.jar".into(), url.into()], size: None, page: None, sha1: None };
        let dir = Path::new("/x");
        assert_eq!(jobs(dir, &hosts, &[file("https://cdn.modrinth.com/a.jar")]).unwrap()[0].url, "https://cdn.modrinth.com/a.jar");
        assert!(jobs(dir, &hosts, &[file("https://evil.com/b.jar")]).is_err());
        let traversal = PackFile { path: "../a.jar".into(), urls: vec!["https://cdn.modrinth.com/a.jar".into()], size: None, page: None, sha1: None };
        assert!(jobs(dir, &hosts, &[traversal]).is_err());
    }

    #[tokio::test]
    async fn copies_manual_downloads_and_keeps_originals() {
        let root = std::env::temp_dir().join(format!("tn-manual-{}", std::process::id()));
        let (dl, dir) = (root.join("dl"), root.join("inst"));
        std::fs::create_dir_all(&dl).unwrap();
        std::fs::write(dl.join("a.jar"), b"a").unwrap();
        let mut files = [PackFile { path: "mods/a.jar".into(), urls: vec![], size: Some(1), page: Some("https://x".into()), sha1: Some(http::sha1_file(&dl.join("a.jar")).await.unwrap()) }];
        let copied = Mutex::new(vec![]);
        collect_manual(&files, Some(&dl), &dir, &|i| copied.lock().unwrap().push(i)).await.unwrap();
        assert_eq!(*copied.lock().unwrap(), [0]);
        assert_eq!(std::fs::read(dir.join("mods/a.jar")).unwrap(), b"a");
        std::fs::write(dl.join("a.jar"), b"b").unwrap();
        assert!(collect_manual(&files, Some(&dl), &dir, &|_| panic!("wrong checksum")).await.is_err());
        files[0].size = Some(2);
        assert!(collect_manual(&files, Some(&dl), &dir, &|_| panic!("wrong size")).await.is_err());
        drop(Cleanup(Some(&dir)));
        assert_eq!(std::fs::read(dl.join("a.jar")).unwrap(), b"b");
        assert!(collect_manual(&files, None, &dir, &|_| {}).await.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn a_failed_download_does_not_wait_for_missing_manual_files() {
        use crate::plugins::{bridge::Bridge, Registry};
        let root = std::env::temp_dir().join(format!("tn-import-partial-{}", std::process::id()));
        let plugins = root.join("plugins");
        let downloads = root.join("downloads");
        std::fs::create_dir_all(plugins.join("imp")).unwrap();
        std::fs::create_dir_all(&downloads).unwrap();
        std::fs::write(downloads.join("manual.jar"), "keep").unwrap();
        let (url, server) = http::tests::serve_downloads(vec!["automatic"]);
        let manifest = serde_json::json!({
            "id": "imp", "name": "Imp", "version": "1", "api": 1,
            "permissions": { "downloads": [url] }, "contributes": { "importer": true },
        });
        std::fs::write(plugins.join("imp/manifest.json"), manifest.to_string()).unwrap();
        std::fs::write(plugins.join("imp/main.js"), "").unwrap();
        let state = AppState::new(root.clone()).unwrap();
        *state.plugins.write().unwrap() = Registry::load(&[(plugins, false)], vec![], Arc::new(Bridge::new(|_| {})));
        let plugin = plugins::enabled(&state, "imp").unwrap();
        let manual = |name: &str| PackFile { path: format!("mods/{name}"), urls: vec![], size: None, sha1: None, page: Some("https://example.test/".into()) };
        let plan = PackPlan {
            name: "Pack".into(), game_version: "1.21".into(), loader: String::new(), loader_version: String::new(), overrides: vec![],
            files: vec![
                manual("manual.jar"), manual("missing.jar"),
                PackFile { path: "mods/manual.jar/automatic.jar".into(), urls: vec![url], size: None, sha1: None, page: None },
            ],
        };
        let archive = Archive::Bytes(vec![]);
        let result = tokio::time::timeout(
            Duration::from_secs(3),
            unpack(&state, &plugin, &archive, plan, None, String::new(), Some(&downloads), &|_| {}),
        ).await.expect("the first download error must end the import");
        assert!(matches!(result, Err(AppError::Io(_))));
        server.join().unwrap();
        assert_eq!(std::fs::read_to_string(downloads.join("manual.jar")).unwrap(), "keep");
        assert!(instances::list(&state).is_empty());
        assert_eq!(std::fs::read_dir(root.join("instances")).unwrap().count(), 0);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sniffs_icons() {
        assert!(icon_data_url(b"\x89PNG\r\n").unwrap().starts_with("data:image/png;base64,"));
        assert!(icon_data_url(b"RIFF\0\0\0\0WEBPVP8").unwrap().starts_with("data:image/webp;"));
        assert!(icon_data_url(b"<svg/>").is_none());
    }

    #[tokio::test]
    async fn imports_archives_through_an_importer_plugin() {
        use crate::plugins::{bridge::Bridge, Registry};
        use std::io::Write;
        let root = std::env::temp_dir().join(format!("tn-import-file-{}", std::process::id()));
        let plugins = root.join("plugins");
        std::fs::create_dir_all(plugins.join("imp")).unwrap();
        std::fs::write(plugins.join("imp/manifest.json"), r#"{"id":"imp","name":"Imp","version":"1","api":1,"contributes":{"importer":true}}"#).unwrap();
        std::fs::write(plugins.join("imp/main.js"), "").unwrap();
        // A MultiMC-style zip: everything inside one folder.
        let archive = root.join("pack.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        for (name, body) in [("Old/mmc-pack.json", "{}"), ("Old/.minecraft/options.txt", "fov:1"), ("Old/.minecraft/config/deep/x.toml", "x")] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();

        let state = AppState::new(root.clone()).unwrap();
        // The plugin's frame: answers `plan` only for archives whose manifest it sees one folder down.
        let bridge: Arc<Bridge> = Arc::new_cyclic(|weak: &std::sync::Weak<Bridge>| {
            let weak = weak.clone();
            Bridge::new(move |c| {
                let seen = c.args[0].get("Old/mmc-pack.json").is_some() && c.args[0].get("Old/.minecraft/options.txt").is_none();
                let plan = serde_json::json!({ "name": "Old", "gameVersion": "1.12.2", "loader": "", "loaderVersion": "", "files": [], "overrides": ["Old/.minecraft"] });
                weak.upgrade().unwrap().reply(c.id, if seen && c.target == "importer" { Ok(plan) } else { Err("no".into()) });
            })
        });
        bridge.listening();
        *state.plugins.write().unwrap() = Registry::load(&[(plugins, false)], vec![], bridge);

        let inst = import_file(&state, &archive, None, &|_| {}).await.unwrap();
        assert_eq!((inst.name.as_str(), inst.version.as_str(), inst.pack.is_none()), ("Old", "1.12.2", true));
        let dir = state.paths.instance_dir(&inst.id).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("options.txt")).unwrap(), "fov:1");
        assert!(dir.join("config/deep/x.toml").is_file());
        assert_eq!(instances::list(&state).len(), 1);

        std::fs::write(&archive, "not a zip").unwrap();
        assert!(import_file(&state, &archive, None, &|_| {}).await.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn maps_loaders() {
        let plan = |l: &str| PackPlan { name: "p".into(), game_version: "1.21".into(), loader: l.into(), loader_version: String::new(), files: vec![], overrides: vec![] };
        assert_eq!(loader_of(&plan("")).unwrap(), Loader::Vanilla);
        assert_eq!(loader_of(&plan("quilt")).unwrap(), Loader::Quilt);
        assert_eq!(loader_of(&plan("neoforge")).unwrap(), Loader::NeoForge);
        assert!(loader_of(&plan("liteloader")).is_err());
    }
}
