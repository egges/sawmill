//! A database row's properties: its database's columns but the title, and
//! their values its cells. Other pages have none. The commands here take
//! the row's page id; changing a property changes its database's column,
//! for every row, which the window says before it deletes one.

use std::path::PathBuf;

use docsync::Workspace;
use docsync::database::{Column, ColumnChange};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::State;

use crate::commands::{AppState, CmdResult, blocking, text};
use crate::databases::{
    ColumnInfo, check_title_change, clean_options, column_type, columns_info, name_of, write_cell,
};
use crate::devlog;

/// A row's properties, sent with its page.
#[derive(Debug, Serialize)]
pub struct Properties {
    /// In display order: its database's columns but the title's.
    pub(crate) columns: Vec<ColumnInfo>,
    /// Keyed by column id; an empty property has no key.
    pub(crate) values: Map<String, Value>,
}

/// Set on a page that's a row of a database.
#[derive(Debug, Serialize)]
pub struct RowOf {
    database: String,
    /// The database's name, to say what deleting a property does.
    name: String,
    pub(crate) properties: Properties,
}

/// What a page is, for reading, renaming and its properties.
pub enum Kind {
    Page,
    Row { database: String },
}

/// A row whose database is gone (a hand edit) reads as a regular page, so
/// it can still be opened, copied from and deleted.
pub fn kind(ws: &Workspace, id: &str) -> CmdResult<Kind> {
    if !ws.page_exists(id) {
        return Err("This page no longer exists.".into());
    }
    match ws.find_row(id) {
        Some(database) if ws.database_exists(&database) => Ok(Kind::Row { database }),
        _ => Ok(Kind::Page),
    }
}

/// A row as a page: its title, its meta.json (for display options), and
/// its database with its properties (the database's columns but the title
/// column).
pub fn row_parts(ws: &Workspace, database: &str, row: &str) -> CmdResult<(String, Value, RowOf)> {
    let schema = ws.read_schema(database).map_err(text)?;
    let json = ws.read_page_meta(row).map_err(text)?;
    let cells = ws.read_row(database, row).map_err(text)?.cells;
    let title_column = schema.title_column().map(|c| c.id.clone());
    let title = docsync::workspace::page_name(&json).to_string();
    let columns: Vec<Column> = schema
        .columns
        .iter()
        .filter(|c| Some(&c.id) != title_column.as_ref())
        .cloned()
        .collect();
    let values = cells
        .into_iter()
        .filter(|(k, _)| columns.iter().any(|c| &c.id == k))
        .collect();
    Ok((
        title,
        json,
        RowOf {
            database: database.to_string(),
            name: schema.name,
            properties: Properties {
                columns: columns_info(&columns),
                values,
            },
        },
    ))
}

/// Rename a page. A row's title is its page's too (its database's title
/// column shows it).
pub fn set_title(ws: &Workspace, id: &str, title: &str) -> CmdResult<()> {
    kind(ws, id)?;
    ws.set_title(id, title).map_err(text)
}

/// The database of the row `id`; other pages have no properties.
fn database_of(ws: &Workspace, id: &str) -> CmdResult<String> {
    match kind(ws, id)? {
        Kind::Row { database } => Ok(database),
        Kind::Page => Err("Only a database row has properties.".into()),
    }
}

pub(crate) fn add(ws: &Workspace, id: &str, name: &str, kind_name: &str) -> CmdResult<String> {
    let name = name_of(name, "property")?;
    let column_kind = column_type(kind_name)?;
    let database = database_of(ws, id)?;
    ws.add_column(&database, &name, column_kind).map_err(text)
}

pub(crate) fn update(ws: &Workspace, id: &str, key: &str, change: &ColumnChange) -> CmdResult<()> {
    let database = database_of(ws, id)?;
    check_title_change(ws, &database, key, Some(change))?;
    ws.update_column(&database, key, change).map_err(text)
}

fn remove(ws: &Workspace, id: &str, key: &str) -> CmdResult<()> {
    let database = database_of(ws, id)?;
    check_title_change(ws, &database, key, None)?;
    ws.remove_column(&database, key).map_err(text)
}

fn set_value(ws: &Workspace, id: &str, key: &str, value: Option<Value>) -> CmdResult<()> {
    let database = database_of(ws, id)?;
    write_cell(ws, &database, id, key, value)
}

#[tauri::command]
pub async fn add_page_property(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    name: String,
    kind: String,
) -> CmdResult<String> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("add_page_property", move || {
        let key = add(&Workspace::new(engine.root()), &id, &name, &kind)?;
        devlog::debug("app", format!("Page {id}: added {kind} property {key}"));
        edited();
        Ok(key)
    })
    .await
}

/// Change a property; arguments left out (null) stay as they are.
// A command takes its arguments one by one, as the window sends them.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn update_page_property(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    key: String,
    name: Option<String>,
    kind: Option<String>,
    position: Option<f64>,
    options: Option<Vec<String>>,
) -> CmdResult<()> {
    let change = ColumnChange {
        name: name.map(|n| name_of(&n, "property")).transpose()?,
        kind: kind.map(|k| column_type(&k)).transpose()?,
        position: position.filter(|p| p.is_finite()),
        options: options.map(clean_options),
    };
    let (engine, edited) = state.engine(&workspace)?;
    blocking("update_page_property", move || {
        update(&Workspace::new(engine.root()), &id, &key, &change)?;
        devlog::debug("app", format!("Page {id}: changed property {key}"));
        edited();
        Ok(())
    })
    .await
}

/// Remove a property. On a row, that's its database's column, for every row.
#[tauri::command]
pub async fn delete_page_property(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    key: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("delete_page_property", move || {
        remove(&Workspace::new(engine.root()), &id, &key)?;
        devlog::info("app", format!("Page {id}: removed property {key}"));
        edited();
        Ok(())
    })
    .await
}

/// Set a property's value; null empties it.
#[tauri::command]
pub async fn set_page_property_value(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    key: String,
    value: Option<Value>,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("set_page_property_value", move || {
        set_value(&Workspace::new(engine.root()), &id, &key, value)?;
        devlog::debug("app", format!("Page {id}: set property {key}"));
        edited();
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn workspace() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        (dir, ws)
    }

    #[test]
    fn a_page_outside_a_database_has_no_properties() {
        let (_dir, ws) = workspace();
        let page = ws.create_page("Trip", None).unwrap();
        assert!(add(&ws, &page, "When", "date").is_err());
        assert!(set_value(&ws, &page, "when", Some(json!("2026-12-01"))).is_err());
        assert!(
            ws.read_page_meta(&page).unwrap()["properties"]
                .as_object()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn a_rows_properties_are_its_database_columns_but_the_title() {
        let (_dir, ws) = workspace();
        let db = crate::databases::create(&ws, "Tasks").unwrap();
        let row = ws.add_row(&db, Map::new()).unwrap();
        set_title(&ws, &row, "Write the plan").unwrap();
        let due = add(&ws, &row, "Due", "date").unwrap();
        set_value(&ws, &row, &due, Some(json!("2026-12-01"))).unwrap();

        let (title, _, row_of) = row_parts(&ws, &db, &row).unwrap();
        let props = &row_of.properties;
        assert_eq!(title, "Write the plan");
        assert_eq!(ws.read_page_meta(&row).unwrap()["name"], "Write the plan");
        assert_eq!(row_of.name, "Tasks");
        assert_eq!(props.columns.len(), 1);
        assert_eq!(props.values[&due], "2026-12-01");
        // The column is the database's, for every row.
        assert!(ws.read_schema(&db).unwrap().column(&due).is_some());
        remove(&ws, &row, &due).unwrap();
        assert_eq!(ws.read_schema(&db).unwrap().columns.len(), 1);
        // The title column can't go.
        let title_column = ws.read_schema(&db).unwrap().columns[0].id.clone();
        assert!(remove(&ws, &row, &title_column).is_err());
    }

    #[test]
    fn a_rows_title_is_its_pages_wherever_the_title_column_is() {
        let (_dir, ws) = workspace();
        let db = crate::databases::create(&ws, "Tasks").unwrap();
        let n = ws
            .add_column(&db, "N", docsync::database::ColumnType::Number)
            .unwrap();
        let title = ws.read_schema(&db).unwrap().title_column().unwrap().id.clone();
        update(&ws, "x", &title, &ColumnChange::default()).unwrap_err();
        let row = ws.add_row(&db, Map::new()).unwrap();
        let after_n = ColumnChange {
            position: Some(5.0),
            ..Default::default()
        };
        update(&ws, &row, &title, &after_n).unwrap();
        assert_eq!(ws.read_schema(&db).unwrap().columns[1].id, title);
        set_title(&ws, &row, "First").unwrap();
        let (shown, _, row_of) = row_parts(&ws, &db, &row).unwrap();
        let props = row_of.properties;
        assert_eq!(shown, "First");
        assert_eq!(props.columns.len(), 1);
        assert_eq!(props.columns[0].id, n);
        assert_eq!(ws.read_row(&db, &row).unwrap().cells[&title], "First");
    }
}
