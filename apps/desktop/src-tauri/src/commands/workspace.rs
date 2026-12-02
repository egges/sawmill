//! Opening, making, moving and forgetting workspaces.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use crate::devlog;
use crate::locations;
use crate::session::{Session, WorkspaceInfo};
use crate::workspaces::{self, WorkspaceEntry};

use super::*;

/// Add an opened space to the app (or put it in place of the one in the same
/// folder) and to this device's list.
pub(super) fn install(app: &AppHandle, state: &AppState, session: Session) -> WorkspaceInfo {
    // The keychain may have been read while it opened, before the session
    // was here to be told who is signed in.
    session.refresh_person();
    let info = session.info();
    let mut sessions = state.sessions.lock().unwrap();
    let old = match sessions
        .iter()
        .position(|s| s.engine.root() == session.engine.root())
    {
        Some(at) => Some(std::mem::replace(&mut sessions[at], session)),
        None => {
            sessions.push(session);
            None
        }
    };
    drop(sessions);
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

/// Open every space on this device's list that isn't open yet, side by
/// side, and return the list. One that doesn't open stays closed and shows
/// as such; the others open regardless.
#[tauri::command]
pub async fn open_workspaces(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Vec<WorkspaceEntry>> {
    let closed: Vec<PathBuf> = load_settings(&app)
        .entries()
        .into_iter()
        .filter(|e| !e.missing && !is_open(&state, Path::new(&e.path)))
        .map(|e| PathBuf::from(e.path))
        .collect();
    let opening: Vec<_> = closed
        .into_iter()
        .map(|path| {
            let events = WindowEvents::new(&app, &path);
            tauri::async_runtime::spawn_blocking(move || {
                Session::open_or_create(&path, events)
                    .map_err(|e| devlog::error("app", format!("Couldn't open {}: {e}", path.display())))
            })
        })
        .collect();
    for opened in opening {
        if let Ok(Ok(session)) = opened.await {
            install(&app, &state, session);
        }
    }
    Ok(entries(&app, &state))
}

fn is_open(state: &AppState, path: &Path) -> bool {
    state
        .sessions
        .lock()
        .unwrap()
        .iter()
        .any(|s| workspaces::same(s.engine.root(), path))
}

/// This device's list, with what's open of it.
fn entries(app: &AppHandle, state: &AppState) -> Vec<WorkspaceEntry> {
    let sessions = state.sessions.lock().unwrap();
    let mut entries = load_settings(app).entries();
    for entry in &mut entries {
        if let Some(session) = sessions
            .iter()
            .find(|s| workspaces::same(s.engine.root(), Path::new(&entry.path)))
        {
            let info = session.info();
            // The window names a space by its folder as the app opened it.
            entry.path = info.path.clone();
            entry.name = info.name.clone();
            entry.info = Some(info);
        }
    }
    entries
}

/// Whether the window has to ask the person before it opens the folder
/// `path`; see [`workspaces::AppSettings::asks_trust`].
#[tauri::command]
pub async fn workspace_asks_trust(app: AppHandle, path: PathBuf) -> CmdResult<bool> {
    Ok(load_settings(&app).asks_trust(&path))
}

/// Refuse a folder that holds a workspace from elsewhere, unless the person
/// said they trust it. Every command that opens a folder the person chose
/// goes through this, before Git runs in it.
fn check_trust(app: &AppHandle, path: &Path, trusted: bool) -> CmdResult<()> {
    if trusted || !load_settings(app).asks_trust(path) {
        return Ok(());
    }
    Err(format!(
        "{} isn't on this device's list of workspaces. It opens once you've said you trust \
         the folder.",
        path.display()
    ))
}

/// Open the space in `path`, or make one there if the folder is empty.
/// `trusted`: the person agreed to open a workspace from elsewhere.
#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    path: PathBuf,
    trusted: bool,
) -> CmdResult<WorkspaceInfo> {
    check_trust(&app, &path, trusted)?;
    let events = WindowEvents::new(&app, &path);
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
    let events = WindowEvents::new(&app, &path);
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
    let events = WindowEvents::new(app, &path);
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
    let events = WindowEvents::new(&app, &path);
    let session = blocking("join_workspace", move || {
        in_new_folder(path, |p| Session::clone_remote(&url, p, events))
    })
    .await?;
    Ok(install(&app, &state, session))
}

/// A space, read fresh: its name may have changed with a sync.
#[tauri::command]
pub async fn workspace_info(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let info = state.with(&workspace, |s| s.info())?;
    update_settings(&app, |s| s.renamed(Path::new(&info.path), &info.name));
    Ok(info)
}

/// Rename a space on every device. Folders and remotes keep their names.
#[tauri::command]
pub async fn rename_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    name: String,
) -> CmdResult<WorkspaceInfo> {
    let info = state.with(&workspace, |s| s.rename(&name))??;
    update_settings(&app, |s| s.renamed(Path::new(&info.path), &info.name));
    Ok(info)
}

/// Give a space an icon on every device (an emoji, `fluent:<name>` or
/// `assets/<file>`, as a page's), or remove it with null.
#[tauri::command]
pub async fn set_workspace_icon(
    state: State<'_, AppState>,
    workspace: PathBuf,
    icon: Option<String>,
) -> CmdResult<WorkspaceInfo> {
    let icon = icon.map(|i| i.trim().to_string()).filter(|i| !i.is_empty());
    if let Some(icon) = &icon {
        pages::check_icon(icon)?;
    }
    state.with(&workspace, |s| s.set_icon(icon.as_deref()))?
}

/// Show a space's folder in Finder, Explorer or the file manager.
#[tauri::command]
pub async fn show_workspace_folder(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<()> {
    let (engine, _) = state.engine(&workspace)?;
    blocking("show_workspace_folder", move || {
        tauri_plugin_opener::reveal_item_in_dir(engine.root()).map_err(text)
    })
    .await
}

/// Close a space and take it off this device's list. Its files stay where
/// they are; "Add workspace…" opens it again.
#[tauri::command]
pub async fn close_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
) -> CmdResult<()> {
    let session = state.take(&workspace)?;
    // Commits pending edits once a running sync is done; see `install`.
    std::thread::spawn(move || drop(session));
    update_settings(&app, |s| s.forget(&workspace));
    Ok(())
}

/// The spaces this device knows, in the sidebar's order, with what's open.
#[tauri::command]
pub async fn list_workspaces(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Vec<WorkspaceEntry>> {
    Ok(entries(&app, &state))
}

/// Put the sidebar's spaces in this order, by folder.
#[tauri::command]
pub async fn reorder_workspaces(app: AppHandle, order: Vec<PathBuf>) -> CmdResult<()> {
    update_settings(&app, |s| s.reorder(&order));
    Ok(())
}

/// Add a page to this person's favorites, or take it off them. They're kept
/// with this device's list, and come with it (`list_workspaces`).
#[tauri::command]
pub async fn set_favorite(app: AppHandle, workspace: PathBuf, page: String, favorite: bool) -> CmdResult<()> {
    update_settings(&app, |s| s.set_favorite(&workspace, &page, favorite));
    Ok(())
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
/// on a drive that's mounted elsewhere): open it there. `trusted` as for
/// [`open_workspace`]: the app can't tell that `to` is the folder it knew.
#[tauri::command]
pub async fn locate_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    from: PathBuf,
    to: PathBuf,
    trusted: bool,
) -> CmdResult<WorkspaceInfo> {
    if !workspaces::is_workspace(&to) {
        return Err(format!("{} doesn't hold a workspace.", to.display()));
    }
    check_trust(&app, &to, trusted)?;
    let events = WindowEvents::new(&app, &to);
    let opened = to.clone();
    let session = blocking("locate_workspace", move || {
        Session::open_or_create(&opened, events)
    })
    .await?;
    devlog::info("app", format!("Located {} at {}", from.display(), to.display()));
    // Before `install`, so it takes the listed one's place.
    update_settings(&app, |s| s.relocated(&from, &to));
    Ok(install(&app, &state, session))
}

/// Move a space into a new folder inside `parent`, named after it. Its
/// history and sync settings move with it. If the move fails, the space
/// reopens where it was; either way the window should list the spaces
/// again afterwards.
#[tauri::command]
pub async fn move_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    parent: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    relocate(&app, &state, &workspace, &parent).await
}

pub(super) async fn relocate(
    app: &AppHandle,
    state: &AppState,
    workspace: &Path,
    parent: &Path,
) -> CmdResult<WorkspaceInfo> {
    let name = state.with(workspace, |s| s.info().name)?;
    let from = workspace.to_path_buf();
    let target = workspaces::move_target(&from, parent, &name)?;
    let session = state.take(workspace)?;
    let window = app.clone();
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
        let now = if moved.is_ok() { &target } else { &from };
        let reopened = Session::open_or_create(now, WindowEvents::new(&window, now));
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
