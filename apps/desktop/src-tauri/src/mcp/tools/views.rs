//! The tools for how a database page shows its database: its views (a
//! table or a board, grouped and sorted by columns named as the user sees
//! them) and the order of a board's cards (`docsync::database_page`).

use std::collections::BTreeMap;

use docsync::Workspace;
use docsync::database::{ColumnType, Schema};
use docsync::database_page::{DatabasePage, Sort, View, ViewType};
use docsync::workspace::new_id;
use serde_json::{Value, json};

use super::arrange::drop_positions;
use super::{Tools, column_named, optional, page_kind, required, schema_of};
use crate::commands::{CmdResult, text};
use crate::databases::write_row_positions;
use crate::page_properties::Kind;

/// What a view is set up with, as set_view and create_database take it.
pub(super) fn view_properties() -> Value {
    json!({
        "name": { "type": "string", "description": "The view's tab label." },
        "type": { "type": "string", "enum": ["table", "board"], "description": "A board shows a card per row, in a lane per choice of a select or checkbox column." },
        "group_by": { "type": "string", "description": "A board's lanes: a select or checkbox column. Left out: the first there is." },
        "sort_by": { "type": ["string", "null"], "description": "A column to sort by; \"\" or null for the order the rows were added in (a board's: the order its cards were put in)." },
        "descending": { "type": "boolean" },
    })
}

pub(super) fn definitions() -> Vec<Value> {
    let mut set_view = view_properties();
    let set_view = set_view.as_object_mut().unwrap();
    set_view.insert(
        "page".into(),
        json!({ "type": "string", "description": "The id of the page that shows the database." }),
    );
    set_view.insert("view".into(), json!({ "type": "string", "description": "The name of the view to change, as read_page lists them. Left out: a new view." }));
    vec![
        json!({
            "name": "set_view",
            "description": "Add a view to a page that shows a database, or change one: a table or \
                            a board, what a board groups its cards by, and what it's sorted by. \
                            read_page on the page lists its views.",
            "inputSchema": { "type": "object", "properties": set_view, "required": ["page"] },
        }),
        json!({
            "name": "move_row",
            "description": "Move a card on a board, before or after another, as dragging it does. \
                            A board sorted by a column, and a table, show rows in their own order. \
                            To move a card to another lane, change its cell with update_row.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "row": { "type": "string", "description": "The row's id." },
                    "page": { "type": "string", "description": "The id of the page that shows the board." },
                    "view": { "type": "string", "description": "The board's name. Left out: the page's only board." },
                    "before": { "type": "string", "description": "The id of the row to put it just before." },
                    "after": { "type": "string", "description": "The id of the row to put it just after." },
                },
                "required": ["row", "page"],
            },
        }),
    ]
}

/// A database page's views for read_page: columns by name.
pub(super) fn views_json(ws: &Workspace, shown: &DatabasePage) -> Value {
    let schema = shown.database.as_deref().and_then(|db| ws.read_schema(db).ok());
    let name_of = |id: &str| schema.as_ref().and_then(|s| s.column(id)).map(|c| c.name.clone());
    shown
        .views
        .iter()
        .map(|view| {
            let mut entry = json!({ "name": view.name, "type": view.kind.as_str() });
            if let Some(group) = view.group_by.as_deref().and_then(name_of) {
                entry["group_by"] = group.into();
            }
            if let Some(sort) = &view.sort
                && let Some(column) = name_of(&sort.column)
            {
                entry["sort_by"] = column.into();
                entry["descending"] = sort.descending.into();
            }
            entry
        })
        .collect()
}

/// Set `view` up as `args` say: its type, name, grouping and sort. What
/// `args` leave out stays as it is.
pub(super) fn set_up(view: &mut View, schema: &Schema, args: &Value) -> CmdResult<()> {
    if let Some(kind) = optional(args, "type") {
        view.kind = ViewType::parse(kind)
            .ok_or_else(|| format!("“{kind}” isn't a kind of view: give “table” or “board”."))?;
    }
    if let Some(name) = optional(args, "name") {
        let name = name.trim();
        if name.is_empty() {
            return Err("A view needs a name.".into());
        }
        view.name = name.to_string();
    }
    if let Some(group) = optional(args, "group_by") {
        let column = column_named(schema, group)?;
        if !matches!(column.kind, ColumnType::Select | ColumnType::Checkbox) {
            return Err(format!(
                "A board groups by a select or checkbox column, and “{}” is a {} column.",
                column.name,
                column.kind.as_str()
            ));
        }
        view.group_by = Some(column.id.clone());
    }
    if view.group_by.is_some() && view.kind != ViewType::Board {
        view.group_by = None;
        if optional(args, "group_by").is_some() {
            return Err("Only a board groups its rows: give “type”: “board” too.".into());
        }
    }
    if view.kind == ViewType::Board
        && !schema
            .columns
            .iter()
            .any(|c| matches!(c.kind, ColumnType::Select | ColumnType::Checkbox))
    {
        return Err(format!(
            "A board groups its cards by a select or checkbox column, and “{}” has none: add one with add_column first.",
            schema.name
        ));
    }
    match args.get("sort_by") {
        Some(Value::Null) => view.sort = None,
        Some(Value::String(column)) if column.trim().is_empty() => view.sort = None,
        Some(Value::String(column)) => {
            view.sort = Some(Sort {
                column: column_named(schema, column)?.id.clone(),
                descending: args["descending"].as_bool().unwrap_or(false),
            });
        }
        Some(_) => return Err("“sort_by” is a column's name.".into()),
        None => {
            if let (Some(sort), Some(descending)) = (&mut view.sort, args["descending"].as_bool()) {
                sort.descending = descending;
            }
        }
    }
    Ok(())
}

impl Tools {
    pub(super) fn call_views(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        Some(match name {
            "set_view" => self.set_view(args),
            "move_row" => self.move_row(args),
            _ => return None,
        })
    }

    fn set_view(&mut self, args: &Value) -> CmdResult<Value> {
        let page = required(args, "page")?;
        let ws = self.ws();
        let (shown, schema) = database_page(&ws, page)?;
        let mut view = match optional(args, "view") {
            Some(name) => view_named(&shown, name)?.clone(),
            None => {
                let kind = optional(args, "type")
                    .and_then(ViewType::parse)
                    .unwrap_or(ViewType::Table);
                let base = if kind == ViewType::Board { "Board" } else { "Table" };
                let position = shown
                    .views
                    .iter()
                    .filter_map(|v| v.position)
                    .fold(-1.0, f64::max)
                    .floor()
                    + 1.0;
                View::new(&new_id(), &new_view_name(&shown.views, base), kind, position)
            }
        };
        set_up(&mut view, &schema, args)?;
        if shown
            .views
            .iter()
            .any(|other| other.id != view.id && other.name.eq_ignore_ascii_case(&view.name))
        {
            return Err(format!("The page has a view “{}” already.", view.name));
        }
        let message = format!("Set up the view “{}” of “{}”", view.name, schema.name);
        self.edit(&message, |edit| {
            edit.workspace()
                .set_page_view(page, &view.id, Some(&view))
                .map_err(text)
        })?;
        let (shown, _) = database_page(&self.ws(), page)?;
        Ok(json!({ "page": page, "views": views_json(&self.ws(), &shown) }))
    }

    fn move_row(&mut self, args: &Value) -> CmdResult<Value> {
        let row = required(args, "row")?;
        let page = required(args, "page")?;
        let ws = self.ws();
        let (shown, schema) = database_page(&ws, page)?;
        let db = shown.database.clone().unwrap_or_default();
        page_kind(&ws, row)?;
        if ws.find_row(row).as_deref() != Some(db.as_str()) {
            return Err(format!(
                "“{row}” isn't a row of “{}”. Find rows with query_database.",
                schema.name
            ));
        }
        let view = match optional(args, "view") {
            Some(name) => view_named(&shown, name)?,
            None => {
                let mut boards = shown.views.iter().filter(|v| v.kind == ViewType::Board);
                match (boards.next(), boards.next()) {
                    (Some(board), None) => board,
                    (None, _) => {
                        return Err("The page has no board: only a board's cards are ordered by hand.".into());
                    }
                    (Some(_), Some(_)) => {
                        return Err("The page has several boards: say which with “view”.".into());
                    }
                }
            }
        };
        if view.kind != ViewType::Board {
            return Err(format!(
                "“{}” is a table: only a board's cards are ordered by hand.",
                view.name
            ));
        }
        if view.sort.is_some() {
            return Err(format!(
                "“{}” is sorted by a column, which decides its order: take the sort off with set_view first.",
                view.name
            ));
        }
        let (before, after) = (optional(args, "before"), optional(args, "after"));
        if before.is_some() == after.is_some() {
            return Err("Give the row to put it “before” or “after”.".into());
        }
        // The board's order: where each card was last put, else its row's place.
        let rows = ws.read_rows(&db).map_err(text)?;
        let key = |r: &docsync::database::Row| {
            r.view_positions
                .get(&view.id)
                .copied()
                .or(r.position)
                .unwrap_or(f64::INFINITY)
        };
        let mut order: Vec<(&str, f64)> = rows.iter().map(|r| (r.id.as_str(), key(r))).collect();
        order.sort_by(|a, b| a.1.total_cmp(&b.1));
        let item = *order
            .iter()
            .find(|(id, _)| *id == row)
            .expect("the row is in its database");
        order.retain(|(id, _)| *id != row);
        let place = |id: &str| {
            order
                .iter()
                .position(|(other, _)| *other == id)
                .ok_or_else(|| format!("“{id}” isn't another row of “{}”.", schema.name))
        };
        let index = match (before, after) {
            (Some(next), _) => place(next)?,
            (_, Some(previous)) => place(previous)? + 1,
            _ => unreachable!(),
        };
        let positions: BTreeMap<String, f64> = drop_positions(&order, index, item).into_iter().collect();
        let message = format!("Move a card on “{}” of “{}”", view.name, schema.name);
        self.edit(&message, |edit| {
            write_row_positions(edit.workspace(), &db, &view.id, &positions)
        })?;
        Ok(json!({ "row": row, "view": view.name }))
    }
}

/// Page `id` as a page that shows a database, with that database's schema.
fn database_page(ws: &Workspace, id: &str) -> CmdResult<(DatabasePage, Schema)> {
    let not = "This page doesn't show a database: find the pages that do with list_databases.";
    if !matches!(page_kind(ws, id)?, Kind::Page) {
        return Err(not.into());
    }
    let meta = ws.read_page_meta(id).map_err(text)?;
    let shown = DatabasePage::from_meta(&meta).ok_or(not)?;
    let db = shown
        .database
        .as_deref()
        .ok_or("The page doesn't show a database yet: the person picks one in the app.")?;
    let schema = schema_of(ws, db)?;
    Ok((shown, schema))
}

fn view_named<'a>(shown: &'a DatabasePage, name: &str) -> CmdResult<&'a View> {
    let wanted = name.trim().to_lowercase();
    shown
        .views
        .iter()
        .find(|v| v.name.to_lowercase() == wanted || v.id == name)
        .ok_or_else(|| {
            let names: Vec<String> = shown.views.iter().map(|v| format!("“{}”", v.name)).collect();
            format!("The page has no view “{name}”. Its views: {}.", names.join(", "))
        })
}

/// A name no other view has: "Board", "Board 2", … (as the window's `newViewName`).
fn new_view_name(views: &[View], base: &str) -> String {
    let taken = |name: &str| views.iter().any(|v| v.name == name);
    if !taken(base) {
        return base.to_string();
    }
    (2..)
        .map(|n| format!("{base} {n}"))
        .find(|name| !taken(name))
        .expect("a free name")
}
