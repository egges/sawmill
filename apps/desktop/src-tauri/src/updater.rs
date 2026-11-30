//! Automatic updates, for release builds (`tauri.release.conf.json` sets
//! the updater's endpoint and public key; development builds have neither
//! and never update).
//!
//! Quiet by design: the app checks shortly after it starts and then every
//! few hours, downloads and installs a newer version in the background,
//! and the new version runs from the next start. Meanwhile the window shows
//! a small "Restart to update". Failures only go to the log.
//!
//! "Check for Updates…" in the app menu does the same at once, and says
//! how it went in a dialog.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

use crate::devlog;

/// The first check waits until the app has settled.
const FIRST_CHECK: Duration = Duration::from_secs(20);
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);

/// The version installed and waiting for a restart, if any.
#[derive(Default)]
pub struct UpdateState {
    ready: Mutex<Option<String>>,
    /// Held while checking, so a check from the menu and the background
    /// one never download at the same time.
    checking: Mutex<()>,
}

/// Whether this build has an updater configured.
pub fn configured(config: &tauri::Config) -> bool {
    config.plugins.0.contains_key("updater")
}

/// Check now and then for as long as the app runs, on a thread of its own.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        loop {
            match check_and_install(&app) {
                Ok(Checked::UpToDate) => devlog::debug("update", "No newer version"),
                Ok(Checked::Installed(_)) => break, // nothing more to do until a restart
                Err(e) => devlog::warn("update", e),
            }
            std::thread::sleep(CHECK_EVERY);
        }
    });
}

/// Check now, from the menu, and say how it went.
pub fn check_now<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    // The dialogs block, so not on the main thread.
    std::thread::spawn(move || {
        let name = &app.package_info().name;
        let message = |title: &str, text: String| {
            app.dialog().message(text).title(title).blocking_show();
        };
        if !configured(app.config()) {
            return message(
                "Check for Updates",
                format!("This build of {name} doesn't update itself. Release builds do."),
            );
        }
        devlog::info("update", "Checking for updates from the menu");
        match check_and_install(&app) {
            Ok(Checked::UpToDate) => message(
                "You're up to date",
                format!("{name} {} is the newest version.", app.package_info().version),
            ),
            Ok(Checked::Installed(version)) => {
                let restart = app
                    .dialog()
                    .message(format!("{name} {version} is installed. Restart to use it."))
                    .title("Update ready")
                    .buttons(MessageDialogButtons::OkCancelCustom(
                        "Restart now".into(),
                        "Later".into(),
                    ))
                    .blocking_show();
                if restart {
                    // The window saves the open page first, then restarts.
                    let _ = app.emit("restart-to-update", ());
                }
            }
            Err(e) => {
                devlog::warn("update", &e);
                app.dialog()
                    .message(e)
                    .title("Couldn't check for updates")
                    .kind(MessageDialogKind::Warning)
                    .blocking_show();
            }
        }
    });
}

enum Checked {
    UpToDate,
    /// This version is installed (now or earlier) and waits for a restart.
    Installed(String),
}

fn check_and_install<R: Runtime>(app: &AppHandle<R>) -> Result<Checked, String> {
    let state = app.state::<UpdateState>();
    let _checking = state.checking.lock().unwrap();
    if let Some(version) = state.ready.lock().unwrap().clone() {
        return Ok(Checked::Installed(version));
    }
    let updater = app.updater().map_err(|e| format!("Updater unavailable: {e}"))?;
    let update = tauri::async_runtime::block_on(updater.check())
        .map_err(|e| format!("Checking for updates failed: {e}"))?;
    let Some(update) = update else {
        return Ok(Checked::UpToDate);
    };
    let version = update.version.clone();
    devlog::info("update", format!("Downloading version {version}"));
    tauri::async_runtime::block_on(update.download_and_install(|_, _| {}, || {}))
        .map_err(|e| format!("Installing version {version} failed: {e}"))?;
    devlog::info(
        "update",
        format!("Installed version {version}; it runs from the next start"),
    );
    *state.ready.lock().unwrap() = Some(version.clone());
    let _ = app.emit("update-ready", version.clone());
    Ok(Checked::Installed(version))
}

/// The version installed and waiting for a restart.
#[tauri::command]
pub fn update_ready(state: tauri::State<'_, UpdateState>) -> Option<String> {
    state.ready.lock().unwrap().clone()
}

/// Restart into the installed update. Pending edits are on disk already
/// (the window saves before calling this), and the sync worker commits
/// them on the next start.
#[tauri::command]
pub fn restart_to_update<R: Runtime>(app: AppHandle<R>) {
    devlog::info("update", "Restarting to update");
    app.restart();
}
