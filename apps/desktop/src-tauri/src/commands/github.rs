//! Signing in to GitHub and workspaces kept there.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::github::{self, Access, DeviceCode, GitHubUser, RemoteWorkspace};
use crate::session::WorkspaceInfo;

use super::*;

/// The signed-in GitHub account, if any.
#[tauri::command]
pub async fn github_account() -> CmdResult<Option<GitHubUser>> {
    blocking("github_account", || Ok(github::user())).await
}

/// The sign-in the window is showing, by an id the window picks, and its
/// code once GitHub has sent it. Starting again, or cancelling, moves
/// `current` on, which stops an earlier attempt's wait.
struct SignIn {
    current: Option<u64>,
    code: Option<(u64, DeviceCode)>,
}

static SIGN_IN: Mutex<SignIn> = Mutex::new(SignIn {
    current: None,
    code: None,
});

fn is_current(attempt: u64) -> bool {
    SIGN_IN.lock().unwrap().current == Some(attempt)
}

/// Start signing in: a code for the user to enter on GitHub.
#[tauri::command]
pub async fn github_sign_in_start(attempt: u64) -> CmdResult<DeviceCode> {
    SIGN_IN.lock().unwrap().current = Some(attempt);
    let code = blocking("github_sign_in_start", github::start_device_flow).await?;
    let mut sign_in = SIGN_IN.lock().unwrap();
    if sign_in.current != Some(attempt) {
        return Err("Signing in was cancelled".into());
    }
    sign_in.code = Some((attempt, code.clone()));
    Ok(code)
}

/// Wait until the user approves the code `attempt` got. `None` when
/// signing in was cancelled or started again.
#[tauri::command]
pub async fn github_sign_in_finish(
    state: State<'_, AppState>,
    attempt: u64,
) -> CmdResult<Option<GitHubUser>> {
    let code = match &SIGN_IN.lock().unwrap().code {
        Some((a, code)) if *a == attempt => code.clone(),
        _ => return Ok(None),
    };
    let user = blocking("github_sign_in_finish", move || {
        github::finish_device_flow(&code, || !is_current(attempt))
    })
    .await?;
    if user.is_some() {
        state.account_changed();
    }
    Ok(user)
}

#[tauri::command]
pub async fn github_sign_in_cancel(attempt: u64) -> CmdResult<()> {
    let mut sign_in = SIGN_IN.lock().unwrap();
    if sign_in.current == Some(attempt) {
        sign_in.current = None;
        sign_in.code = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn github_sign_out(state: State<'_, AppState>) -> CmdResult<()> {
    blocking("github_sign_out", || {
        github::sign_out();
        Ok(())
    })
    .await?;
    state.account_changed();
    Ok(())
}

/// "browser" when this build signs in through the browser, "code" when it
/// uses the device flow (no client secret built in).
#[tauri::command]
pub async fn github_sign_in_mode() -> CmdResult<&'static str> {
    Ok(if github::browser_sign_in() {
        "browser"
    } else {
        "code"
    })
}

/// Sign in through the browser, then install the App if needed; emits
/// `github-sign-in-step` with "install" when the install page opens. `None`
/// when cancelled (with `github_sign_in_cancel(attempt)`).
#[tauri::command]
pub async fn github_sign_in_browser(
    app: AppHandle,
    state: State<'_, AppState>,
    attempt: u64,
) -> CmdResult<Option<GitHubUser>> {
    SIGN_IN.lock().unwrap().current = Some(attempt);
    let emitter = app.clone();
    let user = blocking("github_sign_in_browser", move || {
        github::sign_in_with_browser(
            |url| tauri_plugin_opener::open_url(url, None::<&str>).map_err(text),
            || {
                let _ = emitter.emit("github-sign-in-step", "install");
            },
            || !is_current(attempt),
        )
    })
    .await?;
    if user.is_some() {
        state.account_changed();
        // Back from the browser.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    Ok(user)
}

/// Workspaces in the repositories the App can reach, to join.
#[tauri::command]
pub async fn github_workspaces() -> CmdResult<Vec<RemoteWorkspace>> {
    blocking("github_workspaces", github::workspaces).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewGitHubWorkspace {
    workspace: WorkspaceInfo,
    /// The repository, unless creating it failed (then `problem` says why
    /// and the workspace is only on this device for now).
    full_name: Option<String>,
    problem: Option<String>,
    reachable: bool,
    manage_url: Option<String>,
}

/// A new workspace that syncs with a new private repository called `repo`.
#[tauri::command]
pub async fn create_github_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    repo: String,
    owner: Option<String>,
) -> CmdResult<NewGitHubWorkspace> {
    let session = new_local_workspace(&app, "create_github_workspace", name).await?;
    let info = install(&app, &state, session);
    let (workspace, workspace_name) = (PathBuf::from(&info.path), info.name.clone());
    let created = blocking("create_github_workspace", move || {
        let repo = github::create_private_repo(&workspace_name, &repo, owner.as_deref())?;
        let reachable = github::can_reach(&repo.full_name).unwrap_or(true);
        let manage_url = github::access().ok().map(|a| a.manage_url_for(owner.as_deref()));
        Ok((repo, reachable, manage_url))
    })
    .await;
    Ok(match created {
        Ok((repo, reachable, manage_url)) => NewGitHubWorkspace {
            workspace: switch_remote(&state, &workspace, Some(repo.clone_url.clone())).await?,
            full_name: Some(repo.full_name),
            problem: None,
            reachable,
            manage_url,
        },
        Err(problem) => NewGitHubWorkspace {
            workspace: info,
            full_name: None,
            problem: Some(problem),
            reachable: false,
            manage_url: None,
        },
    })
}

/// Where the GitHub App is installed: the user's account and organizations.
#[tauri::command]
pub async fn github_access() -> CmdResult<Access> {
    blocking("github_access", github::access).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedRepo {
    workspace: WorkspaceInfo,
    /// "ada/My-Notes".
    full_name: String,
    /// False when the App can't reach the new repository (it's installed on
    /// chosen repositories only): syncing waits until the user adds it.
    reachable: bool,
    manage_url: String,
}

/// Create a private GitHub repository called `repo` for a space, on the
/// user's account or in the organization `owner`, and sync with it instead
/// of wherever it synced before.
#[tauri::command]
pub async fn github_create_repo(
    state: State<'_, AppState>,
    workspace: PathBuf,
    repo: String,
    owner: Option<String>,
) -> CmdResult<CreatedRepo> {
    let name = state.with(&workspace, |s| s.info().name)?;
    let (repo, reachable, manage_url) = blocking("github_create_repo", move || {
        let repo = github::create_private_repo(&name, &repo, owner.as_deref())?;
        let reachable = github::can_reach(&repo.full_name).unwrap_or(true);
        let manage_url = github::access()
            .map(|a| a.manage_url_for(owner.as_deref()))
            .unwrap_or_else(|_| github::install_url());
        Ok((repo, reachable, manage_url))
    })
    .await?;
    Ok(CreatedRepo {
        workspace: switch_remote(&state, &workspace, Some(repo.clone_url.clone())).await?,
        full_name: repo.full_name,
        reachable,
        manage_url,
    })
}
