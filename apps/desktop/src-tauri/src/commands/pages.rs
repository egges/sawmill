//! Reading and changing pages.

use std::path::PathBuf;

use docsync::conflicts::find_conflicts;
use docsync::{PageWrite, VersionLabel, Workspace};
use serde::Serialize;
use tauri::State;

use crate::database_pages::{self, DatabasePageInfo};
use crate::devlog;
use crate::page_properties::{self, Kind, RowOf};
use crate::search::{self, Backlink, Place, TextMatch};
use crate::tree::{self, PageSummary};

use super::*;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    id: String,
    title: String,
    body: String,
    conflicts: Vec<Conflict>,
    /// An emoji, `fluent:<name>` or `assets/<file>` (see `docsync::workspace::page_icon`).
    icon: Option<String>,
    display: PageDisplay,
    /// Set for a page that shows a database instead of text.
    database: Option<DatabasePageInfo>,
    /// Set when the page is a row of a database, with its properties.
    row: Option<RowOf>,
    /// Opening it moved front matter into meta.json, which may have changed
    /// the title: the page list should be reread.
    meta_changed: bool,
}

/// How a page is shown; `None` is the default. Kept in its meta.json, so it
/// syncs with the page.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDisplay {
    /// "full": as wide as the window.
    width: Option<String>,
    /// "small" or "large".
    text_size: Option<String>,
}

/// The values each display option may take (anything else reads as the default).
const DISPLAY_OPTIONS: &[(&str, &[&str])] = &[("width", &["full"]), ("textSize", &["small", "large"])];

/// A page's display option `key`, when it's set to one of its choices.
pub(crate) fn display_option(meta: &serde_json::Value, key: &str) -> Option<String> {
    let value = meta["display"][key].as_str()?;
    let allowed = DISPLAY_OPTIONS.iter().find(|(k, _)| *k == key)?.1;
    allowed.contains(&value).then(|| value.to_string())
}

#[derive(Debug, Serialize)]
pub struct Conflict {
    versions: Vec<ConflictVersion>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictVersion {
    /// Who wrote it, as plain text: "Anna Smith (Laptop)".
    label: String,
    /// The same in parts, when the block says: the person, if they were
    /// signed in, and their device, each with an id where it's known
    /// (`github:<id>` for a person, the app install's for a device), to
    /// match the reader by rather than by name.
    person: Option<String>,
    person_id: Option<String>,
    device: Option<String>,
    device_id: Option<String>,
    text: String,
}

pub(crate) fn conflicts_in(body: &str) -> Vec<Conflict> {
    find_conflicts(body)
        .into_iter()
        .map(|block| Conflict {
            versions: block
                .versions
                .into_iter()
                .map(|v| {
                    let ids = match &v.label {
                        VersionLabel::By(w) => (w.person_id.clone(), w.device_id.clone()),
                        VersionLabel::Text(_) => (None, None),
                    };
                    ConflictVersion {
                        label: v.label.to_string(),
                        person: v.label.person().map(String::from),
                        person_id: ids.0,
                        device: v.label.device().map(String::from),
                        device_id: ids.1,
                        text: v.text,
                    }
                })
                .collect(),
        })
        .collect()
}

/// A page, or a database row as a page.
fn read_page_from(ws: &Workspace, id: &str) -> CmdResult<Page> {
    let (title, meta, row) = match page_properties::kind(ws, id)? {
        Kind::Page => {
            let meta = ws.read_page_meta(id).unwrap_or_default();
            let title = docsync::workspace::page_name(&meta).to_string();
            (title, meta, None)
        }
        Kind::Row { database } => {
            let (title, json, row) = page_properties::row_parts(ws, &database, id)?;
            (title, json, Some(row))
        }
    };
    let body = ws.read_body(id).unwrap_or_default();
    Ok(Page {
        id: id.to_string(),
        title,
        conflicts: conflicts_in(&body),
        icon: docsync::workspace::page_icon(&meta).map(str::to_string),
        body,
        display: PageDisplay {
            width: display_option(&meta, "width"),
            text_size: display_option(&meta, "textSize"),
        },
        database: if row.is_some() {
            None
        } else {
            database_pages::info(ws, &meta)
        },
        row,
        meta_changed: false,
    })
}

#[tauri::command]
pub async fn list_pages(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<Vec<PageSummary>> {
    let (engine, _) = state.engine(&workspace)?;
    blocking("list_pages", move || {
        tree::list_pages(&Workspace::new(engine.root())).map_err(text)
    })
    .await
}

#[tauri::command]
pub async fn read_page(state: State<'_, AppState>, workspace: PathBuf, id: String) -> CmdResult<Page> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("read_page", move || {
        // Front matter written by another tool or an agent: the editor can't
        // show it, so it moves into meta.json before the page reaches it.
        let lifted = match engine.lift_front_matter(&id) {
            Ok(lifted) => lifted,
            Err(e) => {
                devlog::warn("app", format!("Couldn't move front matter of page {id}: {e}"));
                false
            }
        };
        if lifted {
            devlog::info("app", format!("Moved front matter of page {id} into meta.json"));
            edited();
        }
        let mut page = read_page_from(&Workspace::new(engine.root()), &id)?;
        page.meta_changed = lifted;
        Ok(page)
    })
    .await
}

/// What an import created, for the window.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    /// The pages made for what was chosen; the first is opened.
    pages: Vec<String>,
    page_count: usize,
    asset_count: usize,
    /// Names of the files that couldn't be imported.
    skipped: Vec<String>,
}

/// Import Markdown files and folders as pages under `parent`.
#[tauri::command]
pub async fn import_markdown(
    state: State<'_, AppState>,
    workspace: PathBuf,
    sources: Vec<PathBuf>,
    parent: Option<String>,
) -> CmdResult<ImportResult> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("import_markdown", move || {
        let report = engine
            .import_markdown(&sources, parent.as_deref())
            .map_err(text)?;
        devlog::info(
            "app",
            format!(
                "Imported {} pages and {} files from {} places ({} skipped)",
                report.page_count,
                report.asset_count,
                sources.len(),
                report.skipped.len()
            ),
        );
        if report.page_count > 0 {
            edited();
        }
        Ok(ImportResult {
            pages: report.pages,
            page_count: report.page_count,
            asset_count: report.asset_count,
            skipped: report
                .skipped
                .iter()
                .map(|p| {
                    p.file_name()
                        .unwrap_or(p.as_os_str())
                        .to_string_lossy()
                        .into_owned()
                })
                .collect(),
        })
    })
    .await
}

/// Pages whose text contains `query`, for the search palette.
#[tauri::command]
pub async fn search_text(
    state: State<'_, AppState>,
    workspace: PathBuf,
    query: String,
) -> CmdResult<Vec<TextMatch>> {
    let (engine, _) = state.engine(&workspace)?;
    blocking("search_text", move || {
        search::search_text(&Workspace::new(engine.root()), &query, 50).map_err(text)
    })
    .await
}

/// The texts that link to a page, an agent or a skill, for its bottom.
#[tauri::command]
pub async fn backlinks(
    state: State<'_, AppState>,
    workspace: PathBuf,
    to: Place,
) -> CmdResult<Vec<Backlink>> {
    let (engine, _) = state.engine(&workspace)?;
    blocking("backlinks", move || {
        search::backlinks(&Workspace::new(engine.root()), &to).map_err(text)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum WriteResult {
    /// Written as given. `conflicts` are the blocks still in the page.
    Written {
        conflicts: Vec<Conflict>,
    },
    /// The page changed on disk meanwhile and was merged; reload `page`.
    Merged {
        page: Box<Page>,
    },
    Gone,
}

/// Save a page edited from `base` (the body as the editor loaded it).
#[tauri::command]
pub async fn write_page(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    base: String,
    body: String,
) -> CmdResult<WriteResult> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("write_page", move || {
        let write = engine.write_page_body(&id, &base, &body).map_err(text)?;
        edited();
        match &write {
            PageWrite::Written => devlog::debug("save", format!("Wrote page {id} ({} chars)", body.len())),
            PageWrite::Merged { conflicts, .. } => devlog::info(
                "save",
                format!("Page {id} changed on disk since it was opened: merged both ({conflicts} conflicts)"),
            ),
            PageWrite::PageGone => {
                devlog::warn("save", format!("Page {id} was deleted elsewhere; not written"))
            }
        }
        Ok(match write {
            PageWrite::Written => WriteResult::Written {
                conflicts: conflicts_in(&body),
            },
            PageWrite::Merged { .. } => WriteResult::Merged {
                page: Box::new(read_page_from(&Workspace::new(engine.root()), &id)?),
            },
            PageWrite::PageGone => WriteResult::Gone,
        })
    })
    .await
}

#[tauri::command]
pub async fn create_page(
    state: State<'_, AppState>,
    workspace: PathBuf,
    title: String,
    parent: Option<String>,
) -> CmdResult<String> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("create_page", move || {
        let id = Workspace::new(engine.root())
            .create_page(&title, parent.as_deref())
            .map_err(text)?;
        devlog::info("app", format!("Created page {id}"));
        edited();
        Ok(id)
    })
    .await
}

/// Move a page in the sidebar: under `parent` (null: the top level), with
/// the positions that put it in its place (see `tree::move_page`).
#[tauri::command]
pub async fn move_page(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    parent: Option<String>,
    positions: std::collections::BTreeMap<String, Option<f64>>,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("move_page", move || {
        tree::move_page(&Workspace::new(engine.root()), &id, parent.as_deref(), &positions)?;
        devlog::info("app", format!("Moved page {id}"));
        edited();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn rename_page(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    title: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("rename_page", move || {
        // The links that read its old title follow (docsync::links).
        page_properties::set_title(&Workspace::new(engine.root()), &id, &title)?;
        devlog::debug("app", format!("Renamed page {id}"));
        edited();
        Ok(())
    })
    .await
}

/// Change how a page is shown: `key` is "width" or "textSize", and `value`
/// null puts it back to the default.
#[tauri::command]
pub async fn set_page_display(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    key: String,
    value: Option<String>,
) -> CmdResult<()> {
    if let Some(value) = &value {
        check_display(&key, value)?;
    }
    let (engine, edited) = state.engine(&workspace)?;
    blocking("set_page_display", move || {
        Workspace::new(engine.root())
            .set_page_display(&id, &key, value.clone().map(serde_json::Value::from))
            .map_err(text)?;
        devlog::debug(
            "app",
            format!("Page {id}: {key} = {}", value.as_deref().unwrap_or("default")),
        );
        edited();
        Ok(())
    })
    .await
}

/// Refuse a display option that isn't one, or a value it can't take.
pub(crate) fn check_display(key: &str, value: &str) -> CmdResult<()> {
    let Some((_, allowed)) = DISPLAY_OPTIONS.iter().find(|(k, _)| *k == key) else {
        return Err(format!("Unknown page option “{key}”."));
    };
    if !allowed.contains(&value) {
        return Err(format!("“{value}” isn't a choice for {key}."));
    }
    Ok(())
}

/// Give a page an icon (see `docsync::workspace::page_icon`), or remove it
/// with null.
#[tauri::command]
pub async fn set_page_icon(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    icon: Option<String>,
) -> CmdResult<()> {
    let icon = icon.map(|i| i.trim().to_string()).filter(|i| !i.is_empty());
    if let Some(icon) = &icon {
        check_icon(icon)?;
    }
    let (engine, edited) = state.engine(&workspace)?;
    blocking("set_page_icon", move || {
        Workspace::new(engine.root())
            .set_page_icon(&id, icon.as_deref())
            .map_err(text)?;
        devlog::debug(
            "app",
            format!("Page {id}: icon {}", icon.as_deref().unwrap_or("removed")),
        );
        edited();
        Ok(())
    })
    .await
}

/// An icon is an emoji (a few characters, no spaces), one of the Fluent UI
/// icons by name (`fluent:calendar`), or an image in the page's own
/// `assets/` folder.
pub(crate) fn check_icon(icon: &str) -> CmdResult<()> {
    let ok = if let Some(file) = icon.strip_prefix("assets/") {
        !file.is_empty() && !file.contains(['/', '\\']) && file != ".."
    } else if let Some(name) = icon.strip_prefix("fluent:") {
        !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    } else {
        icon.chars().count() <= 16 && !icon.chars().any(|c| c.is_whitespace() || c.is_control())
    };
    if ok {
        Ok(())
    } else {
        Err("That isn't an icon, an emoji or an uploaded image.".into())
    }
}

/// Delete a page with the pages inside it. A database page takes its
/// database with it, unless a page that stays shows it too.
#[tauri::command]
pub async fn delete_page(state: State<'_, AppState>, workspace: PathBuf, id: String) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("delete_page", move || {
        let ws = Workspace::new(engine.root());
        if let Kind::Row { database } = page_properties::kind(&ws, &id)? {
            ws.delete_row(&database, &id).map_err(text)?;
            devlog::info("app", format!("Deleted row {id} of database {database}"));
            edited();
            return Ok(());
        }
        let (pages, databases) = tree::delete_page_tree(&ws, &id).map_err(text)?;
        devlog::info(
            "app",
            format!(
                "Deleted page {id} with {} pages inside it and {} databases",
                pages.len() - 1,
                databases.len()
            ),
        );
        edited();
        Ok(())
    })
    .await
}

/// Keep version `keep` of conflict block `index`, and return the page.
#[tauri::command]
pub async fn resolve_conflict(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    index: usize,
    keep: usize,
) -> CmdResult<Page> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("resolve_conflict", move || {
        engine.resolve_page_conflict(&id, index, keep).map_err(text)?;
        devlog::info(
            "app",
            format!("Resolved conflict {index} on page {id}: kept version {keep}"),
        );
        edited();
        read_page_from(&Workspace::new(engine.root()), &id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{check_icon, display_option};
    use serde_json::json;

    #[test]
    fn an_icon_is_an_emoji_a_named_icon_or_an_image_of_the_page() {
        for icon in [
            "🚀",
            "👩🏽‍💻",
            "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
            "fluent:calendar-clock",
            "assets/logo.png",
            "assets/my%20logo.png",
        ] {
            assert!(check_icon(icon).is_ok(), "{icon}");
        }
        for icon in [
            "a long piece of text",
            "assets/",
            "assets/../../x.png",
            "assets/a/b.png",
            "assets/..",
            "fluent:",
            "fluent:Calendar",
            "fluent:../x",
            "x\ny",
        ] {
            assert!(check_icon(icon).is_err(), "{icon}");
        }
    }

    #[test]
    fn display_options_outside_the_known_choices_read_as_the_default() {
        let meta = json!({"display": {"width": "full", "textSize": "huge"}});
        assert_eq!(display_option(&meta, "width").as_deref(), Some("full"));
        assert_eq!(display_option(&meta, "textSize"), None);
        assert_eq!(display_option(&json!({"title": "x"}), "width"), None);
    }
}
