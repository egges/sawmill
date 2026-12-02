//! The tools for what a database holds: its columns and name. Named as
//! the user sees them, never by id.

use docsync::Workspace;
use docsync::database::{Column, ColumnChange};
use serde_json::{Value, json};

use super::{Tools, cells_for, column_in, column_list, optional, page_kind, required, schema_of};
use crate::commands::{CmdResult, text};
use crate::databases::{self, clean_options, column_type, name_of};
use crate::page_properties::Kind;

pub(super) fn definitions() -> Vec<Value> {
    let database = json!({
        "database": { "type": "string", "description": "The database's id." },
    });
    let kinds = json!({
        "type": "string",
        "enum": ["text", "number", "checkbox", "select", "date", "url"],
    });
    let options = json!({ "type": "array", "items": { "type": "string" }, "description": "A select column's choices, in order: all of them." });
    let with = |more: Value| {
        let mut properties = database.clone();
        properties
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        properties
    };
    vec![
        json!({
            "name": "add_column",
            "description": "Add a column to a database.",
            "inputSchema": {
                "type": "object",
                "properties": with(json!({
                    "name": { "type": "string" },
                    "type": with_description(&kinds, "“text” if left out."),
                    "options": options,
                })),
                "required": ["database", "name"],
            },
        }),
        json!({
            "name": "update_column",
            "description": "Rename a column of a database, change its type, or set a select \
                            column's choices. A cell that doesn't fit a new type stays, and shows \
                            again if the type is changed back.",
            "inputSchema": {
                "type": "object",
                "properties": with(json!({
                    "column": { "type": "string", "description": "Its name now." },
                    "name": { "type": "string", "description": "A new name." },
                    "type": kinds,
                    "options": options,
                })),
                "required": ["database", "column"],
            },
        }),
        json!({
            "name": "rename_database",
            "description": "Rename a database. The pages that show it keep their own titles.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": "The database's id." },
                    "name": { "type": "string" },
                },
                "required": ["database", "name"],
            },
        }),
    ]
}

/// A schema with a description added.
fn with_description(schema: &Value, description: &str) -> Value {
    let mut schema = schema.clone();
    schema["description"] = description.into();
    schema
}

impl Tools {
    pub(super) fn call_columns(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        Some(match name {
            "add_column" => self.add_column(args),
            "update_column" => self.update_column(args),
            "rename_database" => self.rename_database(args),
            _ => return None,
        })
    }

    fn add_column(&mut self, args: &Value) -> CmdResult<Value> {
        let db = required(args, "database")?;
        let name = name_of(required(args, "name")?, "column")?;
        let kind = column_type(optional(args, "type").unwrap_or("text"))?;
        let options = options(args)?;
        let schema = schema_of(&self.ws(), db)?;
        if column_in(&schema.columns, &name).is_some() {
            return Err(format!("“{}” has a column “{name}” already.", schema.name));
        }
        self.edit(&format!("Add “{name}” to “{}”", schema.name), |edit| {
            let ws = edit.workspace();
            let id = ws.add_column(db, &name, kind).map_err(text)?;
            if let Some(options) = options {
                let change = ColumnChange {
                    options: Some(options),
                    ..Default::default()
                };
                ws.update_column(db, &id, &change).map_err(text)?;
            }
            Ok(())
        })?;
        Ok(json!({ "column": name, "type": kind.as_str() }))
    }

    fn update_column(&mut self, args: &Value) -> CmdResult<Value> {
        let db = required(args, "database")?;
        let schema = schema_of(&self.ws(), db)?;
        let (columns, what) = (schema.columns, format!("“{}”", schema.name));
        let wanted = required(args, "column")?;
        let column = column_in(&columns, wanted)
            .ok_or_else(|| format!("{what} has no column “{wanted}”. {}", column_list(&columns)))?
            .clone();
        let change = ColumnChange {
            name: optional(args, "name").map(|n| name_of(n, "column")).transpose()?,
            kind: optional(args, "type").map(column_type).transpose()?,
            position: None,
            options: options(args)?,
        };
        if change == ColumnChange::default() {
            return Err("Nothing to change: give a name, a type or options.".into());
        }
        if let Some(name) = &change.name
            && column_in(&columns, name).is_some_and(|other| other.id != column.id)
        {
            return Err(format!("{what} has a column “{name}” already."));
        }
        self.edit(&format!("Change “{}” in {what}", column.name), |edit| {
            let ws = edit.workspace();
            databases::check_title_change(ws, db, &column.id, Some(&change))?;
            ws.update_column(db, &column.id, &change).map_err(text)
        })?;
        let changed = schema_of(&self.ws(), db)?
            .columns
            .into_iter()
            .find(|c| c.id == column.id)
            .ok_or("The column is gone.")?;
        Ok(column_json(&changed))
    }

    fn rename_database(&mut self, args: &Value) -> CmdResult<Value> {
        let db = required(args, "database")?;
        let name = name_of(required(args, "name")?, "database")?;
        let old = schema_of(&self.ws(), db)?.name;
        self.edit(&format!("Rename database “{old}” to “{name}”"), |edit| {
            edit.workspace().rename_database(db, &name).map_err(text)
        })?;
        Ok(json!({ "database": db, "name": name }))
    }
}

/// The “options” argument: a select column's choices.
fn options(args: &Value) -> CmdResult<Option<Vec<String>>> {
    let Some(options) = args.get("options").filter(|o| !o.is_null()) else {
        return Ok(None);
    };
    let options = options
        .as_array()
        .ok_or("“options” is a list of choices, as text.")?
        .iter()
        .map(|o| {
            o.as_str()
                .map(str::to_string)
                .ok_or("“options” is a list of choices, as text.")
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Some(clean_options(options)))
}

fn column_json(column: &Column) -> Value {
    let mut entry = json!({ "column": column.name, "type": column.kind.as_str() });
    if !column.options.is_empty() {
        entry["options"] = column.options.clone().into();
    }
    entry
}

/// update_page's “properties”: a database row's cells by column name,
/// checked before anything is written.
pub(super) struct PropertyValues {
    database: String,
    /// By column id.
    values: Vec<(String, Option<Value>)>,
}

impl PropertyValues {
    pub(super) fn from_args(ws: &Workspace, id: &str, args: &Value) -> CmdResult<Option<Self>> {
        let Some(given) = args.get("properties").filter(|p| !p.is_null()) else {
            return Ok(None);
        };
        let Kind::Row { database } = page_kind(ws, id)? else {
            return Err("Only a database row has properties.".into());
        };
        let schema = schema_of(ws, &database)?;
        Ok(Some(PropertyValues {
            values: cells_for(&schema, given)?,
            database,
        }))
    }

    pub(super) fn apply(&self, ws: &Workspace, id: &str) -> CmdResult<()> {
        for (column, value) in &self.values {
            databases::write_cell(ws, &self.database, id, column, value.clone())?;
        }
        Ok(())
    }
}
