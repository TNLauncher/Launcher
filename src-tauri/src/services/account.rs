//! Player accounts: any number of Microsoft or plugin-provided accounts, one of them selected.
//! Persisted in accounts.json.
use crate::error::{AppError, Result};
use crate::minecraft::{
    auth::{self, DeviceCode, Session},
    http,
};
use crate::plugins::{self, api::PluginSession};
use crate::state::AppState;
use crate::storage;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MICROSOFT: &str = "microsoft";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    /// `microsoft` or the id of the plugin that signed it in.
    pub provider: String,
    pub name: String,
    pub uuid: String,
    /// Microsoft tokens.
    #[serde(default)]
    pub microsoft: Option<auth::Account>,
    /// What the provider plugin keeps between sessions (its tokens).
    #[serde(default)]
    pub data: Value,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Accounts {
    pub selected: Option<String>,
    pub accounts: Vec<Account>,
}

/// Shown in the UI; no tokens.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountView {
    pub id: String,
    pub provider: String,
    /// "Microsoft" or the plugin's name.
    pub provider_name: String,
    pub name: String,
    pub uuid: String,
    pub selected: bool,
}

fn load(state: &AppState) -> Accounts {
    let path = state.paths.accounts_file();
    if path.exists() {
        return storage::read(&path);
    }
    // The single Microsoft sign-in of earlier builds.
    match storage::load_account(state) {
        Some(ms) => {
            // Derived, not random: this is rebuilt on every read until accounts.json is first written.
            let acc = Account { id: format!("microsoft-{}", ms.uuid), provider: MICROSOFT.into(), name: ms.name.clone(), uuid: ms.uuid.clone(), microsoft: Some(ms), data: Value::Null };
            Accounts { selected: Some(acc.id.clone()), accounts: vec![acc] }
        }
        None => Accounts::default(),
    }
}

fn update<R>(state: &AppState, f: impl FnOnce(&mut Accounts) -> Result<R>) -> Result<R> {
    let _guard = state.store_lock.lock().unwrap();
    let mut all = load(state);
    let out = f(&mut all)?;
    storage::write(&state.paths.accounts_file(), &all)?;
    Ok(out)
}

fn new_id() -> String {
    format!("{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos())
}

fn provider_name(state: &AppState, provider: &str) -> String {
    match provider {
        MICROSOFT => "Microsoft".into(),
        id => plugins::get(state, id).map(|p| p.manifest.name.clone()).unwrap_or_else(|_| id.into()),
    }
}

pub fn list(state: &AppState) -> Vec<AccountView> {
    let all = load(state);
    let selected = all.selected.as_deref().filter(|id| all.accounts.iter().any(|a| a.id == *id)).or_else(|| all.accounts.first().map(|a| a.id.as_str()));
    all.accounts
        .iter()
        .map(|a| AccountView {
            id: a.id.clone(),
            provider: a.provider.clone(),
            provider_name: provider_name(state, &a.provider),
            name: a.name.clone(),
            uuid: a.uuid.clone(),
            selected: selected == Some(&a.id),
        })
        .collect()
}

/// A stored account, tokens included; stays in Rust.
pub(crate) fn find(state: &AppState, id: &str) -> Result<Account> {
    load(state).accounts.into_iter().find(|a| a.id == id).ok_or_else(|| AppError::NotFound("Account not found".into()))
}

/// The account the next launch uses; `None` when not signed in.
pub fn selected(state: &AppState) -> Option<AccountView> {
    list(state).into_iter().find(|a| a.selected)
}

pub fn select(state: &AppState, id: &str) -> Result<()> {
    update(state, |all| {
        if !all.accounts.iter().any(|a| a.id == id) {
            return Err(AppError::NotFound("Account not found".into()));
        }
        all.selected = Some(id.into());
        Ok(())
    })
}

pub fn remove(state: &AppState, id: &str) -> Result<()> {
    update(state, |all| {
        all.accounts.retain(|a| a.id != id);
        if all.selected.as_deref() == Some(id) {
            all.selected = all.accounts.first().map(|a| a.id.clone());
        }
        Ok(())
    })
}

/// Adds (or, for the same provider and player, replaces) an account and selects it. Returns the player name.
fn add(state: &AppState, acc: Account) -> Result<String> {
    let name = acc.name.clone();
    update(state, |all| {
        if let Some(old) = all.accounts.iter().position(|a| a.provider == acc.provider && a.uuid == acc.uuid) {
            all.accounts.remove(old);
        }
        all.selected = Some(acc.id.clone());
        all.accounts.push(acc);
        Ok(name)
    })
}

/// Runs the Microsoft device-code flow.
pub async fn login_microsoft(state: &AppState, on_code: impl FnOnce(DeviceCode)) -> Result<String> {
    let ms = auth::login(&state.http, on_code).await?;
    add(state, Account { id: new_id(), provider: MICROSOFT.into(), name: ms.name.clone(), uuid: ms.uuid.clone(), microsoft: Some(ms), data: Value::Null })
}

/// Puts `acc` in place of the account with its id, keeping its spot in the list and whether it is selected.
fn replace(state: &AppState, acc: Account) -> Result<String> {
    let name = acc.name.clone();
    update(state, |all| {
        let i = all.accounts.iter().position(|a| a.id == acc.id && a.provider == acc.provider).ok_or_else(|| AppError::NotFound("Account not found".into()))?;
        all.accounts[i] = acc.clone();
        // The new identity may already be another account of this provider.
        all.accounts.retain(|a| a.id == acc.id || a.provider != acc.provider || a.uuid != acc.uuid);
        Ok(name)
    })
}

/// Signs in through an account provider plugin with its form's values; with `account`, that account of the plugin is
/// signed in again in place (an offline profile renamed, a password changed).
pub async fn login_plugin(state: &AppState, plugin: &str, fields: Value, account: Option<String>, create: bool) -> Result<String> {
    let p = plugins::enabled(state, plugin)?;
    if let Some(id) = &account {
        find(state, id).ok().filter(|a| a.provider == plugin).ok_or_else(|| AppError::NotFound("Account not found".into()))?;
    }
    if create && (account.is_some() || !p.manifest.contributes.account.as_ref().is_some_and(|s| s.registration)) {
        return Err(AppError::Invalid("Registration is unavailable".into()));
    }
    let login = p.account()?.login(fields, create).await?;
    let (name, uuid) = (check_name(&login.name)?, check_uuid(&login.uuid)?);
    let acc = Account { id: account.clone().unwrap_or_else(new_id), provider: plugin.into(), name, uuid, microsoft: None, data: login.data };
    if account.is_some() { replace(state, acc) } else { add(state, acc) }
}

/// Plugin answers become game arguments: keep them to what Minecraft accepts.
fn check_name(name: &str) -> Result<String> {
    if (1..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        Ok(name.into())
    } else {
        Err(AppError::Plugin(format!("Bad player name: {name}")))
    }
}

fn check_uuid(uuid: &str) -> Result<String> {
    let hex: String = uuid.chars().filter(|c| *c != '-').collect();
    if hex.len() == 32 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(hex.to_ascii_lowercase())
    } else {
        Err(AppError::Plugin(format!("Bad player UUID: {uuid}")))
    }
}

/// Session for the next launch: the selected account (refreshed if needed).
pub async fn session(state: &AppState) -> Result<(Session, String)> {
    let all = load(state);
    let acc = all
        .selected
        .as_ref()
        .and_then(|id| all.accounts.iter().find(|a| &a.id == id))
        .or_else(|| all.accounts.first())
        .cloned()
        .ok_or_else(|| AppError::Invalid("Sign in to a profile before launching".into()))?;
    if acc.provider == MICROSOFT {
        let ms = acc.microsoft.clone().ok_or_else(|| AppError::Invalid("Microsoft account has no tokens; sign in again".into()))?;
        if ms.fresh() {
            return Ok((ms.session(), acc.provider));
        }
        let ms = auth::refresh(&state.http, &ms).await?;
        let session = ms.session();
        update(state, |all| {
            if let Some(a) = all.accounts.iter_mut().find(|a| a.id == acc.id) {
                a.microsoft = Some(ms);
            }
            Ok(())
        })?;
        return Ok((session, acc.provider));
    }
    let plugin = plugins::enabled(state, &acc.provider)?;
    let s = match plugin.account()?.session(json!({ "name": acc.name, "uuid": acc.uuid, "data": acc.data })).await {
        Ok(s) => s,
        // The plugin bridge returns errors as text. Keep the saved sign-in for the next launch.
        Err(AppError::Plugin(message)) if message.starts_with("tnaccount.session: Network error:") => {
            let session = Session {
                name: check_name(&acc.name)?,
                uuid: check_uuid(&acc.uuid)?,
                token: "0".into(),
                user_type: "legacy",
                jvm_args: vec![],
            };
            return Ok((session, "offline".into()));
        }
        Err(e) => return Err(e),
    };
    Ok((plugin_session(state, &plugin, s, &acc.id).await?, acc.provider))
}

async fn plugin_session(state: &AppState, plugin: &plugins::Plugin, s: PluginSession, account_id: &str) -> Result<Session> {
    let user_type = match s.user_type.as_str() {
        "mojang" => "mojang",
        "legacy" => "legacy",
        other => return Err(AppError::Plugin(format!("Bad user type: {other}"))),
    };
    let (name, uuid) = (check_name(&s.name)?, check_uuid(&s.uuid)?);
    let mut jvm_args = vec![];
    if let Some(agent) = s.java_agent {
        if !plugin.manifest.permissions.jvm {
            return Err(AppError::Plugin(format!("{} may not load Java agents", plugin.manifest.name)));
        }
        if !plugin.may_download(&agent.url) {
            return Err(AppError::Invalid(format!("{} is not an allowed download", agent.url)));
        }
        let jar = state.paths.plugin_data_dir(&plugin.manifest.id).join("files").join(crate::paths::safe_file(&agent.filename)?);
        if let Some(expected) = &agent.sha256 {
            http::download_verified(&state.http, &agent.url, &jar, expected).await?;
        } else {
            http::download(&state.http, &agent.url, &jar, None).await?;
        }
        let options = if agent.options.is_empty() { String::new() } else { format!("={}", agent.options) };
        jvm_args.push(format!("-javaagent:{}{options}", jar.display()));
    }
    update(state, |all| {
        if let Some(a) = all.accounts.iter_mut().find(|a| a.id == account_id) {
            a.name = name.clone();
            a.data = s.data;
        }
        Ok(())
    })?;
    Ok(Session { name, uuid, token: s.token, user_type, jvm_args })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn tnaccount_network_failure_only_affects_one_launch() {
        use crate::plugins::{bridge::Bridge, Registry};
        use std::sync::{Arc, Weak};

        let root = std::env::temp_dir().join(format!("tn-offline-{}", new_id()));
        let state = AppState::new(root.clone()).unwrap();
        let dir = state.paths.plugins_dir().join("tnaccount");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("main.js"), "").unwrap();
        let manifest = json!({"api":1,"id":"tnaccount","name":"TN","version":"1","contributes":{"account":{"fields":[]}}});
        std::fs::write(dir.join("manifest.json"), manifest.to_string()).unwrap();
        let respond = |answer: std::result::Result<Value, String>| {
            let bridge = Arc::new_cyclic(|weak: &Weak<Bridge>| {
                let weak = weak.clone();
                Bridge::new(move |c| {
                    assert_eq!(c.method, "session");
                    assert_eq!(c.args[0]["data"]["sessionToken"], "saved");
                    weak.upgrade().unwrap().reply(c.id, answer.clone());
                })
            });
            bridge.listening();
            *state.plugins.write().unwrap() = Registry::load(&[(state.paths.plugins_dir(), false)], vec![], bridge);
        };
        let data = json!({"sessionToken":"saved"});
        add(&state, Account { id: new_id(), provider: "tnaccount".into(), name: "Alex".into(), uuid: "a".repeat(32), microsoft: None, data: data.clone() }).unwrap();
        respond(Err("Network error: error sending request for url (https://api.tnlauncher.fun/v1/game-sessions)".into()));
        let (offline, provider) = session(&state).await.unwrap();
        assert_eq!(provider, "offline");
        assert_eq!(offline.name, "Alex");
        assert_eq!(offline.uuid, "a".repeat(32));
        assert_eq!(offline.token, "0");
        assert_eq!(offline.user_type, "legacy");
        assert!(offline.jvm_args.is_empty());

        respond(Err("TNLauncher session expired. Sign in again.".into()));
        assert!(matches!(session(&state).await, Err(AppError::Plugin(_))));
        respond(Ok(json!({"name":"Alex","uuid":"a".repeat(32),"data":data,"token":"game","userType":"mojang"})));
        let (online, provider) = session(&state).await.unwrap();
        assert_eq!(provider, "tnaccount");
        assert_eq!(online.token, "game");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn account_actions_require_provider_support_and_preserve_the_session() {
        use crate::plugins::{bridge::Bridge, Registry};
        use crate::services::skins;
        use std::sync::{Arc, Weak};

        let root = std::env::temp_dir().join(format!("tn-provider-{}", new_id()));
        let state = AppState::new(root.clone()).unwrap();
        let dir = state.paths.plugins_dir().join("test");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("main.js"), "").unwrap();
        let bridge = Arc::new_cyclic(|weak: &Weak<Bridge>| {
            let weak = weak.clone();
            Bridge::new(move |c| {
                let player = json!({"name":"Alex","uuid":"a".repeat(32),"data":{"sessionToken":"saved"}});
                let result = match c.method {
                    "login" => {
                        assert_eq!(c.args, vec![json!({"username":"Alex"}), json!(true)]);
                        player
                    }
                    "wardrobe" => {
                        assert_eq!(c.args, vec![player]);
                        json!([{"slot":10,"name":"Default","slim":false,"skin":null,"cape":null,"elytra":null}])
                    }
                    "setOutfit" => {
                        assert_eq!(c.args, vec![player, json!(10), Value::Null]);
                        Value::Null
                    }
                    "setSkin" => {
                        assert_eq!(c.args, vec![player, Value::Null]);
                        Value::Null
                    }
                    "session" => {
                        assert_eq!(c.args, vec![player.clone()]);
                        let mut game = player;
                        game["token"] = json!("game");
                        game["userType"] = json!("mojang");
                        game
                    }
                    _ => panic!("Unexpected account call"),
                };
                weak.upgrade().unwrap().reply(c.id, Ok(result));
            })
        });
        bridge.listening();
        let load = |spec: Value| {
            let m = json!({"api":1,"id":"test","name":"Test","version":"1","contributes":{"account":spec}});
            std::fs::write(dir.join("manifest.json"), m.to_string()).unwrap();
            *state.plugins.write().unwrap() = Registry::load(&[(state.paths.plugins_dir(), false)], vec![], bridge.clone());
        };
        load(json!({"fields":[],"registration":true,"skinUpload":true,"wardrobe":true}));
        login_plugin(&state, "test", json!({"username":"Alex"}), None, true).await.unwrap();
        let id = selected(&state).unwrap().id;
        assert!(login_plugin(&state, "test", json!({}), Some(id.clone()), true).await.is_err());
        let (session, provider) = session(&state).await.unwrap();
        assert_eq!(session.token, "game");
        assert_eq!(provider, "test");
        skins::set_skin(&state, &id, None).await.unwrap();
        let rows = skins::wardrobe(&state, &id).await.unwrap();
        assert_eq!(rows[0].slot, 10);
        assert!(skins::set_outfit(&state, &id, 0, None).await.is_err());
        assert!(skins::set_outfit(&state, &id, 11, None).await.is_err());
        skins::set_outfit(&state, &id, 10, None).await.unwrap();
        load(json!({"fields":[]}));
        assert!(login_plugin(&state, "test", json!({}), None, true).await.is_err());
        assert!(skins::set_skin(&state, &id, None).await.is_err());
        assert!(skins::wardrobe(&state, &id).await.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn migrates_and_selects() {
        let root = std::env::temp_dir().join(format!("tn-accounts-{}", std::process::id()));
        let state = AppState::new(root.clone()).unwrap();
        assert!(selected(&state).is_none());
        let ms = auth::Account { name: "Steve".into(), uuid: "u".into(), token: "t".into(), expires_at: 0, refresh_token: "r".into() };
        storage::save_account(&state, Some(&ms)).unwrap();
        // The old single account shows up selected, and stays once accounts.json exists.
        let view = selected(&state).unwrap();
        assert_eq!((view.name.as_str(), view.provider_name.as_str()), ("Steve", "Microsoft"));
        select(&state, &view.id).unwrap();
        assert_eq!(list(&state).len(), 1);
        remove(&state, &view.id).unwrap();
        assert!(list(&state).is_empty() && selected(&state).is_none());
        assert!(select(&state, "nope").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn replaces_in_place() {
        let root = std::env::temp_dir().join(format!("tn-accounts-replace-{}", std::process::id()));
        let state = AppState::new(root.clone()).unwrap();
        let acc = |id: &str, name: &str| Account { id: id.into(), provider: "offline".into(), name: name.into(), uuid: format!("u-{name}"), microsoft: None, data: Value::Null };
        for (id, name) in [("a", "Alex"), ("b", "Bob"), ("c", "Cat")] {
            add(&state, acc(id, name)).unwrap();
        }
        select(&state, "c").unwrap();
        // Renaming "a" to Bob's identity keeps a's spot, drops the duplicate, and leaves the selection alone.
        replace(&state, acc("a", "Bob")).unwrap();
        let names: Vec<_> = list(&state).into_iter().map(|a| (a.id, a.name, a.selected)).collect();
        assert_eq!(names, [("a".into(), "Bob".into(), false), ("c".into(), "Cat".into(), true)]);
        assert!(replace(&state, acc("nope", "X")).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn checks_plugin_identity() {
        assert_eq!(check_uuid("069A79F4-44E9-4726-A5BE-FCA90E38AAF5").unwrap(), "069a79f444e94726a5befca90e38aaf5");
        assert!(check_uuid("not-a-uuid").is_err());
        assert!(check_name("Notch").is_ok());
        assert!(check_name("bad name --demo").is_err());
    }
}
