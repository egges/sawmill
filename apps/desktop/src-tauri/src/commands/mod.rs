//! What the window can ask the Rust side to do. Every command that touches
//! git runs on a blocking thread, so the window never waits on the main
//! thread for a sync to finish.

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use docsync::SyncEngine;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::devlog;
use crate::person;
use crate::session::{self, Session, WorkspaceInfo};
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

#[derive(Default)]
pub struct AppState {
    session: Mutex<Option<Session>>,
    /// A check for a move by another device is running; see [`follow_move`].
    following: AtomicBool,
}

impl AppState {
    /// Signed in or out: new commits are by the new account.
    pub fn account_changed(&self) {
        if let Some(session) = self.session.lock().unwrap().as_ref() {
            session.refresh_person();
            // Signing in may be what the workspace was waiting for.
            session.worker.sync_now();
        }
    }

    pub fn window_focused(&self) {
        if let Some(session) = self.session.lock().unwrap().as_ref() {
            session.worker.focused();
        }
    }

    /// The engine and a way to tell the worker about edits, without holding
    /// the lock while git runs.
    pub(crate) fn engine(&self) -> CmdResult<(Arc<SyncEngine>, impl Fn() + Send + 'static)> {
        let guard = self.session.lock().unwrap();
        let session = guard.as_ref().ok_or("No workspace is open")?;
        let engine = session.engine.clone();
        let notify = session.worker.edit_notifier();
        Ok((engine, notify))
    }
}

/// Sends worker events to the window.
struct WindowEvents(AppHandle);

impl Events for WindowEvents {
    fn status(&self, status: &SyncStatus) {
        let _ = self.0.emit("sync-status", status);
        // A sync may have brought a note that the workspace moved; offline
        // or refused too, since the old place may be gone once everyone has
        // moved.
        if matches!(
            status.state,
            SyncState::Synced | SyncState::Offline | SyncState::NoAccess
        ) {
            tauri::async_runtime::spawn(follow_move(self.0.clone()));
        }
    }
    fn workspace_changed(&self) {
        let _ = self.0.emit("workspace-changed", ());
    }
    fn page_shower(&self) -> Box<dyn Fn(&str) + Send> {
        let app = self.0.clone();
        Box::new(move |page| {
            let _ = app.emit("show-page", page);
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
pub async fn set_person_name(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<WorkspaceInfo> {
    let kept = person::set_name(&name, crate::github::user().as_ref());
    update_settings(&app, |s| s.person_name = kept);
    let guard = state.session.lock().unwrap();
    let session = guard.as_ref().ok_or("No workspace is open")?;
    session.refresh_person();
    Ok(session.info())
}

/// Rename this device, for every workspace on it: the name shown with the
/// person's in conflict blocks. An empty name goes back to the computer's.
#[tauri::command]
pub async fn set_device_name(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<WorkspaceInfo> {
    let kept = session::set_device_name(Some(&name));
    update_settings(&app, |s| s.device_name = kept);
    let mut guard = state.session.lock().unwrap();
    let session = guard.as_mut().ok_or("No workspace is open")?;
    session.device_renamed();
    Ok(session.info())
}
