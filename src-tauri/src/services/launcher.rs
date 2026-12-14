//! Install → spawn → watch. Progress streams over a Channel; game output and exit are global events.
use super::{instances, now, runtime};
use crate::error::{AppError, Result};
use crate::minecraft::http::Check;
use crate::minecraft::{command, install, java, loader, version, Progress, Stage};
use crate::models::{AfterLaunch, Instance, Loader, Settings};
use crate::state::AppState;
use crate::storage;
use serde::Serialize;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::thread::JoinHandle;
use tauri::{ipc::Channel, AppHandle, Emitter, Manager};


#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum LaunchEvent {
    Progress { stage: Stage, done: usize, total: usize },
    Started,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameExit {
    pub id: String,
    pub code: Option<i32>,
}

/// One line of game stdout/stderr.
#[derive(Clone, Serialize)]
pub struct GameLog<'a> {
    pub id: &'a str,
    pub line: &'a str,
    pub err: bool,
}

/// Marks an instance busy for as long as it lives; dropping it frees the instance.
pub(crate) struct RunningGuard {
    app: AppHandle,
    id: String,
}

impl RunningGuard {
    pub(crate) fn acquire(app: &AppHandle, id: &str) -> Result<Self> {
        if !app.state::<AppState>().running.lock().unwrap().insert(id.to_string()) {
            return Err(AppError::Conflict("This instance is already running".into()));
        }
        Ok(Self { app: app.clone(), id: id.to_string() })
    }
}

impl Drop for RunningGuard {
    fn drop(&mut self) {
        let state = self.app.state::<AppState>();
        let mut running = state.running.lock().unwrap();
        running.remove(&self.id);
    }
}

/// An instance with everything its launch needs on disk.
pub(crate) struct Prepared {
    pub inst: Instance,
    pub settings: Settings,
    pub version: serde_json::Value,
    pub java: PathBuf,
    pub installed: install::Installed,
}

/// Installs Java, the loader, libraries and assets of an instance; `check` decides how far existing files are trusted.
pub(crate) async fn prepare(state: &AppState, id: &str, check: Check, progress: Progress<'_>) -> Result<Prepared> {
    let mut inst = instances::get(state, id)?;
    let settings = storage::load_settings(state).for_instance(&inst.settings);
    // Instances saved without a loader version would hit `/loader/{game}//profile/json`.
    if inst.loader != Loader::Vanilla && inst.loader_version.is_empty() {
        let v = loader::latest(&state.http, &inst.version, inst.loader).await?;
        instances::update(state, id, |i| i.loader_version = v.clone())?;
        inst.loader_version = v;
    }
    let root = &state.paths.root;
    let natives = state.paths.instance_dir(id)?.join(".natives");
    let base = version::base(&state.http, root, &inst.version).await?;
    // Java follows the vanilla version; Forge/NeoForge installers need it before their profile exists.
    let java = match settings.java_path.trim() {
        "" => java::ensure(&state.http, root, &base, check, progress).await?,
        custom => PathBuf::from(custom),
    };
    let version = version::with_loader(&state.http, root, base, inst.loader, &inst.loader_version, &java, check, progress).await?;
    let installed = install::install(&state.http, root, &version, &natives, check, progress).await?;
    Ok(Prepared { inst, settings, version, java, installed })
}

/// Resolves when the game process has started; the guard then moves to the watcher thread.
/// `world`: a folder in `saves/` to open straight away.
/// [`cancel`] with the same id stops it while it installs.
pub async fn launch(app: &AppHandle, id: &str, world: Option<&str>, on_event: Channel<LaunchEvent>) -> Result<()> {
    // Before registering, so a second launch of a busy instance can't replace the first one's handle.
    let guard = RunningGuard::acquire(app, id)?;
    let state = app.state::<AppState>();
    state.launches.run(id, async {
        let result = run(app, id, world, on_event, guard).await;
        // Kept where `readLog` looks, so the Repair plugin can tell what broke before the game started.
        if let Err(e) = &result {
            if !matches!(e, AppError::Cancelled) {
                if let Ok(dir) = state.paths.instance_dir(id) {
                    let _ = std::fs::write(dir.join("launcher.log"), format!("TNLauncher: launch failed\n{e}\n"));
                }
            }
        }
        result
    }).await
}

/// Stops the launch of `id` if it is still installing; the game itself is stopped with [`stop`].
pub fn cancel(state: &AppState, id: &str) {
    state.launches.cancel(id);
}

fn apply_accessory_settings(args: &mut Vec<String>, settings: &Settings, inst: &Instance, provider: &str) {
    if settings.hide_other_accessories && provider == "tnaccount" && inst.version == "26.4" && inst.loader == Loader::Fabric {
        args.push("-Dtncosmetics.hideOtherAccessories=true".into());
    }
}

async fn run(app: &AppHandle, id: &str, world: Option<&str>, on_event: Channel<LaunchEvent>, guard: RunningGuard) -> Result<()> {
    let state = app.state::<AppState>();
    let root = &state.paths.root;
    let game_dir = state.paths.instance_dir(id)?;
    let natives = game_dir.join(".natives");
    let progress = |stage, done, total| {
        let _ = on_event.send(LaunchEvent::Progress { stage, done, total });
    };

    progress(Stage::Resolving, 0, 0);
    // Before the downloads, so an expired sign-in fails fast.
    let (mut session, provider) = super::account::session(&state).await?;
    let mut cosmetics_status = None;
    if let Some(w) = world {
        crate::paths::safe_file(w)?;
    }
    let inst = instances::get(&state, id)?;
    let (mut cmd, stdin, settings) = match &inst.runtime {
        Some(r) => {
            let settings = storage::load_settings(&state).for_instance(&inst.settings);
            let game = runtime::prepare(&state, &inst, r, &session, &settings, world, &progress).await?;
            (game.cmd, game.stdin, settings)
        }
        None => {
            let Prepared { inst, settings, version: v, java, installed } = prepare(&state, id, Check::Size, &progress).await?;
            if world.is_some() && !command::supports_quick_play(&v) {
                return Err(AppError::Unsupported("Opening a world from the launcher needs Minecraft 1.20 or newer".into()));
            }
            cosmetics_status = Some(super::cosmetics::prepare(&state, &inst, &provider, &mut session.jvm_args).await?);
            apply_accessory_settings(&mut session.jvm_args, &settings, &inst, &provider);
            let cmd = command::build(
                &v,
                &command::LaunchOptions {
                    java: &java,
                    root,
                    game_dir: &game_dir,
                    natives: &natives,
                    classpath: &installed.classpath,
                    session: &session,
                    ram_mb: settings.ram_mb.max(512),
                    jvm_args: &settings.jvm_args,
                    width: settings.width,
                    height: settings.height,
                    fullscreen: settings.fullscreen,
                    wrapper: &inst.settings.wrapper,
                    world,
                },
            );
            (cmd, None, settings)
        }
    };

    progress(Stage::Starting, 0, 0);
    let log = Arc::new(File::create(game_dir.join("launcher.log"))?);
    if let Some(status) = cosmetics_status {
        let _ = writeln!(&*log, "TNLauncher Cosmetics: {status}");
    }
    cmd.envs(inst.settings.env_vars()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if stdin.is_some() {
        cmd.stdin(Stdio::piped());
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW: output is piped to the launcher log
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Unsupported(format!("Could not start {:?}: {e}", cmd.get_program())))?;
    // The account goes over a pipe, never the command line; closing it tells the game it has all of it.
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        if let Err(e) = pipe.write_all(text.as_bytes()) {
            if child.kill().is_ok() {
                let _ = child.wait();
            }
            return Err(AppError::Unsupported(format!("Could not hand the account to the game: {e}")));
        }
    }

    let readers = [
        pipe(app, id, child.stdout.take().expect("piped"), log.clone(), false),
        pipe(app, id, child.stderr.take().expect("piped"), log.clone(), true),
    ];
    let started = now();
    register_game(&state, id, child, started, &log);
    let _ = on_event.send(LaunchEvent::Started);
    apply_after_launch(app, settings.after_launch);

    let (app, id) = (app.clone(), id.to_string());
    std::thread::spawn(move || {
        // Pipes close when the game exits; waiting on them first leaves the child free for `stop`.
        // ponytail: a grandchild that inherits the pipes keeps this open, track the pid if that shows up.
        readers.into_iter().for_each(|r| drop(r.join()));
        let state = app.state::<AppState>();
        let child = state.games.lock().unwrap().remove(&id);
        let code = child.and_then(|mut c| c.wait().ok()).and_then(|s| s.code());
        if let Err(e) = instances::update(&state, &id, |i| {
            i.last_played = started;
            i.play_seconds += now().saturating_sub(started);
        }) {
            let _ = writeln!(&*log, "TNLauncher: could not record the game session: {e}");
        }
        drop(guard);
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
        }
        let _ = app.emit(crate::events::GAME_EXIT, GameExit { id, code });
    });
    Ok(())
}

fn register_game(state: &AppState, id: &str, child: std::process::Child, started: u64, mut log: &File) {
    state.games.lock().unwrap().insert(id.to_string(), child);
    if let Err(e) = instances::update(state, id, |i| i.last_played = started) {
        let _ = writeln!(log, "TNLauncher: could not record the start time: {e}");
    }
}

/// Tees one output stream into `launcher.log` and the `game-log` event, line by line.
fn pipe(app: &AppHandle, id: &str, src: impl Read + Send + 'static, log: Arc<File>, err: bool) -> JoinHandle<()> {
    let (app, id) = (app.clone(), id.to_string());
    std::thread::spawn(move || {
        let mut reader = BufReader::new(src);
        let mut buf = Vec::new();
        while matches!(reader.read_until(b'\n', &mut buf), Ok(n) if n > 0) {
            let _ = (&*log).write_all(&buf);
            let line = String::from_utf8_lossy(&buf);
            let line = line.trim_end_matches(['\r', '\n']);
            let _ = app.emit(crate::events::GAME_LOG, GameLog { id: &id, line, err });
            buf.clear();
        }
    })
}

/// Kills the running game of an instance.
pub fn stop(state: &AppState, id: &str) -> Result<()> {
    let mut games = state.games.lock().unwrap();
    let child = games.get_mut(id).ok_or_else(|| AppError::NotFound("This instance is not running".into()))?;
    Ok(child.kill()?)
}

fn apply_after_launch(app: &AppHandle, action: AfterLaunch) {
    match action {
        AfterLaunch::Hide => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.hide();
            }
        }
        AfterLaunch::Close => app.exit(0),
        AfterLaunch::Keep => {}
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn hide_others_only_applies_to_supported_tnaccount_launches() {
        let inst = Instance { version: "26.4".into(), loader: Loader::Fabric, ..Default::default() };
        let mut args = vec![];
        let old: Settings = serde_json::from_str("{}").unwrap();
        apply_accessory_settings(&mut args, &old, &inst, "tnaccount");
        let settings: Settings = serde_json::from_str(r#"{"hideOtherAccessories":true}"#).unwrap();
        let settings = settings.for_instance(&inst.settings);
        apply_accessory_settings(&mut args, &settings, &inst, "offline");
        apply_accessory_settings(&mut args, &settings, &Instance { loader: Loader::Forge, ..inst.clone() }, "tnaccount");
        apply_accessory_settings(&mut args, &settings, &Instance { version: "26.3".into(), ..inst.clone() }, "tnaccount");
        assert!(args.is_empty());
        apply_accessory_settings(&mut args, &settings, &inst, "tnaccount");
        assert_eq!(args, ["-Dtncosmetics.hideOtherAccessories=true"]);
    }

    #[test]
    fn a_started_game_can_still_be_stopped_if_session_metadata_cannot_be_saved() {
        let root = std::env::temp_dir().join(format!("tn-start-save-error-{}", std::process::id()));
        let state = AppState::new(root.clone()).unwrap();
        let log_path = root.join("launcher.log");
        let log = File::create(&log_path).unwrap();
        let child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
        register_game(&state, "missing", child, now(), &log);
        let stopped = stop(&state, "missing");
        let mut child = state.games.lock().unwrap().remove("missing").unwrap();
        let _ = child.kill();
        child.wait().unwrap();
        stopped.unwrap();
        drop(log);
        assert!(std::fs::read_to_string(log_path).unwrap().contains("could not record the start time"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
