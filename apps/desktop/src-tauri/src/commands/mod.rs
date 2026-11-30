//! What the window can ask the Rust side to do. Every command that touches
//! git runs on a blocking thread, so the window never waits on the main
//! thread for a sync to finish.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use docsync::SyncEngine;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::devlog;
use crate::person;
use crate::session::{self, Session};
use crate::worker::{Events, SyncState, SyncStatus};
use crate::workspaces::AppSettings;

mod dev;
mod github;
mod pages;
mod sync;
mod workspace;

pub use dev::*;
pub use github::*;
pub use pages::*;
pub use sync::*;
pub use workspace::*;

pub(crate) type CmdResult<T> = Result<T, String>;

/// Every space on this device is open at once, each with its own sync.
#[derive(Default)]
pub struct AppState {
    sessions: Mutex<Vec<Session>>,
    /// The spaces a check for a move by another device is running for; see
    /// [`follow_move`].
    following: Mutex<HashSet<PathBuf>>,
}

const NOT_OPEN: &str = "That workspace isn't open";

impl AppState {
    /// Signed in or out: new commits are by the new account.
    pub fn account_changed(&self) {
        for session in self.sessions.lock().unwrap().iter() {
            session.refresh_person();
            // Signing in may be what the workspace was waiting for.
            session.worker.sync_now();
        }
    }

    pub fn window_focused(&self) {
        for session in self.sessions.lock().unwrap().iter() {
            session.worker.focused();
        }
    }

    /// Run `f` on the open space whose folder is `workspace`.
    pub(crate) fn with<T>(&self, workspace: &Path, f: impl FnOnce(&mut Session) -> T) -> CmdResult<T> {
        let mut sessions = self.sessions.lock().unwrap();
        let session = sessions
            .iter_mut()
            .find(|s| s.engine.root() == workspace)
            .ok_or(NOT_OPEN)?;
        Ok(f(session))
    }

    /// Take the space out of the app, to close, move or delete it.
    fn take(&self, workspace: &Path) -> CmdResult<Session> {
        let mut sessions = self.sessions.lock().unwrap();
        let at = sessions
            .iter()
            .position(|s| s.engine.root() == workspace)
            .ok_or(NOT_OPEN)?;
        Ok(sessions.remove(at))
    }

    /// The space's engine and a way to tell its worker about edits, without
    /// holding the lock while git runs.
    pub(crate) fn engine(
        &self,
        workspace: &Path,
    ) -> CmdResult<(Arc<SyncEngine>, impl Fn() + Send + 'static)> {
        self.with(workspace, |s| (s.engine.clone(), s.worker.edit_notifier()))
    }
}

/// Sends a space's worker events to the window, saying which space.
struct WindowEvents {
    app: AppHandle,
    workspace: PathBuf,
}

impl WindowEvents {
    fn new(app: &AppHandle, workspace: &Path) -> Self {
        Self {
            app: app.clone(),
            workspace: workspace.to_path_buf(),
        }
    }
}

impl Events for WindowEvents {
    fn status(&self, status: &SyncStatus) {
        let event = json!({ "workspace": self.workspace, "status": status });
        let _ = self.app.emit("sync-status", event);
        // A sync may have brought a note that the workspace moved; offline
        // or refused too, since the old place may be gone once everyone has
        // moved.
        if matches!(
            status.state,
            SyncState::Synced | SyncState::Offline | SyncState::NoAccess
        ) {
            tauri::async_runtime::spawn(follow_move(self.app.clone(), self.workspace.clone()));
        }
    }
    fn workspace_changed(&self) {
        let _ = self.app.emit("workspace-changed", &self.workspace);
    }
    fn page_shower(&self) -> Box<dyn Fn(&str) + Send> {
        let (app, workspace) = (self.app.clone(), self.workspace.clone());
        Box::new(move |page| {
            let _ = app.emit("show-page", json!({ "workspace": workspace, "page": page }));
        })
    }
}

/// Run `f` on a blocking thread; a failure goes to the developer log too.
pub(crate) async fn blocking<T: Send + 'static>(
    command: &'static str,
    f: impl FnOnce() -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    let result = tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    if let Err(e) = &result {
        devlog::error("app", format!("{command} failed: {e}"));
    }
    result
}

pub(crate) fn text<E: ToString>(e: E) -> String {
    e.to_string()
}

// ---- app settings ------------------------------------------------------

/// Serialises reading and writing `settings.json`.
static SETTINGS: Mutex<()> = Mutex::new(());

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub(crate) fn load_settings(app: &AppHandle) -> AppSettings {
    let _guard = SETTINGS.lock().unwrap();
    settings_path(app)
        .map(|p| AppSettings::load(&p))
        .unwrap_or_default()
}

/// Change the settings and save them.
pub(crate) fn update_settings(app: &AppHandle, change: impl FnOnce(&mut AppSettings)) {
    let _guard = SETTINGS.lock().unwrap();
    let Some(path) = settings_path(app) else { return };
    let mut settings = AppSettings::load(&path);
    change(&mut settings);
    if let Err(e) = settings.save(&path) {
        devlog::warn("app", format!("Couldn't save {}: {e}", path.display()));
    }
}

/// At startup: the names the user chose for this device and themselves,
/// this install's person id (made on first start), and Git's own identity.
pub fn load_identity(app: &AppHandle) {
    let mut settings = load_settings(app);
    session::set_device_name(settings.device_name.as_deref());
    let local_id = match settings.person_id.clone() {
        Some(id) => id,
        None => {
            let id = person::new_local_id();
            update_settings(app, |s| s.person_id = Some(id.clone()));
            settings.person_id = Some(id.clone());
            id
        }
    };
    person::load(settings.person_name, local_id);
    if let Ok(git) = crate::git::find_git() {
        person::load_git_identity(git.binary());
    }
}

/// Choose the name new edits are by, on every workspace on this device. An
/// empty one goes back to the name from GitHub or Git.
#[tauri::command]
pub async fn set_person_name(app: AppHandle, state: State<'_, AppState>, name: String) -> CmdResult<()> {
    let kept = person::set_name(&name, crate::github::user().as_ref());
    update_settings(&app, |s| s.person_name = kept);
    for session in state.sessions.lock().unwrap().iter() {
        session.refresh_person();
    }
    Ok(())
}

/// Rename this device, for every workspace on it: the name shown with the
/// person's in conflict blocks. An empty name goes back to the computer's.
#[tauri::command]
pub async fn set_device_name(app: AppHandle, state: State<'_, AppState>, name: String) -> CmdResult<()> {
    let kept = session::set_device_name(Some(&name));
    update_settings(&app, |s| s.device_name = kept);
    for session in state.sessions.lock().unwrap().iter_mut() {
        session.device_renamed();
    }
    Ok(())
}
