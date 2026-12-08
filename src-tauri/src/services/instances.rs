use crate::error::{AppError, Result};
use crate::minecraft::loader;
use crate::models::{Instance, InstanceSettings, Loader};
use crate::state::AppState;
use crate::storage;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

/// Launcher files of a running or past session, not part of the instance itself.
const SESSION_FILES: [&str; 2] = [".natives", "launcher.log"];

pub fn list(state: &AppState) -> Vec<Instance> {
    storage::load_instances(state)
}

pub fn get(state: &AppState, id: &str) -> Result<Instance> {
    list(state).into_iter().find(|i| i.id == id).ok_or_else(|| AppError::NotFound("Instance not found".into()))
}

pub async fn create(state: &AppState, name: &str, version: &str, loader: Loader, loader_version: Option<String>) -> Result<Instance> {
    let loader_version = match loader_version.filter(|v| !v.is_empty() && loader != Loader::Vanilla) {
        Some(v) => v,
        None => loader::latest(&state.http, version, loader).await?,
    };
    let instance = new(name, version, loader, loader_version);
    add(state, &instance)?;
    Ok(instance)
}

/// An instance with a fresh id; nothing is stored until `add`.
pub fn new(name: &str, version: &str, loader: Loader, loader_version: String) -> Instance {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let name = name.trim();
    Instance {
        id: format!("{nanos:x}"),
        name: if name.is_empty() { version.into() } else { name.into() },
        version: version.into(),
        loader,
        loader_version,
        created: super::now(),
        ..Default::default()
    }
}

pub fn add(state: &AppState, instance: &Instance) -> Result<()> {
    std::fs::create_dir_all(state.paths.mods_dir(&instance.id)?)?;
    storage::update_instances(state, |list| list.push(instance.clone()))
}

pub fn update(state: &AppState, id: &str, f: impl FnOnce(&mut Instance)) -> Result<()> {
    storage::update_instances(state, |list| list.iter_mut().find(|i| i.id == id).map(f))?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))
}

pub fn rename(state: &AppState, id: &str, name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("Name cannot be empty".into()));
    }
    update(state, id, |i| i.name = name.into())
}

/// Max size of a stored icon; the frontend downscales before sending.
pub const MAX_ICON_LEN: usize = 256 * 1024;

pub fn set_icon(state: &AppState, id: &str, icon: &str) -> Result<()> {
    if !(icon.is_empty() || icon.starts_with("data:image/")) || icon.len() > MAX_ICON_LEN {
        return Err(AppError::Invalid("Icon must be a small image".into()));
    }
    update(state, id, |i| i.icon = icon.into())
}

pub fn set_settings(state: &AppState, id: &str, settings: InstanceSettings) -> Result<()> {
    update(state, id, |i| i.settings = settings)
}

pub fn set_group(state: &AppState, id: &str, group: &str) -> Result<()> {
    update(state, id, |i| i.group = group.trim().into())
}

/// A copy of the instance with its files, named "<name> (copy)"; play time starts over.
pub fn copy(state: &AppState, id: &str) -> Result<Instance> {
    let src = get(state, id)?;
    let fresh = new(&format!("{} (copy)", src.name), &src.version, src.loader, src.loader_version.clone());
    let copy = Instance { id: fresh.id, name: fresh.name, created: fresh.created, last_played: 0, play_seconds: 0, ..src };
    let dir = state.paths.instance_dir(&copy.id)?;
    if let Err(e) = copy_dir(&state.paths.instance_dir(id)?, &dir, &SESSION_FILES) {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    add(state, &copy)?;
    Ok(copy)
}

/// Copies `from` into `to` recursively, leaving out top-level entries named in `skip`.
pub(crate) fn copy_dir(from: &Path, to: &Path, skip: &[&str]) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if skip.iter().any(|s| name == *s) {
            continue;
        }
        let (src, dst) = (entry.path(), to.join(&name));
        // Symlinks are copied as what they point to; a link loop would recurse, which game dirs do not have.
        if src.is_dir() {
            copy_dir(&src, &dst, &[])?;
        } else {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

pub fn delete(state: &AppState, id: &str) -> Result<()> {
    if state.is_running(id) {
        return Err(AppError::Conflict("Close the game before deleting this instance".into()));
    }
    let dir = state.paths.instance_dir(id)?;
    storage::update_instances(state, |list| list.retain(|i| i.id != id))?;
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

/// Number of enabled mod jars per instance.
pub fn mod_counts(state: &AppState, instances: &[Instance]) -> HashMap<String, usize> {
    let mut cache = state.mod_counts.lock().unwrap();
    let ids: std::collections::HashSet<_> = instances.iter().map(|instance| instance.id.as_str()).collect();
    cache.retain(|id, _| ids.contains(id.as_str()));
    instances
        .iter()
        .map(|i| {
            let count = (|| {
                let dir = state.paths.mods_dir(&i.id).ok()?;
                let modified = std::fs::metadata(&dir).and_then(|meta| meta.modified()).ok();
                if let (Some(modified), Some(&(previous, scanned, count))) = (modified, cache.get(&i.id)) {
                    // Coarse filesystem timestamps can hide several external edits in the same interval.
                    if previous == modified && scanned.elapsed() < std::time::Duration::from_secs(2) {
                        return Some(count);
                    }
                }
                cache.remove(&i.id);
                let count = std::fs::read_dir(dir).ok()?
                    .filter_map(|entry| entry.ok())
                    .filter(|entry| entry.file_name().to_string_lossy().ends_with(".jar"))
                    .count();
                if let Some(modified) = modified {
                    cache.insert(i.id.clone(), (modified, std::time::Instant::now(), count));
                }
                Some(count)
            })();
            (i.id.clone(), count.unwrap_or_default())
        })
        .collect()
}

/// Launch settings a fix may look at; never the environment, which may hold secrets.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchFacts {
    pub ram_mb: u32,
    /// The user set their own Java instead of the one the launcher picks.
    pub custom_java: bool,
}

pub fn launch_facts(state: &AppState, id: &str) -> Result<LaunchFacts> {
    let inst = get(state, id)?;
    let s = storage::load_settings(state).for_instance(&inst.settings);
    Ok(LaunchFacts { ram_mb: s.ram_mb, custom_java: !s.java_path.trim().is_empty() })
}

/// One change to an instance's launch, asked by a plugin. Each is checked here, whatever the plugin sent.
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    SetRam { mb: u32 },
    /// Back to the Java the launcher picks.
    AutoJava,
    /// The newest loader build for the instance's game version.
    UpdateLoader,
}

/// Returns what changed, for people.
pub async fn change(state: &AppState, id: &str, change: Change) -> Result<String> {
    if state.is_running(id) {
        return Err(AppError::Conflict("Close the game first".into()));
    }
    let inst = get(state, id)?;
    match change {
        Change::SetRam { mb } => {
            if !(1024..=65536).contains(&mb) {
                return Err(AppError::Invalid("Memory must be between 1 and 64 GB".into()));
            }
            update(state, id, |i| i.settings.ram_mb = Some(mb))?;
            Ok(format!("Memory set to {} GB", mb as f32 / 1024.0))
        }
        Change::AutoJava => {
            update(state, id, |i| i.settings.java_path = Some(String::new()))?;
            Ok("Using the Java the launcher picks".into())
        }
        Change::UpdateLoader => {
            let latest = loader::latest(&state.http, &inst.version, inst.loader).await?;
            if latest == inst.loader_version {
                return Err(AppError::Conflict(format!("{latest} is already the newest loader for Minecraft {}", inst.version)));
            }
            update(state, id, |i| i.loader_version = latest.clone())?;
            Ok(format!("Loader {} → {latest}", inst.loader_version))
        }
    }
}
