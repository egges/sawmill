//! The app's menu bar. Tauri's default menu, except that on macOS the app
//! menu's items say the product name ("About Sawmill", "Quit Sawmill").
//! Left to themselves they take the running process's name, which is the
//! Cargo binary's when the app runs unbundled with `tauri dev`. The About
//! panel also shows the app icon, which an unbundled app doesn't have.
//! The app menu also has "What's New…", "Check for Updates…" and
//! "Settings…" (⌘,).

#[cfg(target_os = "macos")]
use tauri::menu::{AboutMetadata, MenuItem, PredefinedMenuItem, Submenu};
use tauri::menu::{Menu, MenuEvent};
use tauri::{AppHandle, Emitter, Runtime};

use crate::updater;

const WHATS_NEW: &str = "whats-new";
const CHECK_FOR_UPDATES: &str = "check-for-updates";
const SETTINGS: &str = "settings";

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    #[cfg(target_os = "macos")]
    {
        let name = app.package_info().name.clone();
        let about = AboutMetadata {
            name: Some(name.clone()),
            version: Some(app.package_info().version.to_string()),
            copyright: app.config().bundle.copyright.clone(),
            icon: app.default_window_icon().cloned(),
            ..Default::default()
        };
        let app_menu = Submenu::with_items(
            app,
            &name,
            true,
            &[
                &PredefinedMenuItem::about(app, Some(&format!("About {name}")), Some(about))?,
                &MenuItem::with_id(app, WHATS_NEW, "What's New…", true, None::<&str>)?,
                &MenuItem::with_id(app, CHECK_FOR_UPDATES, "Check for Updates…", true, None::<&str>)?,
                &PredefinedMenuItem::separator(app)?,
                &MenuItem::with_id(app, SETTINGS, "Settings…", true, Some("CmdOrCtrl+,"))?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::services(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::hide(app, Some(&format!("Hide {name}")))?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, Some(&format!("Quit {name}")))?,
            ],
        )?;
        // The default menu's first submenu is the app menu: swap it.
        menu.remove_at(0)?;
        menu.insert(&app_menu, 0)?;
    }
    Ok(menu)
}

/// The window opens Settings on "open-settings" (the menu's ⌘, takes the
/// key before the window sees it) and the release notes on "open-whats-new".
pub fn handle<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        WHATS_NEW => {
            let _ = app.emit("open-whats-new", ());
        }
        CHECK_FOR_UPDATES => updater::check_now(app),
        SETTINGS => {
            let _ = app.emit("open-settings", ());
        }
        _ => {}
    }
}
