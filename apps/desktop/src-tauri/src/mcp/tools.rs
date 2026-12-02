//! The tools an agent has: search, read pages, create and update pages,
//! show a page in the app's window, create databases, add and change rows,
//! query databases and list backlinks; moving pages and naming the space
//! (`arrange.rs`); adding files to pages (`files.rs`); changing columns
//! and page properties (`columns.rs`) and views (`views.rs`). Nothing
//! deletes: that waits for the Trash. A server started for an agent also
//! has the tools to change that agent itself (`itself.rs`) and for its
//! Inbox items (`inbox.rs`).
//!
//! Each change runs in one `SyncEngine::edit`, so it's committed whole, in
//! the agent's name. Columns are named as the user sees them, never by id,
//! and values are checked against their column's type, as the window's are.

mod arrange;
mod columns;
mod files;
mod inbox;
mod itself;
mod views;

use std::cmp::Ordering;
use std::collections::HashMap;

use docsync::database::{Column, ColumnChange, ColumnType, Schema};
use docsync::database_page::DatabasePage;
use docsync::workspace::{TITLE_COLUMN, new_id, page_name};
use docsync::{Editing, PageWrite, SyncEngine, Workspace};
use serde_json::{Map, Value, json};

use crate::commands::{CmdResult, text};
use crate::page_properties::{self, Kind, Properties};
use crate::tree::PageSummary;
use crate::{databases, links, search, tree};

pub use itself::{For, NEW_AGENT};

pub struct Tools {
    engine: SyncEngine,
    /// Each page's text as the agent last saw it. When it writes a page's
    /// whole text again, this is what it started from, so what a person
    /// changed in between is merged in rather than lost.
    seen: HashMap<String, String>,
    /// Whom it works for: an agent can change itself.
    who: For,
}

/// The tools as `tools/list` gives them, for `who`.
pub fn definitions(who: &For) -> Value {
    let mut tools = workspace_definitions();
    if let Value::Array(tools) = &mut tools {
        tools.extend(arrange::definitions());
        tools.extend(files::definitions());
        tools.extend(columns::definitions());
        tools.extend(views::definitions());
        tools.extend(itself::definitions(who));
        tools.extend(inbox::definitions(who));
    }
    tools
}

/// The tools everyone has, for the workspace.
fn workspace_definitions() -> Value {
    let page_id = json!({ "type": "string", "description": "The page's id." });
    let cells = "an object of column name → value. Text, select and url values are strings, a \
                 number is a number, a checkbox true or false, a date \"YYYY-MM-DD\". A select \
                 value that isn't an option yet becomes one.";
    json!([
        {
            "name": "list_pages",
            "description": "Every page in the workspace as a flat list, in sidebar order: its id, \
                            title, icon, parent page and kind (\"page\", or \"database\" for a page \
                            that shows a database). Rows of databases aren't listed: get them with \
                            query_database.",
            "inputSchema": { "type": "object", "properties": {} },
        },
        {
            "name": "search",
            "description": "Find pages (and database rows) whose title or text contains the words \
                            given, ignoring case. Pages named for it come first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "The text to look for, as written." },
                    "limit": { "type": "integer", "description": "How many pages at most (20 if left out)." },
                },
                "required": ["query"],
            },
        },
        {
            "name": "read_page",
            "description": "A page's title, kind, icon, parent, properties and how it's shown, then \
                            its text as Markdown. A database row is a page too: its properties are \
                            its cells. A page that shows a database lists its views.",
            "inputSchema": { "type": "object", "properties": { "id": page_id }, "required": ["id"] },
        },
        {
            "name": "create_page",
            "description": "Create a page. Returns its id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "text": { "type": "string", "description": "The page's text, as Markdown, without its title." },
                    "parent": { "type": "string", "description": "The id of the page to put it under. Left out: the top level." },
                },
                "required": ["title"],
            },
        },
        {
            "name": "update_page",
            "description": "Change a page: its title, its text, its properties, its icon or how it's \
                            shown. For the \
                            text give one of “edits” (best for a change to part of a page), \
                            “append” or “text” (the whole text again). The user may be typing in \
                            the same page: their changes are kept and merged with yours. Works on a \
                            database row's own text too.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": page_id,
                    "title": { "type": "string", "description": "A new title." },
                    "edits": {
                        "type": "array",
                        "description": "Replace pieces of the text. Each old_text must be in the page exactly once, as read_page gave it.",
                        "items": {
                            "type": "object",
                            "properties": { "old_text": { "type": "string" }, "new_text": { "type": "string" } },
                            "required": ["old_text", "new_text"],
                        },
                    },
                    "append": { "type": "string", "description": "Markdown to add at the end of the page." },
                    "text": { "type": "string", "description": "The page's whole new text, as Markdown." },
                    "properties": {
                        "type": "object",
                        "description": format!("Its properties to set, by name: {cells} null empties one. A \
                                                page gets one it doesn't have yet, of the type the value \
                                                implies (add_column gives it another type first); a \
                                                database row's are its database's columns."),
                    },
                    "icon": {
                        "type": ["string", "null"],
                        "description": "The icon shown before its title: an emoji (“📚”), one of the app's \
                                        Fluent icons by name (“fluent:calendar”), or an image in the \
                                        page's assets (“assets/<file>”, from add_file). \"\" or null removes it.",
                    },
                    "width": {
                        "type": "string",
                        "enum": ["normal", "full"],
                        "description": "“full”: the text as wide as the window.",
                    },
                    "text_size": { "type": "string", "enum": ["small", "normal", "large"] },
                },
                "required": ["id"],
            },
        },
        {
            "name": "show_page",
            "description": "Show a page in the Sawmill window, in place of the one that's open \
                            there: when the user asks to open, go to or see a page. A database \
                            row can be shown too. Fails when Sawmill isn't open on this workspace.",
            "inputSchema": { "type": "object", "properties": { "id": page_id }, "required": ["id"] },
        },
        {
            "name": "list_databases",
            "description": "Every database: its id, name, columns (with their types and options), \
                            how many rows it has and the pages that show it.",
            "inputSchema": { "type": "object", "properties": {} },
        },
        {
            "name": "create_database",
            "description": "Create a database, and a page that shows it: as a table, or as a board \
                            with “view”. It has a title column called “Name”; give the other \
                            columns. Returns the ids of the database and of its page.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "columns": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": { "type": "string" },
                                "type": {
                                    "type": "string",
                                    "enum": ["text", "number", "checkbox", "select", "date", "url", "title"],
                                    "description": "“text” if left out. “title” renames the title column instead of adding one.",
                                },
                                "options": { "type": "array", "items": { "type": "string" }, "description": "A select column's choices." },
                            },
                            "required": ["name"],
                        },
                    },
                    "parent": { "type": "string", "description": "The id of the page to put the database's page under. Left out: the top level." },
                    "view": {
                        "type": "object",
                        "description": "How its page shows it, as set_view takes it. Left out: a table.",
                        "properties": views::view_properties(),
                    },
                },
                "required": ["name"],
            },
        },
        {
            "name": "add_rows",
            "description": "Add rows to a database, in the order given. Returns their ids. A row is \
                            a page: give it text of its own with update_page.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": "The database's id." },
                    "rows": { "type": "array", "items": { "type": "object" }, "description": format!("Each row is {cells}") },
                },
                "required": ["database", "rows"],
            },
        },
        {
            "name": "update_row",
            "description": "Change cells of a database row. Cells left out stay as they are.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "row": { "type": "string", "description": "The row's id." },
                    "cells": { "type": "object", "description": format!("The cells to change: {cells} null empties a cell.") },
                },
                "required": ["row", "cells"],
            },
        },
        {
            "name": "query_database",
            "description": "A database's columns and rows, each row with its id and its cells by \
                            column name (an empty cell is left out).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": "The database's id." },
                    "where": { "type": "object", "description": "Only rows whose cells equal these: column name → value (text ignoring case; null for an empty cell)." },
                    "sort_by": { "type": "string", "description": "A column name. Left out: the order the rows were added in." },
                    "descending": { "type": "boolean" },
                    "limit": { "type": "integer", "description": "How many rows at most (100 if left out)." },
                },
                "required": ["database"],
            },
        },
        {
            "name": "list_backlinks",
            "description": "The pages that link to a page, each with the line the link is in.",
            "inputSchema": { "type": "object", "properties": { "id": page_id }, "required": ["id"] },
        },
    ])
}

impl Tools {
    pub fn new(engine: SyncEngine, who: For) -> Self {
        Self {
            engine,
            seen: HashMap::new(),
            who,
        }
    }

    pub fn who(&self) -> &For {
        &self.who
    }

    pub fn engine(&self) -> &SyncEngine {
        &self.engine
    }

    /// Run a tool: the blocks of text it answers with, or why it couldn't.
    /// `None` when there's no such tool.
    pub fn call(&mut self, name: &str, args: &Value) -> Option<CmdResult<Vec<String>>> {
        let one = |value: Value| vec![value.to_string()];
        Some(match name {
            "list_pages" => self.list_pages().map(one),
            "search" => self.search(args).map(one),
            "read_page" => self.read_page(args),
            "create_page" => self.create_page(args).map(one),
            "update_page" => self.update_page(args).map(one),
            "show_page" => self.show_page(args).map(one),
            "list_databases" => self.list_databases().map(one),
            "create_database" => self.create_database(args).map(one),
            "add_rows" => self.add_rows(args).map(one),
            "update_row" => self.update_row(args).map(one),
            "query_database" => self.query_database(args).map(one),
            "list_backlinks" => self.list_backlinks(args).map(one),
            _ => {
                let own = self.call_arrange(name, args);
                let own = own.or_else(|| self.call_files(name, args));
                let own = own.or_else(|| self.call_columns(name, args));
                let own = own.or_else(|| self.call_views(name, args));
                let own = own.or_else(|| self.call_itself(name, args));
                let own = own.or_else(|| self.call_inbox(name, args));
                return own.map(|result| result.map(one));
            }
        })
    }

    fn ws(&self) -> Workspace {
        Workspace::new(self.engine.root())
    }

    /// Change the workspace as the agent: one commit, described by `message`.
    fn edit<T>(&self, message: &str, change: impl FnOnce(&Editing) -> CmdResult<T>) -> CmdResult<T> {
        self.engine.edit(message, |edit| Ok(change(edit))).map_err(text)?
    }

    /// Remember a page's text as it is now, as what the agent last saw.
    fn saw(&mut self, id: &str) {
        let body = self.ws().read_body(id).unwrap_or_default();
        self.seen.insert(id.to_string(), body);
    }

    // ---- pages -----------------------------------------------------------

    fn list_pages(&self) -> CmdResult<Value> {
        let pages = tree::list_pages(&self.ws()).map_err(text)?;
        Ok(pages.iter().filter(|p| p.kind != "row").map(page_json).collect())
    }

    fn search(&self, args: &Value) -> CmdResult<Value> {
        let query = required(args, "query")?.trim();
        if query.is_empty() {
            return Err("Give the text to look for in “query”.".into());
        }
        let ws = self.ws();
        let pages = tree::list_pages(&ws).map_err(text)?;
        let in_text: HashMap<String, search::TextMatch> = search::search_text(&ws, query, usize::MAX)
            .map_err(text)?
            .into_iter()
            .map(|found| (found.page.clone(), found))
            .collect();
        let needle = query.to_lowercase();
        let mut found = Vec::new();
        // Pages named for it first, then the ones that only mention it.
        for by_title in [true, false] {
            for page in &pages {
                let titled = page.title.to_lowercase().contains(&needle);
                let mention = in_text.get(&page.id);
                if titled != by_title || (!titled && mention.is_none()) {
                    continue;
                }
                let mut entry = page_json(page);
                if let Some(mention) = mention {
                    entry["text"] = format!("{}{}{}", mention.before, mention.matched, mention.after).into();
                    entry["matches"] = mention.count.into();
                }
                found.push(entry);
            }
        }
        let total = found.len();
        found.truncate(limit(args, 20));
        Ok(json!({ "pages": found, "total": total }))
    }

    fn read_page(&mut self, args: &Value) -> CmdResult<Vec<String>> {
        let id = required(args, "id")?;
        let ws = self.ws();
        let mut page = json!({ "id": id });
        let meta = match page_kind(&ws, id)? {
            Kind::Page => {
                let meta = ws.read_page_meta(id).unwrap_or_default();
                page["title"] = page_name(&meta).into();
                page["kind"] = "page".into();
                if let Some(parent) = meta["parent"].as_str() {
                    page["parent"] = parent.into();
                }
                if let Some(shown) = DatabasePage::from_meta(&meta) {
                    page["kind"] = "database".into();
                    page["views"] = views::views_json(&ws, &shown);
                    page["database"] = shown.database.into();
                }
                page["properties"] = named_properties(page_properties::page_properties(&meta));
                meta
            }
            Kind::Row { database } => {
                let (title, meta, properties, _) = page_properties::row_parts(&ws, &database, id)?;
                page["title"] = title.into();
                page["kind"] = "row".into();
                page["database"] = database.into();
                page["properties"] = named_properties(properties);
                meta
            }
        };
        if let Some(icon) = docsync::workspace::page_icon(&meta) {
            page["icon"] = icon.into();
        }
        // Only what isn't the default, by the names update_page takes.
        for (key, arg) in [("width", "width"), ("textSize", "text_size")] {
            if let Some(value) = crate::commands::display_option(&meta, key) {
                page[arg] = value.into();
            }
        }
        self.saw(id);
        let mut blocks = vec![page.to_string()];
        blocks.extend(self.seen.get(id).filter(|body| !body.is_empty()).cloned());
        Ok(blocks)
    }

    fn create_page(&mut self, args: &Value) -> CmdResult<Value> {
        let title = required(args, "title")?.trim();
        let parent = optional(args, "parent");
        let body = with_newline(optional(args, "text").unwrap_or_default());
        let id = self.edit(&format!("Create page “{}”", shown(title)), |edit| {
            let ws = edit.workspace();
            if let Some(parent) = parent {
                check_parent(ws, parent)?;
            }
            let id = new_id();
            ws.create_page_with(&id, title, parent, Map::new(), &body)
                .map_err(text)?;
            // Front matter is the page's name and properties, not its text.
            ws.lift_front_matter(&id).map_err(text)?;
            Ok(id)
        })?;
        self.saw(&id);
        Ok(json!({ "id": id }))
    }

    fn update_page(&mut self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "id")?;
        let title = optional(args, "title").map(str::trim);
        let whole = optional(args, "text").map(with_newline);
        let append = optional(args, "append");
        let edits = edits_from(args.get("edits"))?;
        let looks = Looks::from_args(args)?;
        let ways =
            usize::from(whole.is_some()) + usize::from(append.is_some()) + usize::from(!edits.is_empty());
        if ways > 1 {
            return Err("Give one of “edits”, “append” and “text”.".into());
        }
        let ws = self.ws();
        page_kind(&ws, id)?;
        let properties = columns::PropertyValues::from_args(&ws, id, args)?;
        if ways == 0 && title.is_none() && looks.is_empty() && properties.is_none() {
            return Err(
                "Nothing to change: give a title, edits, append, text, properties, an icon, width or text_size."
                    .into(),
            );
        }
        let meta = ws.read_page_meta(id).unwrap_or_default();
        if ways > 0 && ws.find_row(id).is_none() && DatabasePage::from_meta(&meta).is_some() {
            return Err(
                "This page shows a database and has no text of its own. Change the database's rows with add_rows and update_row."
                    .into(),
            );
        }
        let seen = self.seen.get(id);
        let message = format!("Update page “{}”", shown(title.unwrap_or(page_name(&meta))));
        let write = self.edit(&message, |edit| {
            let ws = edit.workspace();
            page_kind(ws, id)?;
            let current = ws.read_body(id).unwrap_or_default();
            // Work out the text before writing anything, so a piece of text
            // that isn't there changes nothing, the title included.
            let pieced = match append {
                _ if !edits.is_empty() => Some(with_edits(&current, &edits)?),
                Some(more) => Some(appended(&current, more)),
                None => None,
            };
            // First, as it can refuse an icon: then nothing is changed.
            looks.apply(ws, id)?;
            if let Some(properties) = &properties {
                properties.apply(ws, id)?;
            }
            if let Some(title) = title {
                ws.set_title(id, title).map_err(text)?;
            }
            let write = match (&whole, pieced) {
                (Some(whole), _) => {
                    let base = seen.unwrap_or(&current);
                    edit.write_page_body(id, base, whole).map_err(text)?
                }
                (None, Some(body)) => {
                    ws.write_body(id, &body).map_err(text)?;
                    PageWrite::Written
                }
                (None, None) => PageWrite::Written,
            };
            ws.lift_front_matter(id).map_err(text)?;
            Ok(write)
        })?;
        self.saw(id);
        let mut result = json!({ "id": id });
        if let PageWrite::Merged { conflicts, .. } = write {
            result["note"] = match conflicts {
                0 => "The page had changed since you read it. Those changes and yours were merged; \
                      read the page to see the result."
                    .to_string(),
                n => format!(
                    "The page had changed since you read it. Those changes and yours were merged, \
                     but {n} passage(s) changed on both sides: both versions are in the page, in a \
                     conflict block, for the user to choose between. Leave those blocks as they are."
                ),
            }
            .into();
        }
        Ok(result)
    }

    /// Not a change to the workspace: the window goes to the page, which
    /// only the app itself can do (see `show.rs`).
    fn show_page(&self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "id")?;
        page_kind(&self.ws(), id)?;
        if crate::show::ask(self.engine.root(), id) {
            Ok(json!({ "shown": id }))
        } else {
            Err("Sawmill isn't open on this workspace, so the page couldn't be shown there.".into())
        }
    }

    fn list_backlinks(&self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "id")?;
        let ws = self.ws();
        page_kind(&ws, id)?;
        let pages = tree::list_pages(&ws).map_err(text)?;
        let found = links::backlinks(&ws, id).map_err(text)?;
        Ok(found
            .into_iter()
            .filter_map(|link| {
                let mut entry = page_json(pages.iter().find(|p| p.id == link.page)?);
                entry["text"] = link.line.into();
                Some(entry)
            })
            .collect())
    }

    // ---- databases -------------------------------------------------------

    fn list_databases(&self) -> CmdResult<Value> {
        let ws = self.ws();
        let pages = tree::list_pages(&ws).map_err(text)?;
        let mut all = Vec::new();
        for id in ws.list_databases().map_err(text)? {
            let Ok(schema) = ws.read_schema(&id) else { continue };
            let of_kind = |kind: &'static str| {
                let id = id.clone();
                pages
                    .iter()
                    .filter(move |p| p.kind == kind && p.database.as_deref() == Some(id.as_str()))
            };
            all.push(json!({
                "id": id,
                "name": schema.name,
                "columns": columns_json(&schema),
                "rows": of_kind("row").count(),
                "pages": of_kind("database").map(|p| p.id.as_str()).collect::<Vec<_>>(),
            }));
        }
        Ok(all.into())
    }

    fn create_database(&mut self, args: &Value) -> CmdResult<Value> {
        let name = databases::name_of(required(args, "name")?, "database")?;
        let parent = optional(args, "parent");
        let columns = new_columns(args.get("columns"))?;
        let view_args = args.get("view").filter(|v| !v.is_null()).cloned();
        if view_args.as_ref().is_some_and(|v| !v.is_object()) {
            return Err("“view” is an object: {\"type\": \"board\", \"group_by\": …}.".into());
        }
        self.edit(&format!("Create database “{name}”"), |edit| {
            let ws = edit.workspace();
            if let Some(parent) = parent {
                check_parent(ws, parent)?;
            }
            let db = databases::create(ws, &name)?;
            for column in &columns {
                let mut change = ColumnChange::default();
                let id = if column.kind == ColumnType::Title {
                    change.name = Some(column.name.clone());
                    TITLE_COLUMN.to_string()
                } else {
                    ws.add_column(&db, &column.name, column.kind).map_err(text)?
                };
                if !column.options.is_empty() {
                    change.options = Some(column.options.clone());
                }
                if change != ColumnChange::default() {
                    ws.update_column(&db, &id, &change).map_err(text)?;
                }
            }
            let page = ws.create_database_page(&name, parent, Some(&db)).map_err(text)?;
            let schema = ws.read_schema(&db).map_err(text)?;
            if let Some(view_args) = &view_args {
                let meta = ws.read_page_meta(&page).map_err(text)?;
                let shown = DatabasePage::from_meta(&meta).ok_or("The page shows no database.")?;
                let mut view = shown.views[0].clone();
                views::set_up(&mut view, &schema, view_args)?;
                ws.set_page_view(&page, &view.id, Some(&view)).map_err(text)?;
            }
            Ok(json!({ "database": db, "page": page, "columns": columns_json(&schema) }))
        })
    }

    fn add_rows(&mut self, args: &Value) -> CmdResult<Value> {
        let db = required(args, "database")?;
        let schema = schema_of(&self.ws(), db)?;
        let rows = args["rows"]
            .as_array()
            .filter(|rows| !rows.is_empty())
            .ok_or("Give the rows to add in “rows”, each an object of column name → value.")?;
        // Every value is checked before the first row is written.
        let rows = rows
            .iter()
            .map(|row| cells_for(&schema, row))
            .collect::<CmdResult<Vec<_>>>()?;
        let message = match rows.len() {
            1 => format!("Add a row to “{}”", schema.name),
            n => format!("Add {n} rows to “{}”", schema.name),
        };
        self.edit(&message, |edit| {
            let ws = edit.workspace();
            let mut ids = Vec::new();
            for cells in &rows {
                let row = ws.add_row(db, Map::new()).map_err(text)?;
                for (column, value) in cells.iter().filter(|(_, value)| value.is_some()) {
                    databases::write_cell(ws, db, &row, column, value.clone())?;
                }
                ids.push(row);
            }
            Ok(json!({ "rows": ids }))
        })
    }

    fn update_row(&mut self, args: &Value) -> CmdResult<Value> {
        let row = required(args, "row")?;
        let ws = self.ws();
        let db = ws
            .find_row(row)
            .filter(|db| ws.database_exists(db))
            .ok_or_else(|| format!("No row has the id “{row}”. Find rows with query_database."))?;
        let schema = schema_of(&ws, &db)?;
        let cells = cells_for(&schema, &args["cells"])?;
        if cells.is_empty() {
            return Err("Give the cells to change in “cells”, as column name → value.".into());
        }
        self.edit(&format!("Update a row of “{}”", schema.name), |edit| {
            for (column, value) in &cells {
                databases::write_cell(edit.workspace(), &db, row, column, value.clone())?;
            }
            Ok(json!({ "row": row }))
        })
    }

    fn query_database(&self, args: &Value) -> CmdResult<Value> {
        let db = required(args, "database")?;
        let ws = self.ws();
        let schema = schema_of(&ws, db)?;
        let mut wanted = Vec::new();
        if let Some(cells) = args.get("where").and_then(Value::as_object) {
            for (name, value) in cells {
                wanted.push((&column_named(&schema, name)?.id, value));
            }
        }
        let mut rows = ws.read_rows(db).map_err(text)?;
        rows.retain(|row| {
            wanted
                .iter()
                .all(|(column, value)| cell_equals(row.cells.get(*column), value))
        });
        if let Some(name) = optional(args, "sort_by") {
            let column = &column_named(&schema, name)?.id;
            let descending = args["descending"].as_bool().unwrap_or(false);
            // Empty cells last, whichever way round.
            rows.sort_by(|a, b| match (a.cells.get(column), b.cells.get(column)) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) if descending => compare_cells(b, a),
                (Some(a), Some(b)) => compare_cells(a, b),
            });
        }
        let total = rows.len();
        rows.truncate(limit(args, 100));
        let rows: Vec<Value> = rows
            .iter()
            .map(|row| {
                let cells: Map<String, Value> = schema
                    .columns
                    .iter()
                    .filter_map(|c| Some((c.name.clone(), row.cells.get(&c.id)?.clone())))
                    .collect();
                json!({ "id": row.id, "cells": cells })
            })
            .collect();
        Ok(json!({
            "database": db,
            "name": schema.name,
            "columns": columns_json(&schema),
            "total": total,
            "rows": rows,
        }))
    }
}

// ---- arguments -------------------------------------------------------------

fn required<'a>(args: &'a Value, key: &str) -> CmdResult<&'a str> {
    args[key]
        .as_str()
        .ok_or_else(|| format!("“{key}” is needed, as text."))
}

fn optional<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args[key].as_str()
}

/// How many results at most: “limit”, or `default` without one.
fn limit(args: &Value, default: usize) -> usize {
    args["limit"].as_u64().map_or(default, |n| n.max(1) as usize)
}

/// An id names a folder in the workspace: nothing that could lead out of
/// it is one, whatever the agent was told to pass.
fn is_id(id: &str) -> bool {
    !id.is_empty() && !id.contains(['/', '\\', '.'])
}

/// The “edits” argument: pieces of text and what replaces each.
fn edits_from(value: Option<&Value>) -> CmdResult<Vec<(String, String)>> {
    let Some(value) = value.filter(|v| !v.is_null()) else {
        return Ok(Vec::new());
    };
    let wrong = "“edits” is a list of {\"old_text\": …, \"new_text\": …}.";
    let mut edits = Vec::new();
    for edit in value.as_array().ok_or(wrong)? {
        let old = edit["old_text"]
            .as_str()
            .filter(|old| !old.is_empty())
            .ok_or(wrong)?;
        let new = edit["new_text"].as_str().ok_or(wrong)?;
        edits.push((old.to_string(), new.to_string()));
    }
    Ok(edits)
}

struct NewColumn {
    name: String,
    kind: ColumnType,
    options: Vec<String>,
}

/// The “columns” argument of create_database. A title column renames the
/// one every database has.
fn new_columns(value: Option<&Value>) -> CmdResult<Vec<NewColumn>> {
    let Some(value) = value.filter(|v| !v.is_null()) else {
        return Ok(Vec::new());
    };
    let wrong = "“columns” is a list of {\"name\": …, \"type\": …}.";
    let mut columns: Vec<NewColumn> = Vec::new();
    for column in value.as_array().ok_or(wrong)? {
        let name = databases::name_of(column["name"].as_str().ok_or(wrong)?, "column")?;
        let kind = match column["type"].as_str() {
            None => ColumnType::Text,
            Some(kind) => ColumnType::parse(kind).ok_or_else(|| {
                let kinds: Vec<&str> = ColumnType::ALL.iter().map(|k| k.as_str()).collect();
                format!("“{kind}” isn't a column type. The types: {}.", kinds.join(", "))
            })?,
        };
        if kind == ColumnType::Title && columns.iter().any(|c| c.kind == ColumnType::Title) {
            return Err("A database has one title column.".into());
        }
        let options = column["options"]
            .as_array()
            .map(|options| {
                options
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        columns.push(NewColumn {
            name,
            kind,
            options: databases::clean_options(options),
        });
    }
    Ok(columns)
}

// ---- pages -------------------------------------------------------------------

/// What a page is; an id that isn't a page's says how to find one.
fn page_kind(ws: &Workspace, id: &str) -> CmdResult<Kind> {
    if !is_id(id) || !ws.page_exists(id) {
        return Err(format!(
            "No page has the id “{id}”. Find pages with search or list_pages."
        ));
    }
    page_properties::kind(ws, id)
}

/// Refuse a parent that can't hold pages.
fn check_parent(ws: &Workspace, parent: &str) -> CmdResult<()> {
    match page_kind(ws, parent)? {
        Kind::Page => Ok(()),
        Kind::Row { .. } => Err("A database row can't have pages under it.".into()),
    }
}

fn page_json(page: &PageSummary) -> Value {
    let mut entry = json!({ "id": page.id, "title": page.title, "kind": page.kind });
    if let Some(icon) = &page.icon {
        entry["icon"] = icon.as_str().into();
    }
    if let Some(parent) = &page.parent {
        entry["parent"] = parent.as_str().into();
    }
    if let Some(database) = &page.database {
        entry["database"] = database.as_str().into();
    }
    entry
}

/// A page's properties by name, each with its value or null.
fn named_properties(properties: Properties) -> Value {
    let named: Map<String, Value> = properties
        .columns
        .iter()
        .map(|column| {
            let value = properties.values.get(&column.id).cloned();
            (column.name.clone(), value.unwrap_or(Value::Null))
        })
        .collect();
    named.into()
}

/// A title for a commit message.
fn shown(title: &str) -> &str {
    if title.is_empty() { "Untitled" } else { title }
}

/// Text ends with a line break, as the editor writes it.
fn with_newline(body: &str) -> String {
    if body.is_empty() || body.ends_with('\n') {
        body.to_string()
    } else {
        format!("{body}\n")
    }
}

/// `body` with each piece of text replaced. A piece that isn't there, or is
/// there more than once, fails the lot.
fn with_edits(body: &str, edits: &[(String, String)]) -> CmdResult<String> {
    let mut body = body.to_string();
    for (old, new) in edits {
        let quoted = crate::devlog::short(old, 80);
        match body.matches(old.as_str()).count() {
            1 => body = body.replacen(old.as_str(), new, 1),
            0 => {
                return Err(format!(
                    "Nothing was changed: this text isn't in the page (any more): “{quoted}”. Read the page again."
                ));
            }
            n => {
                return Err(format!(
                    "Nothing was changed: this text is in the page {n} times: “{quoted}”. Give more of the text around it."
                ));
            }
        }
    }
    Ok(body)
}

/// `body` with `more` after it, as a block of its own.
fn appended(body: &str, more: &str) -> String {
    let (body, more) = (body.trim_end(), more.trim_start_matches('\n'));
    if body.is_empty() {
        with_newline(more)
    } else {
        format!("{body}\n\n{}", with_newline(more))
    }
}

/// What update_page changes in how a page looks. Each `Some` is a change;
/// `Some(None)` puts it back to the default.
#[derive(Default)]
struct Looks {
    icon: Option<Option<String>>,
    /// Display options by their key in meta.json.
    display: Vec<(&'static str, Option<String>)>,
}

impl Looks {
    fn from_args(args: &Value) -> CmdResult<Self> {
        let mut looks = Looks::default();
        if let Some(icon) = args.get("icon") {
            let icon = match icon {
                Value::Null => None,
                Value::String(icon) => Some(icon.trim().to_string()).filter(|i| !i.is_empty()),
                _ => return Err("“icon” is text: an emoji, “fluent:<name>” or “assets/<file>”.".into()),
            };
            if let Some(icon) = &icon {
                crate::commands::check_icon(icon)?;
            }
            looks.icon = Some(icon);
        }
        // The argument, its key in meta.json, and the default's name.
        for (arg, key, normal) in [("width", "width", "normal"), ("text_size", "textSize", "normal")] {
            if let Some(value) = optional(args, arg) {
                let value = Some(value.to_string()).filter(|v| v != normal);
                if let Some(value) = &value {
                    crate::commands::check_display(key, value)
                        .map_err(|_| format!("“{value}” isn't a choice for “{arg}”."))?;
                }
                looks.display.push((key, value));
            }
        }
        Ok(looks)
    }

    fn is_empty(&self) -> bool {
        self.icon.is_none() && self.display.is_empty()
    }

    fn apply(&self, ws: &Workspace, id: &str) -> CmdResult<()> {
        if let Some(icon) = &self.icon {
            // As add_file gives it: URI-encoded, as a link is.
            if let Some(file) = icon.as_deref().and_then(|i| i.strip_prefix("assets/"))
                && !ws
                    .page_assets_dir(id)
                    .join(
                        percent_encoding::percent_decode_str(file)
                            .decode_utf8_lossy()
                            .as_ref(),
                    )
                    .is_file()
            {
                return Err(format!(
                    "The page has no file “{file}” in its assets: add it with add_file first."
                ));
            }
            ws.set_page_icon(id, icon.as_deref()).map_err(text)?;
        }
        for (key, value) in &self.display {
            ws.set_page_display(id, key, value.clone().map(Value::from))
                .map_err(text)?;
        }
        Ok(())
    }
}

// ---- databases ---------------------------------------------------------------

fn schema_of(ws: &Workspace, db: &str) -> CmdResult<Schema> {
    if !is_id(db) || !ws.database_exists(db) {
        return Err(format!(
            "No database has the id “{db}”. Find databases with list_databases."
        ));
    }
    ws.read_schema(db).map_err(text)
}

fn columns_json(schema: &Schema) -> Value {
    schema
        .columns
        .iter()
        .map(|column| {
            let mut entry = json!({ "name": column.name, "type": column.kind.as_str() });
            if !column.options.is_empty() {
                entry["options"] = column.options.clone().into();
            }
            entry
        })
        .collect()
}

/// The column the agent means: by name, ignoring case, or by id.
fn column_named<'a>(schema: &'a Schema, name: &str) -> CmdResult<&'a Column> {
    column_in(&schema.columns, name).ok_or_else(|| {
        format!(
            "“{}” has no column “{name}”. {}",
            schema.name,
            column_list(&schema.columns)
        )
    })
}

/// The column of `columns` named `name`, ignoring case, or with that id.
fn column_in<'a>(columns: &'a [Column], name: &str) -> Option<&'a Column> {
    let wanted = name.trim().to_lowercase();
    columns
        .iter()
        .find(|c| c.name.to_lowercase() == wanted)
        .or_else(|| columns.iter().find(|c| c.id == name))
}

/// "Its columns: “Name”, “Status”." to say which there are.
fn column_list(columns: &[Column]) -> String {
    let names: Vec<String> = columns.iter().map(|c| format!("“{}”", c.name)).collect();
    format!("Its columns: {}.", names.join(", "))
}

/// A row's cells as given (column name → value) by column id, each checked
/// against its column's type. `None` empties the cell.
fn cells_for(schema: &Schema, row: &Value) -> CmdResult<Vec<(String, Option<Value>)>> {
    let cells = row
        .as_object()
        .ok_or("A row's cells are an object of column name → value.")?;
    let mut out = Vec::new();
    for (name, value) in cells {
        let column = column_named(schema, name)?;
        let value = Some(value.clone()).filter(|v| !v.is_null() && v.as_str() != Some(""));
        if let Some(value) = value.as_ref().filter(|value| !column.kind.accepts(value)) {
            return Err(format!(
                "{value} doesn't fit “{}”, which takes {}.",
                column.name,
                expected(column.kind)
            ));
        }
        out.push((column.id.clone(), value));
    }
    Ok(out)
}

/// What a column of this type takes, to say when a value doesn't fit.
fn expected(kind: ColumnType) -> &'static str {
    match kind {
        ColumnType::Text | ColumnType::Title => "text",
        ColumnType::Url => "a web address, as text",
        ColumnType::Select => "one choice, as text",
        ColumnType::Number => "a number (not in quotes)",
        ColumnType::Checkbox => "true or false (not in quotes)",
        ColumnType::Date => "a date as \"YYYY-MM-DD\"",
    }
}

/// Whether a cell is what a query asks for. Text ignores case, null (or
/// "") asks for an empty cell, and an unticked checkbox is often empty.
fn cell_equals(cell: Option<&Value>, wanted: &Value) -> bool {
    match (cell, wanted) {
        (None, Value::Null | Value::Bool(false)) => true,
        (None, Value::String(wanted)) => wanted.is_empty(),
        (Some(Value::String(cell)), Value::String(wanted)) => cell.to_lowercase() == wanted.to_lowercase(),
        (Some(cell), wanted) => match (cell.as_f64(), wanted.as_f64()) {
            (Some(cell), Some(wanted)) => cell == wanted,
            _ => cell == wanted,
        },
        (None, _) => false,
    }
}

/// The order of two cells: numbers by size, text ignoring case.
fn compare_cells(a: &Value, b: &Value) -> Ordering {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a
            .as_f64()
            .unwrap_or_default()
            .total_cmp(&b.as_f64().unwrap_or_default()),
        (Value::String(a), Value::String(b)) => a.to_lowercase().cmp(&b.to_lowercase()),
        (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
        _ => a.to_string().cmp(&b.to_string()),
    }
}
