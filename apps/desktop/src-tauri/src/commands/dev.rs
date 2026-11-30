//! The developer panel and the log.

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::devlog::{self, Entry, Level};
use crate::session::{Session, WorkspaceInfo};

use super::*;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevInfo {
    /// Whether the developer panel is available (debug builds, or DOCSYNC_DEV=1).
    enabled: bool,
    version: String,
    debug_build: bool,
    os: String,
    git: Option<String>,
    workspaces: Vec<WorkspaceInfo>,
}

#[tauri::command]
pub async fn dev_info(app: AppHandle, state: State<'_, AppState>) -> CmdResult<DevInfo> {
    let workspaces = state.sessions.lock().unwrap().iter().map(Session::info).collect();
    Ok(DevInfo {
        enabled: devlog::enabled(),
        version: app.package_info().version.to_string(),
        debug_build: cfg!(debug_assertions),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        git: crate::git::description(),
        workspaces,
    })
}

#[tauri::command]
pub async fn dev_log_entries() -> CmdResult<Vec<Entry>> {
    Ok(devlog::entries())
}

#[tauri::command]
pub async fn dev_log_clear() -> CmdResult<()> {
    devlog::clear();
    Ok(())
}

/// Show the log file in Finder (or the system's file manager).
#[tauri::command]
pub async fn show_log_file() -> CmdResult<()> {
    let path = devlog::file_path().ok_or_else(|| "There is no log file.".to_string())?;
    blocking("show_log_file", move || {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(text)
    })
    .await
}

/// An entry from the window (saves, reloads, errors it showed).
#[tauri::command]
pub async fn dev_log_add(level: Level, source: String, message: String) -> CmdResult<()> {
    devlog::log(level, &source, message);
    Ok(())
}
