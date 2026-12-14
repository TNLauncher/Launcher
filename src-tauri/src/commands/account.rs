use crate::error::Result;
use crate::minecraft::auth::DeviceCode;
use crate::services::account::{self, AccountView};
use crate::services::accessories;
use crate::services::skins::{self, SkinView};
use crate::plugins::api::{Outfit, WardrobeSlot};
use crate::state::AppState;
use serde_json::Value;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub fn list_accounts(state: State<'_, AppState>) -> Vec<AccountView> {
    account::list(&state)
}

#[tauri::command]
pub fn select_account(state: State<'_, AppState>, id: String) -> Result<()> {
    account::select(&state, &id)
}

#[tauri::command]
pub fn remove_account(state: State<'_, AppState>, id: String) -> Result<()> {
    account::remove(&state, &id)
}

/// Opens the Microsoft code page, sends the code to the UI, resolves with the player name once approved.
#[tauri::command]
pub async fn microsoft_login(app: AppHandle, state: State<'_, AppState>, on_code: Channel<DeviceCode>) -> Result<String> {
    account::login_microsoft(&state, |code| {
        let _ = app.opener().open_url(&code.verification_uri, None::<&str>);
        let _ = on_code.send(code);
    })
    .await
}

/// Signs in through an account provider plugin; `fields` are its form's values. With `account`, that account is
/// signed in again in place. Resolves with the player name.
#[tauri::command]
pub async fn plugin_login(state: State<'_, AppState>, plugin: String, fields: Value, account: Option<String>, create: Option<bool>) -> Result<String> {
    account::login_plugin(&state, &plugin, fields, account, create.unwrap_or(false)).await
}

/// The account's skin as a data URL; None when it has none.
#[tauri::command]
pub async fn account_skin(state: State<'_, AppState>, id: String) -> Result<Option<SkinView>> {
    skins::skin(&state, &id).await
}

#[tauri::command]
pub async fn set_account_skin(state: State<'_, AppState>, id: String, skin: Option<skins::SkinUpload>) -> Result<()> {
    skins::set_skin(&state, &id, skin).await
}

#[tauri::command]
pub async fn accessory_catalog(state: State<'_, AppState>, id: String) -> Result<accessories::Catalog> {
    accessories::catalog(&state, &id).await
}

#[tauri::command]
pub async fn accessory_model(state: State<'_, AppState>, id: String, item_id: String) -> Result<accessories::Model> {
    accessories::model(&state, &id, &item_id).await
}

#[tauri::command]
pub async fn wardrobe(state: State<'_, AppState>, id: String) -> Result<Vec<WardrobeSlot>> {
    skins::wardrobe(&state, &id).await
}

#[tauri::command]
pub async fn set_outfit(state: State<'_, AppState>, id: String, slot: u8, outfit: Option<Outfit>) -> Result<()> {
    skins::set_outfit(&state, &id, slot, outfit).await
}
