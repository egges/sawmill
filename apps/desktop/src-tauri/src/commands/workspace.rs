//! Opening, making, moving and forgetting workspaces.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use crate::devlog;
use crate::locations;
use crate::session::{Session, WorkspaceInfo};
use crate::workspaces::{self, WorkspaceEntry};

use super::*;

pub(super) fn install(app: &AppHandle, state: &AppState, session: Session) -> WorkspaceInfo {
    let mut guard = state.session.lock().unwrap();
    // The keychain may have been read while it opened, before the session
    // was here to be told who is signed in.
    session.refresh_person();
    let info = session.info();
    let old = guard.replace(session);
    drop(guard);
    // Stopping the old worker waits for a running sync, which may be stuck on
    // a slow network. Don't make the window wait for it.
    if let Some(old) = old {
        std::thread::spawn(move || drop(old));
    }
    update_settings(app, |s| {
        s.opened(Path::new(&info.path), &info.name, crate::util::now_ms())
    });
    info
}

/// The workspace that was open last time, if it still opens.
#[tauri::command]
pub async fn restore_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
) -> CmdResult<Option<WorkspaceInfo>> {
    let Some(path) = load_settings(&app).last_workspace else {
        return Ok(None);
    };
    if !path.exists() {
        return Ok(None);
    }
    let events = WindowEvents(app.clone());
    match blocking("restore_workspace", move || {
        Session::open_or_create(&path, events)
    })
    .await
    {
        Ok(session) => Ok(Some(install(&app, &state, session))),
        Err(e) => {
            eprintln!("couldn't reopen the last workspace: {e}");
            Ok(None)
        }
    }
}

#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    path: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let events = WindowEvents(app.clone());
    let session = blocking("open_workspace", move || Session::open_or_create(&path, events)).await?;
    Ok(install(&app, &state, session))
}

#[tauri::command]
pub async fn clone_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    path: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let events = WindowEvents(app.clone());
    let session = blocking("clone_workspace", move || {
        Session::clone_remote(url.trim(), &path, events)
    })
    .await?;
    Ok(install(&app, &state, session))
}

/// The folder new workspaces go in unless the user picks one; see `locations`.
pub(super) fn workspaces_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|d| d.join("workspaces"))
        .map_err(|e| format!("Can't find the app's data folder: {e}"))
}

/// Run `make` on a new folder; remove the folder again if that fails, so a
/// failed attempt doesn't leave "My Notes" behind and push the next try to
/// "My Notes 2".
fn in_new_folder(
    path: PathBuf,
    make: impl FnOnce(&std::path::Path) -> CmdResult<Session>,
) -> CmdResult<Session> {
    let result = make(&path);
    if result.is_err() && path.exists() {
        let _ = std::fs::remove_dir_all(&path);
    }
    result
}

/// Create a workspace called `name` in the default location.
#[tauri::command]
pub async fn create_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<WorkspaceInfo> {
    let session = new_local_workspace(&app, "create_workspace", name).await?;
    Ok(install(&app, &state, session))
}

pub(super) async fn new_local_workspace(
    app: &AppHandle,
    command: &'static str,
    name: String,
) -> CmdResult<Session> {
    let path = locations::new_workspace_dir(&workspaces_dir(app)?, &name);
    let events = WindowEvents(app.clone());
    blocking(command, move || {
        in_new_folder(path, |p| {
            let session = Session::open_or_create(p, events)?;
            // The folder name is a cleaned-up version; keep what they typed.
            if !name.trim().is_empty() {
                session.rename(&name)?;
            }
            Ok(session)
        })
    })
    .await
}

/// Join the workspace at `url`, keeping this device's copy in the default
/// location.
#[tauri::command]
pub async fn join_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> CmdResult<WorkspaceInfo> {
    let url = url.trim().to_string();
    let path = locations::new_workspace_dir(&workspaces_dir(&app)?, &locations::name_from_url(&url));
    let events = WindowEvents(app.clone());
    let session = blocking("join_workspace", move || {
        in_new_folder(path, |p| Session::clone_remote(&url, p, events))
    })
    .await?;
    Ok(install(&app, &state, session))
}

/// The open workspace, read fresh: its name may have changed with a sync.
#[tauri::command]
pub async fn workspace_info(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<WorkspaceInfo>> {
    let info = state.session.lock().unwrap().as_ref().map(Session::info);
    if let Some(info) = &info {
        update_settings(&app, |s| s.renamed(Path::new(&info.path), &info.name));
    }
    Ok(info)
}

/// Rename the open workspace on every device. Folders and remotes keep their
/// names.
#[tauri::command]
pub async fn rename_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<WorkspaceInfo> {
    let info = {
        let guard = state.session.lock().unwrap();
        guard.as_ref().ok_or("No workspace is open")?.rename(&name)?
    };
    update_settings(&app, |s| s.renamed(Path::new(&info.path), &info.name));
    Ok(info)
}

/// Show the open workspace's folder in Finder, Explorer or the file manager.
#[tauri::command]
pub async fn show_workspace_folder(state: State<'_, AppState>) -> CmdResult<()> {
    let (engine, _) = state.engine()?;
    blocking("show_workspace_folder", move || {
        tauri_plugin_opener::reveal_item_in_dir(engine.root()).map_err(text)
    })
    .await
}

#[tauri::command]
pub async fn close_workspace(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    if let Some(session) = state.session.lock().unwrap().take() {
        // Commits pending edits once a running sync is done; see `install`.
        std::thread::spawn(move || drop(session));
    }
    update_settings(&app, |s| s.last_workspace = None);
    Ok(())
}

/// The workspaces this device knows, most recently opened first.
#[tauri::command]
pub async fn list_workspaces(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Vec<WorkspaceEntry>> {
    let current = state
        .session
        .lock()
        .unwrap()
        .as_ref()
        .map(|s| s.engine.root().to_path_buf());
    let mut entries = load_settings(&app).entries();
    for entry in &mut entries {
        entry.current = current
            .as_deref()
            .is_some_and(|c| workspaces::same(c, Path::new(&entry.path)));
    }
    Ok(entries)
}

/// Take a workspace off the list. Its files stay where they are.
#[tauri::command]
pub async fn forget_workspace(app: AppHandle, path: PathBuf) -> CmdResult<()> {
    update_settings(&app, |s| s.forget(&path));
    devlog::info(
        "app",
        format!("Removed {} from the workspace list", path.display()),
    );
    Ok(())
}

/// The workspace listed at `from` is now in `to` (moved outside the app, or
/// on a drive that's mounted elsewhere): open it there.
#[tauri::command]
pub async fn locate_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    from: PathBuf,
    to: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    if !workspaces::is_workspace(&to) {
        return Err(format!("{} doesn't hold a workspace.", to.display()));
    }
    let events = WindowEvents(app.clone());
    let opened = to.clone();
    let session = blocking("locate_workspace", move || {
        Session::open_or_create(&opened, events)
    })
    .await?;
    devlog::info("app", format!("Located {} at {}", from.display(), to.display()));
    // Before `install`, which puts the new location first.
    update_settings(&app, |s| s.relocated(&from, &to));
    Ok(install(&app, &state, session))
}

/// Move the open workspace into a new folder inside `parent`, named after
/// the workspace. Its history and sync settings move with it. If the move
/// fails, the workspace reopens where it was; either way the window should
/// ask `workspace_info` what's open afterwards.
#[tauri::command]
pub async fn move_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    parent: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    relocate(&app, &state, &parent).await
}

pub(super) async fn relocate(app: &AppHandle, state: &AppState, parent: &Path) -> CmdResult<WorkspaceInfo> {
    let (from, name) = {
        let guard = state.session.lock().unwrap();
        let session = guard.as_ref().ok_or("No workspace is open")?;
        (session.engine.root().to_path_buf(), session.info().name)
    };
    let target = workspaces::move_target(&from, parent, &name)?;
    let session = state
        .session
        .lock()
        .unwrap()
        .take()
        .ok_or("No workspace is open")?;
    let events = WindowEvents(app.clone());
    let (old, new) = (from.clone(), target.clone());
    let (moved, reopened) = blocking("move_workspace", move || {
        // Stop syncing and watching first. This waits for a running sync
        // and commits pending edits, so nothing writes while files move.
        drop(session);
        devlog::info(
            "app",
            format!("Moving {} to {}", from.display(), target.display()),
        );
        let moved = workspaces::move_dir(&from, &target).map_err(text);
        let reopened = Session::open_or_create(if moved.is_ok() { &target } else { &from }, events);
        Ok((moved, reopened))
    })
    .await?;
    if moved.is_ok() {
        devlog::info("app", format!("Moved the workspace to {}", new.display()));
        update_settings(app, |s| s.relocated(&old, &new));
    }
    let info = reopened.map(|session| install(app, state, session));
    match moved {
        Ok(()) => info,
        Err(e) => {
            let message = format!("Couldn't move the workspace: {e}");
            devlog::error("app", &message);
            Err(message)
        }
    }
}
