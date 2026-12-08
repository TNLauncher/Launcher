use crate::error::Result;
use crate::models::{Instance, Settings};
use crate::services::account::{self, AccountView};
use crate::services::instances;
use crate::state::AppState;
use crate::storage;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    settings: Settings,
    /// The active account; `None` when not signed in.
    account: Option<AccountView>,
    instances: Vec<Instance>,
    mod_counts: HashMap<String, usize>,
    running: Vec<String>,
    data_dir: PathBuf,
}

/// Everything the UI needs to render, in one round trip.
#[tauri::command]
pub async fn get_state(app: tauri::AppHandle) -> Result<Snapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let list = instances::list(&state);
        let mut running: Vec<_> = state.running.lock().unwrap().iter().cloned().collect();
        running.sort_unstable();
        Ok(Snapshot {
            settings: storage::load_settings(&state),
            account: account::selected(&state),
            mod_counts: instances::mod_counts(&state, &list),
            instances: list,
            running,
            data_dir: state.paths.root.clone(),
        })
    }).await?
}
