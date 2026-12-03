//! Where a workspace syncs: cloud folders, remotes, and the sync itself.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use docsync::SyncEngine;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::cloud::{self, CloudFolder, FolderPlace, FoundWorkspace};
use crate::devlog;
use crate::github;
use crate::locations;
use crate::session::{self, Session, WorkspaceInfo};
use crate::worker::SyncStatus;
use crate::workspaces;

use super::*;

/// The cloud folders on this device, and the workspaces already in them.
#[derive(Debug, Serialize)]
pub struct CloudFolders {
    folders: Vec<CloudFolder>,
    workspaces: Vec<FoundWorkspace>,
}

#[tauri::command]
pub async fn cloud_folders() -> CmdResult<CloudFolders> {
    blocking("cloud_folders", || {
        let folders = cloud::detect();
        let workspaces = cloud::find_workspaces(&folders);
        Ok(CloudFolders { folders, workspaces })
    })
    .await
}

/// Where a new folder remote for `name` in `folder` would go, to show
/// before making it: "Dropbox › Work › My Notes.docsync".
#[tauri::command]
pub async fn folder_remote_place(folder: PathBuf, name: String) -> CmdResult<FolderPlace> {
    blocking("folder_remote_place", move || {
        let remote = cloud::new_remote_path(&folder, &display_name(&name));
        Ok(cloud::place(&remote, &cloud::detect()))
    })
    .await
}

/// Where a folder is, for "Kept in Dropbox › Work".
#[tauri::command]
pub async fn folder_place(folder: PathBuf) -> CmdResult<FolderPlace> {
    blocking("folder_place", move || {
        Ok(cloud::place(&folder, &cloud::detect()))
    })
    .await
}

/// The workspaces to join at a folder the user chose: the folder itself
/// when it's a `*.docsync` folder, otherwise the ones below it.
#[tauri::command]
pub async fn workspaces_in_folder(folder: PathBuf) -> CmdResult<Vec<FoundWorkspace>> {
    blocking("workspaces_in_folder", move || {
        Ok(cloud::workspaces_in(&folder, &cloud::detect()))
    })
    .await
}

fn display_name(name: &str) -> String {
    if name.trim().is_empty() {
        locations::DEFAULT_NAME.to_string()
    } else {
        name.trim().to_string()
    }
}

/// Whether a folder remote can go in `folder`: an existing folder that
/// isn't a workspace, inside one, or inside another folder remote.
fn check_sync_folder(app: &AppHandle, folder: &Path) -> CmdResult<()> {
    if !folder.is_dir() {
        return Err(format!("{} isn't a folder.", folder.display()));
    }
    let real = folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf());
    let own = workspaces_dir(app)?;
    let own = own.canonicalize().unwrap_or(own);
    if real.starts_with(&own) {
        return Err(
            "That's the app's own folder for workspaces. Choose a folder that syncs, like one in Dropbox."
                .into(),
        );
    }
    for dir in real.ancestors() {
        if dir.extension().is_some_and(|e| e == cloud::EXTENSION) {
            return Err(format!(
                "That's inside “{}”, which a workspace syncs through. Choose the folder around it.",
                cloud::workspace_name(dir)
            ));
        }
        if dir.join(".docsync").is_dir() {
            return Err("That's inside a workspace. Choose a folder outside it.".into());
        }
    }
    Ok(())
}

/// Make an empty folder remote for a workspace called `name` in `folder`.
async fn new_folder_remote(app: &AppHandle, folder: PathBuf, name: String) -> CmdResult<PathBuf> {
    check_sync_folder(app, &folder)?;
    blocking("new_folder_remote", move || {
        let remote = cloud::new_remote_path(&folder, &name);
        let git = crate::git::find_git()?;
        SyncEngine::create_folder_remote(&git, &remote).map_err(text)?;
        devlog::info("cloud", format!("Created {}", remote.display()));
        Ok(remote)
    })
    .await
}

/// A new workspace called `name` that syncs through a new folder remote in
/// `folder`, e.g. `~/Dropbox/Work/My Notes.docsync`. The workspace's own
/// files go in the app's data folder.
#[tauri::command]
pub async fn create_folder_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    folder: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let remote = new_folder_remote(&app, folder, display_name(&name)).await?;
    let mut session = match new_local_workspace(&app, "create_folder_workspace", name).await {
        Ok(session) => session,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&remote);
            return Err(e);
        }
    };
    session.set_remote(Some(remote.display().to_string()))?;
    session.worker.sync_now();
    Ok(install(&app, &state, session))
}

/// Sync a space through a new folder remote in `folder`, instead of
/// wherever it synced before. The whole history goes along.
#[tauri::command]
pub async fn sync_through_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    folder: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let name = state.with(&workspace, |s| s.info().name)?;
    let remote = new_folder_remote(&app, folder, name).await?;
    switch_remote(&state, &workspace, Some(remote.display().to_string())).await
}

/// A space's sync folder moved (Dropbox moved its folder, a
/// drive came back under another name): sync with it at `folder`, the
/// `.docsync` folder itself or one above it. A different workspace's
/// folder is refused.
#[tauri::command]
pub async fn locate_sync_folder(
    state: State<'_, AppState>,
    workspace: PathBuf,
    folder: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let found = blocking("locate_sync_folder", move || {
        Ok(cloud::workspaces_in(&folder, &cloud::detect()))
    })
    .await?;
    let remote = match found.as_slice() {
        [one] => one.path.clone(),
        [] => return Err("There's no sync folder there: look for a folder ending in “.docsync”.".into()),
        _ => return Err("There are several sync folders there: choose the one ending in “.docsync”.".into()),
    };
    switch_remote(&state, &workspace, Some(remote.display().to_string())).await
}

/// Point a space at `url` (or no remote), refusing one that
/// holds a different workspace, and leave a note so the other devices
/// follow (`session::prepare_move`). That fetches and syncs, so it runs
/// without holding the session: other commands carry on meanwhile.
pub(super) async fn switch_remote(
    state: &State<'_, AppState>,
    workspace: &Path,
    url: Option<String>,
) -> CmdResult<WorkspaceInfo> {
    let (engine, plan, old) = state.with(workspace, |session| {
        (
            session.engine.clone(),
            session.plan_remote(url),
            session.info().remote,
        )
    })?;
    let plan = if plan.url.is_some() {
        let mut plan = plan;
        let checked = engine.clone();
        blocking("switch_remote", move || {
            session::prepare_move(&checked, old.as_deref(), &mut plan)?;
            let url = plan.url.as_deref().unwrap_or_default();
            checked
                .switch_remote(url, plan.layout.clone())
                .map_err(|e| e.to_string())?;
            Ok(plan)
        })
        .await?
    } else {
        plan
    };
    state.with(workspace, |session| {
        if !Arc::ptr_eq(&session.engine, &engine) {
            return Err("The workspace was opened again meanwhile.".to_string());
        }
        session.remote_switched(plan)?;
        session.worker.sync_now();
        Ok(session.info())
    })?
}

/// After a sync: if another device moved the space, follow it there once
/// this device can reach the new place, and tell the window either way.
/// One check at a time per space; the next sync tries again.
pub(super) async fn follow_move(app: AppHandle, workspace: PathBuf) {
    let state = app.state::<AppState>();
    if !state.following.lock().unwrap().insert(workspace.clone()) {
        return;
    }
    let result = follow_move_now(&app, &state, &workspace).await;
    state.following.lock().unwrap().remove(&workspace);
    if let Err(e) = result {
        devlog::warn("sync", format!("Couldn't follow the workspace: {e}"));
    }
}

async fn follow_move_now(app: &AppHandle, state: &AppState, workspace: &Path) -> CmdResult<()> {
    let checked = state.with(workspace, |session| {
        let was_moved = session.info().moved_to.is_some();
        match session.pending_move() {
            Some(note) => Some((session.engine.clone(), note, session.info().remote, was_moved)),
            None => {
                if was_moved {
                    let _ = app.emit("workspace-info", session.info());
                }
                None
            }
        }
    });
    // Closed meanwhile, or nothing to follow.
    let Ok(Some((engine, note, current, was_moved))) = checked else {
        return Ok(());
    };
    let found = {
        let (engine, note) = (engine.clone(), note.clone());
        blocking("follow_move", move || {
            Ok(session::follow(&engine, &note, current.as_deref()))
        })
        .await?
    };
    let Ok(done) = state.with(workspace, |session| {
        if !Arc::ptr_eq(&session.engine, &engine) {
            return Ok(());
        }
        if session.moved(&note, found)? || was_moved != session.info().moved_to.is_some() {
            let _ = app.emit("workspace-info", session.info());
        }
        Ok(())
    }) else {
        return Ok(());
    };
    done
}

/// For a workspace whose folder is inside a cloud folder, which damages it:
/// move it to the default location, and if it doesn't sync yet, sync it
/// through a folder remote where it was instead.
#[tauri::command]
pub async fn move_out_of_cloud(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
) -> CmdResult<WorkspaceInfo> {
    let (name, remote) = state.with(&workspace, |s| {
        let info = s.info();
        (info.name, info.remote)
    })?;
    let was_in = workspace
        .parent()
        .map(Path::to_path_buf)
        .ok_or("The workspace has no parent folder")?;
    let info = relocate(&app, &state, &workspace, &workspaces_dir(&app)?).await?;
    if remote.is_some() {
        return Ok(info);
    }
    let remote = new_folder_remote(&app, was_in, name).await?;
    switch_remote(&state, Path::new(&info.path), Some(remote.display().to_string())).await
}

/// What deleting a space would mean, for the confirmation.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletionInfo {
    name: String,
    path: String,
    remote: Option<String>,
    /// "owner/repo" when the remote is a GitHub repository on the user's own
    /// account that the app can reach (and so could delete). Never one in
    /// an organization: that's the whole team's.
    github_repo: Option<String>,
    /// Changes that aren't on the remote, or no remote at all: deleting the
    /// folder would lose them.
    unsynced: bool,
}

#[tauri::command]
pub async fn workspace_deletion_info(
    state: State<'_, AppState>,
    workspace: PathBuf,
) -> CmdResult<DeletionInfo> {
    let info = state.with(&workspace, |s| s.info())?;
    blocking("workspace_deletion_info", move || {
        let git = crate::git::find_git()?;
        let unsynced = workspaces::unsynced(git.binary(), Path::new(&info.path));
        let github_repo = info
            .remote
            .as_deref()
            .and_then(github::repo_from_url)
            .filter(|repo| github::user().is_some_and(|u| github::owned_by(repo, &u.login)))
            .filter(|repo| github::can_reach(repo).unwrap_or(false));
        Ok(DeletionInfo {
            name: info.name,
            path: info.path,
            remote: info.remote,
            github_repo,
            unsynced,
        })
    })
    .await
}

/// Delete a space from this device: its folder goes to the Trash and it
/// leaves the list. With `delete_repo`, its GitHub repository is deleted
/// first (if that fails, nothing else happens).
#[tauri::command]
pub async fn delete_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    delete_repo: bool,
) -> CmdResult<()> {
    let remote = state.with(&workspace, |s| s.info().remote)?;
    if delete_repo {
        let repo = remote
            .as_deref()
            .and_then(github::repo_from_url)
            .ok_or("This workspace doesn't sync with a GitHub repository.")?;
        blocking("delete_workspace", move || github::delete_repo(&repo)).await?;
    }
    let session = state.take(&workspace)?;
    let events = WindowEvents::new(&app, &workspace);
    let folder = workspace.clone();
    let trashed = blocking("delete_workspace", move || {
        // Stop syncing and watching before the files go.
        drop(session);
        match trash::delete(&folder) {
            Ok(()) => Ok(Ok(())),
            // Keep it open rather than lose it from the sidebar.
            Err(e) => Ok(Err((
                format!("Couldn't move {} to the Trash: {e}", folder.display()),
                Session::open_or_create(&folder, events),
            ))),
        }
    })
    .await?;
    if let Err((message, reopened)) = trashed {
        if let Ok(session) = reopened {
            install(&app, &state, session);
        }
        return Err(message);
    }
    devlog::info("app", format!("Moved {} to the Trash", workspace.display()));
    update_settings(&app, |s| s.forget(&workspace));
    Ok(())
}

#[tauri::command]
pub async fn set_remote(
    state: State<'_, AppState>,
    workspace: PathBuf,
    url: Option<String>,
) -> CmdResult<WorkspaceInfo> {
    switch_remote(&state, &workspace, url).await
}

#[tauri::command]
pub async fn sync_status(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<Option<SyncStatus>> {
    state.with(&workspace, |s| s.worker.last_status())
}

#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<()> {
    state.with(&workspace, |s| s.worker.sync_now())
}

/// When the app started, until the first page is shown.
static STARTED: Mutex<Option<Instant>> = Mutex::new(None);

/// Call first thing: the log says how long the first page took.
pub fn app_started() {
    *STARTED.lock().unwrap() = Some(Instant::now());
}

/// The window shows its first page: the first syncs may start.
#[tauri::command]
pub async fn workspace_shown(state: State<'_, AppState>) -> CmdResult<()> {
    if let Some(started) = STARTED.lock().unwrap().take() {
        let ms = started.elapsed().as_millis();
        devlog::info("app", format!("First page shown {ms} ms after the app started"));
    }
    for session in state.sessions.lock().unwrap().iter() {
        session.worker.shown();
    }
    Ok(())
}
