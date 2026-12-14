use crate::error::{AppError, Result};
use crate::paths::Paths;
use crate::plugins::Registry;
use futures_util::future::{AbortHandle, Abortable};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::PathBuf;
use std::process::Child;
use std::sync::{Mutex, RwLock};
use std::time::{Instant, SystemTime};

/// Shared backend state, registered with `app.manage` and injected into commands.
pub struct AppState {
    pub paths: Paths,
    pub http: reqwest::Client,
    pub(crate) accessories: crate::services::accessories::Source,
    /// Serializes read-modify-write cycles on the JSON store.
    pub store_lock: Mutex<()>,
    /// Instance ids that are currently installing or running.
    pub running: Mutex<HashSet<String>>,
    pub mod_counts: Mutex<HashMap<String, (SystemTime, Instant, usize)>>,
    /// Live game processes by instance id; held so the UI can stop them.
    pub games: Mutex<HashMap<String, Child>>,
    /// Modpack imports in flight by project id; aborting one cancels it.
    pub imports: AbortableOperations,
    /// Launches still installing, by instance id; aborting one cancels it.
    pub launches: AbortableOperations,
    pub plugins: RwLock<Registry>,
}

impl AppState {
    pub fn new(root: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&root)?;
        let http = http_client()?;
        Ok(Self {
            paths: Paths { root },
            // Replaced in setup, where plugin folders and the window are known.
            plugins: RwLock::new(Registry::empty(std::sync::Arc::new(crate::plugins::bridge::Bridge::new(|_| {})))),
            http,
            accessories: crate::services::accessories::Source::new()?,
            store_lock: Mutex::new(()),
            running: Mutex::new(HashSet::new()),
            mod_counts: Mutex::new(HashMap::new()),
            games: Mutex::new(HashMap::new()),
            imports: AbortableOperations::default(),
            launches: AbortableOperations::default(),
        })
    }

    pub fn is_running(&self, id: &str) -> bool {
        self.running.lock().unwrap().contains(id)
    }
}

#[derive(Default)]
pub struct AbortableOperations {
    active: Mutex<HashMap<String, AbortHandle>>,
}

impl AbortableOperations {
    pub async fn run<T>(&self, id: &str, operation: impl Future<Output = Result<T>>) -> Result<T> {
        let (handle, registration) = AbortHandle::new_pair();
        {
            let mut active = self.active.lock().unwrap();
            if active.contains_key(id) {
                return Err(AppError::Conflict("This operation is already in progress".into()));
            }
            active.insert(id.into(), handle);
        }
        struct RemoveOnDrop<'a> {
            operations: &'a AbortableOperations,
            id: &'a str,
        }
        impl Drop for RemoveOnDrop<'_> {
            fn drop(&mut self) {
                self.operations.active.lock().unwrap().remove(self.id);
            }
        }
        let _active = RemoveOnDrop { operations: self, id };
        Abortable::new(operation, registration).await.unwrap_or(Err(AppError::Cancelled))
    }

    pub fn cancel(&self, id: &str) {
        if let Some(handle) = self.active.lock().unwrap().get(id) {
            handle.abort();
        }
    }
}

pub fn http_client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("thenofis/TNLauncher/", env!("CARGO_PKG_VERSION")))
        // A stalled connection would hang a download forever; erroring lets `http::fetch` retry it.
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{future::pending, task::Poll};

    #[tokio::test]
    async fn operation_keeps_its_slot_until_cancellation_finishes() {
        let operations = AbortableOperations::default();
        let mut first = std::pin::pin!(operations.run("same", pending::<Result<()>>()));
        assert!(matches!(futures_util::poll!(&mut first), Poll::Pending));
        operations.cancel("same");
        assert!(matches!(operations.run("same", async { Ok(()) }).await, Err(AppError::Conflict(_))));
        assert!(matches!(first.await, Err(AppError::Cancelled)));
        operations.run("same", async { Ok(()) }).await.unwrap();
    }
}
