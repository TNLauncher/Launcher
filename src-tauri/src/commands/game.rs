use crate::error::Result;
use crate::services::launcher::{self, LaunchEvent};
use crate::services::logs;
use crate::state::AppState;
use tauri::{ipc::Channel, AppHandle, Manager, State};

#[tauri::command]
/// `world`: a folder in the instance's `saves/` to open straight away; `None` = the title screen.
pub async fn launch(app: AppHandle, id: String, world: Option<String>, on_event: Channel<LaunchEvent>) -> Result<()> {
    launcher::launch(&app, &id, world.as_deref(), on_event).await
}

/// Stops a launch still installing; it then rejects with kind `cancelled`.
#[tauri::command]
pub fn cancel_launch(state: State<'_, AppState>, id: String) {
    launcher::cancel(&state, &id)
}

#[tauri::command]
pub fn stop_game(state: State<'_, AppState>, id: String) -> Result<()> {
    launcher::stop(&state, &id)
}

/// The last session's game output, for instances whose lines were not streamed this run.
#[tauri::command]
pub async fn read_game_log(app: AppHandle, id: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || logs::read_log(&app.state::<AppState>(), &id)).await?
}

/// The last session's crash report and JVM error file; empty when it wrote none.
#[tauri::command]
pub async fn read_crash_report(app: AppHandle, id: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || logs::crash_reports(&app.state::<AppState>(), &id)).await?
}
