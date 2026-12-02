//! The tools for what databases and pages hold: a database's columns and
//! name, and an ordinary page's own properties, which work as columns do
//! (`page_properties.rs`). Named as the user sees them, never by id.

use docsync::Workspace;
use docsync::database::{Column, ColumnChange, ColumnType};
use serde_json::{Value, json};

use super::{Tools, cells_for, column_in, column_list, expected, optional, page_kind, required, schema_of};
use crate::commands::{CmdResult, text};
use crate::databases::{self, clean_options, column_type, name_of};
use crate::page_properties::{self, Kind};

pub(super) fn definitions() -> Vec<Value> {
    let owner = json!({
        "database": { "type": "string", "description": "The database's id, for one of its columns." },
        "page": { "type": "string", "description": "Or a page's id, for one of its own properties. A database row's properties are its database's columns." },
    });
    let kinds = json!({
        "type": "string",
        "enum": ["text", "number", "checkbox", "select", "date", "url"],
    });
    let options = json!({ "type": "array", "items": { "type": "string" }, "description": "A select column's choices, in order: all of them." });
    let with = |more: Value| {
        let mut properties = owner.clone();
        properties
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        properties
    };
    vec![
        json!({
            "name": "add_column",
            "description": "Add a column to a database, or a property to a page.",
            "inputSchema": {
                "type": "object",
                "properties": with(json!({
                    "name": { "type": "string" },
                    "type": with_description(&kinds, "“text” if left out."),
                    "options": options,
                })),
                "required": ["name"],
            },
        }),
        json!({
            "name": "update_column",
            "description": "Rename a column of a database or a property of a page, change its \
                            type, or set a select column's choices. A cell that doesn't fit a new \
                            type stays, and shows again if the type is changed back.",
            "inputSchema": {
                "type": "object",
                "properties": with(json!({
                    "column": { "type": "string", "description": "Its name now." },
                    "name": { "type": "string", "description": "A new name." },
                    "type": kinds,
                    "options": options,
                })),
                "required": ["column"],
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

/// Whose columns a call is about.
enum Owner<'a> {
    Database(&'a str),
    Page(&'a str),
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
        let owner = owner(args)?;
        let name = name_of(required(args, "name")?, "column")?;
        let kind = column_type(optional(args, "type").unwrap_or("text"))?;
        let options = options(args)?;
        let ws = self.ws();
        let (columns, what) = columns_of(&ws, &owner)?;
        if column_in(&columns, &name).is_some() {
            return Err(format!("{what} has a column “{name}” already."));
        }
        self.edit(&format!("Add “{name}” to {what}"), |edit| {
            let ws = edit.workspace();
            let id = match owner {
                Owner::Database(db) => ws.add_column(db, &name, kind).map_err(text)?,
                Owner::Page(page) => page_properties::add(ws, page, &name, kind.as_str())?,
            };
            if let Some(options) = options {
                let change = ColumnChange {
                    options: Some(options),
                    ..Default::default()
                };
                change_column(ws, &owner, &id, &change)?;
            }
            Ok(())
        })?;
        Ok(json!({ "column": name, "type": kind.as_str() }))
    }

    fn update_column(&mut self, args: &Value) -> CmdResult<Value> {
        let owner = owner(args)?;
        let ws = self.ws();
        let (columns, what) = columns_of(&ws, &owner)?;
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
            change_column(edit.workspace(), &owner, &column.id, &change)
        })?;
        let ws = self.ws();
        let (columns, _) = columns_of(&ws, &owner)?;
        let changed = columns
            .iter()
            .find(|c| c.id == column.id)
            .ok_or("The column is gone.")?;
        Ok(column_json(changed))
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

/// The “database” or “page” argument: one of them.
fn owner(args: &Value) -> CmdResult<Owner<'_>> {
    match (optional(args, "database"), optional(args, "page")) {
        (Some(db), None) => Ok(Owner::Database(db)),
        (None, Some(page)) => Ok(Owner::Page(page)),
        _ => Err("Give a “database” for one of its columns, or a “page” for one of its properties.".into()),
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

/// The columns `owner` has, and how to name it in a message: “Tasks”, or
/// the page “Plan”. A row's are its database's.
fn columns_of(ws: &Workspace, owner: &Owner) -> CmdResult<(Vec<Column>, String)> {
    let id = match owner {
        Owner::Database(db) => {
            let schema = schema_of(ws, db)?;
            return Ok((schema.columns, format!("“{}”", schema.name)));
        }
        Owner::Page(page) => *page,
    };
    match page_kind(ws, id)? {
        Kind::Row { database } => {
            let schema = schema_of(ws, &database)?;
            Ok((schema.columns, format!("“{}”", schema.name)))
        }
        Kind::Page => {
            let meta = ws.read_page_meta(id).map_err(text)?;
            let (columns, _) = docsync::workspace::page_properties_from(&meta);
            let title = super::shown(docsync::workspace::page_name(&meta)).to_string();
            Ok((columns, format!("the page “{title}”")))
        }
    }
}

fn change_column(ws: &Workspace, owner: &Owner, id: &str, change: &ColumnChange) -> CmdResult<()> {
    match owner {
        Owner::Database(db) => {
            databases::check_title_change(ws, db, id, Some(change))?;
            ws.update_column(db, id, change).map_err(text)
        }
        Owner::Page(page) => page_properties::update(ws, page, id, change),
    }
}

fn column_json(column: &Column) -> Value {
    let mut entry = json!({ "column": column.name, "type": column.kind.as_str() });
    if !column.options.is_empty() {
        entry["options"] = column.options.clone().into();
    }
    entry
}

/// update_page's “properties”: a page's property values by name, checked
/// before anything is written. A row's are its cells; an ordinary page
/// gets a property it doesn't have yet, of the type its value implies.
pub(super) struct PropertyValues {
    /// Properties to add first: name and type.
    new: Vec<(String, ColumnType)>,
    /// By property name (an ordinary page's) or column id (a row's).
    values: Vec<(String, Option<Value>)>,
    row_of: Option<String>,
}

impl PropertyValues {
    pub(super) fn from_args(ws: &Workspace, id: &str, args: &Value) -> CmdResult<Option<Self>> {
        let Some(given) = args.get("properties").filter(|p| !p.is_null()) else {
            return Ok(None);
        };
        let wrong = "“properties” is an object of property name → value.";
        let given = given.as_object().ok_or(wrong)?;
        if let Kind::Row { database } = page_kind(ws, id)? {
            let schema = schema_of(ws, &database)?;
            return Ok(Some(PropertyValues {
                new: Vec::new(),
                values: cells_for(&schema, &Value::Object(given.clone()))?,
                row_of: Some(database),
            }));
        }
        let meta = ws.read_page_meta(id).map_err(text)?;
        let (columns, _) = docsync::workspace::page_properties_from(&meta);
        let mut new = Vec::new();
        let mut values = Vec::new();
        for (name, value) in given {
            let value = Some(value.clone()).filter(|v| !v.is_null() && v.as_str() != Some(""));
            let name = name_of(name, "property")?;
            let kind = match column_in(&columns, &name) {
                Some(column) => column.kind,
                None => {
                    let Some(value) = &value else {
                        return Err(format!("The page has no property “{name}” to empty."));
                    };
                    let kind = implied_type(value);
                    new.push((name.clone(), kind));
                    kind
                }
            };
            if let Some(value) = value.as_ref().filter(|value| !kind.accepts(value)) {
                return Err(format!(
                    "{value} doesn't fit “{name}”, which takes {}.",
                    expected(kind)
                ));
            }
            values.push((name, value));
        }
        Ok(Some(PropertyValues {
            new,
            values,
            row_of: None,
        }))
    }

    pub(super) fn apply(&self, ws: &Workspace, id: &str) -> CmdResult<()> {
        if let Some(db) = &self.row_of {
            for (column, value) in &self.values {
                databases::write_cell(ws, db, id, column, value.clone())?;
            }
            return Ok(());
        }
        for (name, kind) in &self.new {
            page_properties::add(ws, id, name, kind.as_str())?;
        }
        let (columns, _) = ws.page_properties(id).map_err(text)?;
        for (name, value) in &self.values {
            let column = column_in(&columns, name).ok_or("A property is gone.")?;
            page_properties::set_value(ws, id, &column.id, value.clone())?;
        }
        Ok(())
    }
}

/// The type a new property gets from its first value.
fn implied_type(value: &Value) -> ColumnType {
    let web = value
        .as_str()
        .is_some_and(|s| s.starts_with("https://") || s.starts_with("http://"));
    [ColumnType::Checkbox, ColumnType::Number, ColumnType::Date]
        .into_iter()
        .find(|kind| kind.accepts(value))
        .unwrap_or(if web { ColumnType::Url } else { ColumnType::Text })
}

#[cfg(test)]
mod tests {
    use super::implied_type;
    use docsync::database::ColumnType;
    use serde_json::json;

    #[test]
    fn a_new_property_takes_its_type_from_its_value() {
        for (value, kind) in [
            (json!(true), ColumnType::Checkbox),
            (json!(3.5), ColumnType::Number),
            (json!("2026-12-02"), ColumnType::Date),
            (json!("https://example.com"), ColumnType::Url),
            (json!("Draft"), ColumnType::Text),
        ] {
            assert_eq!(implied_type(&value), kind, "{value}");
        }
    }
}
