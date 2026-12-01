//! Databases: their columns and rows, and the pages that show them.

use std::fs;

use serde_json::{Map, Value, json};

use super::{
    PAGE_NAME, ROW_FIELD, TITLE_COLUMN, Workspace, list_ids, new_id, next_row_position, object_field,
    row_database,
};
use crate::database::{Column, ColumnChange, ColumnType, Row, Schema, sort_rows};
use crate::database_page::{DatabasePage, View, ViewType};
use crate::error::IoContext;
use crate::layout::{DATABASE_SCHEMA, DATABASES_DIR, PAGE_BODY, PAGE_META};
use crate::{Error, Result};

impl Workspace {
    // ---- database pages ------------------------------------------------
    // The format is in [`crate::database_page`].

    /// A page that shows `database` (or, with `None`, one still to be
    /// chosen) in a single table view.
    pub fn create_database_page(
        &self,
        title: &str,
        parent: Option<&str>,
        database: Option<&str>,
    ) -> Result<String> {
        let id = new_id();
        let view = View::new(&new_id(), "Table", ViewType::Table, 0.0);
        let mut field = json!({ "views": { view.id.clone(): view.to_json() } });
        if let Some(database) = database {
            field["id"] = database.into();
        }
        let meta =
            json!({ "id": id, PAGE_NAME: title, "parent": parent, "properties": {}, "database": field });
        self.write_json(&self.page_dir(&id).join(PAGE_META), &meta)?;
        self.write_file(&self.page_dir(&id).join(PAGE_BODY), b"")?;
        Ok(id)
    }

    /// Which database a database page shows.
    pub fn set_page_database(&self, id: &str, database: &str) -> Result<()> {
        self.edit_database_field(id, |field| {
            field.insert("id".into(), database.into());
        })
    }

    /// Add or replace one of a database page's views, or remove it with `None`.
    pub fn set_page_view(&self, id: &str, view: &str, value: Option<&View>) -> Result<()> {
        self.edit_database_field(id, |field| {
            let views = field.entry("views").or_insert_with(|| json!({}));
            if !views.is_object() {
                *views = json!({});
            }
            let views = views.as_object_mut().expect("object");
            match value {
                Some(value) => views.insert(view.into(), value.to_json()),
                None => views.remove(view),
            };
        })
    }

    /// Edit a page's `database` field, refusing a page that isn't a database page.
    fn edit_database_field(&self, id: &str, edit: impl FnOnce(&mut Map<String, Value>)) -> Result<()> {
        let path = self.page_dir(id).join(PAGE_META);
        let mut failed = false;
        self.update_json(&path, |meta| {
            match meta.get_mut("database").and_then(Value::as_object_mut) {
                Some(field) => edit(field),
                None => failed = true,
            }
        })?;
        if failed {
            return Err(Error::InvalidData {
                path: path.display().to_string(),
                message: "not a database page".into(),
            });
        }
        Ok(())
    }

    /// The database pages showing `database`.
    pub fn pages_showing(&self, database: &str) -> Result<Vec<String>> {
        let mut pages = Vec::new();
        for id in self.list_pages()? {
            let meta = self.read_page_meta(&id).unwrap_or_default();
            if DatabasePage::from_meta(&meta).and_then(|p| p.database).as_deref() == Some(database) {
                pages.push(id);
            }
        }
        Ok(pages)
    }

    // ---- databases -----------------------------------------------------
    // The format is in [`crate::database`].

    /// A database with a title column called "Name" (id [`TITLE_COLUMN`]),
    /// then text columns whose ids are `columns`.
    pub fn create_database(&self, name: &str, columns: &[&str]) -> Result<String> {
        let id = new_id();
        self.create_database_with_id(&id, name, columns)?;
        Ok(id)
    }

    pub fn create_database_with_id(&self, id: &str, name: &str, columns: &[&str]) -> Result<()> {
        let title = Column {
            id: TITLE_COLUMN.into(),
            name: "Name".into(),
            kind: ColumnType::Title,
            position: Some(0.0),
            options: Vec::new(),
        };
        let columns: Map<String, Value> = std::iter::once(title)
            .chain(columns.iter().enumerate().map(|(i, col)| Column {
                id: col.to_string(),
                name: col.to_string(),
                kind: ColumnType::Text,
                position: Some(i as f64 + 1.0),
                options: Vec::new(),
            }))
            .map(|column| (column.id.clone(), column.to_json()))
            .collect();
        let schema = json!({ "id": id, "name": name, "columns": columns });
        self.write_json(&self.database_dir(id).join(DATABASE_SCHEMA), &schema)
    }

    pub fn database_exists(&self, id: &str) -> bool {
        self.database_dir(id).join(DATABASE_SCHEMA).is_file()
    }

    pub fn list_databases(&self) -> Result<Vec<String>> {
        list_ids(&self.root.join(DATABASES_DIR), Some(DATABASE_SCHEMA))
    }

    /// The database's schema.json as written.
    pub fn read_database_json(&self, id: &str) -> Result<Value> {
        self.read_json(&self.database_dir(id).join(DATABASE_SCHEMA))
    }

    pub fn read_schema(&self, id: &str) -> Result<Schema> {
        Ok(Schema::from_json(id, &self.read_database_json(id)?))
    }

    pub fn rename_database(&self, id: &str, name: &str) -> Result<()> {
        self.update_json(&self.database_dir(id).join(DATABASE_SCHEMA), |schema| {
            schema.insert("name".into(), name.into());
        })
    }

    /// Add a column after the others; returns its id. Not a title column:
    /// a database has one, from when it's made.
    pub fn add_column(&self, db: &str, name: &str, kind: ColumnType) -> Result<String> {
        if kind == ColumnType::Title {
            return Err(self.schema_error(db, "a database has one title column".into()));
        }
        let id = new_id();
        let schema = self.read_schema(db)?;
        let column = Column {
            id: id.clone(),
            name: name.to_string(),
            kind,
            position: Some(schema.next_position()),
            options: Vec::new(),
        };
        self.edit_columns(db, |columns| {
            columns.insert(id.clone(), column.to_json());
        })?;
        Ok(id)
    }

    /// Change a column's name, type, position or options. Cells keep their
    /// values when the type changes; readers treat a value of the wrong type
    /// as text until it is edited. The title column keeps its type, and no
    /// other column gets it.
    pub fn update_column(&self, db: &str, column: &str, change: &ColumnChange) -> Result<()> {
        let mut current = self
            .read_schema(db)?
            .column(column)
            .cloned()
            .ok_or_else(|| self.schema_error(db, format!("no column {column}")))?;
        if let Some(kind) = change.kind
            && kind != current.kind
            && (kind == ColumnType::Title || current.kind == ColumnType::Title)
        {
            return Err(self.schema_error(db, "the title column keeps its type".into()));
        }
        change.apply(&mut current);
        self.edit_columns(db, |columns| {
            columns.insert(column.to_string(), current.to_json());
        })
    }

    /// Remove a column from the schema. Its cells stay in the rows, so the
    /// rows aren't all rewritten (and can't conflict with edits elsewhere);
    /// readers ignore cells of unknown columns. The title column stays.
    pub fn remove_column(&self, db: &str, column: &str) -> Result<()> {
        if self
            .read_schema(db)?
            .title_column()
            .is_some_and(|c| c.id == column)
        {
            return Err(self.schema_error(db, "the title column can't be deleted".into()));
        }
        self.edit_columns(db, |columns| {
            columns.remove(column);
        })
    }

    /// Edit the `columns` object, moving a schema in the first format (a
    /// list of names) to the current one first.
    pub(super) fn edit_columns(&self, db: &str, edit: impl FnOnce(&mut Map<String, Value>)) -> Result<()> {
        let schema = self.read_schema(db)?;
        self.update_json(&self.database_dir(db).join(DATABASE_SCHEMA), |value| {
            let columns = value.entry("columns").or_insert_with(|| json!({}));
            if !columns.is_object() {
                *columns = schema.columns_json();
            }
            edit(columns.as_object_mut().expect("object"));
        })
    }

    /// Add a row after the others, as a page of its own. Its position is
    /// the time it was made, so rows added on different devices meanwhile
    /// end up in the order they were added. A cell of the title column is
    /// the page's title.
    pub fn add_row(&self, db: &str, cells: Map<String, Value>) -> Result<String> {
        let id = new_id();
        self.add_row_with_id(db, &id, cells)?;
        Ok(id)
    }

    pub fn add_row_with_id(&self, db: &str, row: &str, mut cells: Map<String, Value>) -> Result<()> {
        let title = match self.title_column_id(db) {
            Some(column) => cells.remove(&column),
            None => None,
        };
        let meta = json!({
            "id": row,
            PAGE_NAME: title.as_ref().and_then(Value::as_str).unwrap_or_default(),
            "parent": null,
            "properties": cells,
            ROW_FIELD: { "database": db, "position": next_row_position() },
        });
        self.write_json(&self.page_dir(row).join(PAGE_META), &meta)?;
        self.write_file(&self.page_dir(row).join(PAGE_BODY), b"")
    }

    /// Whether `row` is a row of `db`.
    pub fn row_exists(&self, db: &str, row: &str) -> bool {
        self.find_row(row).as_deref() == Some(db)
    }

    /// The ids of a database's rows, in no particular order.
    pub fn list_rows(&self, db: &str) -> Result<Vec<String>> {
        Ok(self.read_rows(db)?.into_iter().map(|r| r.id).collect())
    }

    /// Every row, in display order: the pages whose `row` field names
    /// `db`. A meta.json that doesn't parse (a hand edit) is left out rather
    /// than hiding the whole database.
    pub fn read_rows(&self, db: &str) -> Result<Vec<Row>> {
        let title = self.title_column_id(db);
        let mut rows = Vec::new();
        for id in self.list_pages()? {
            let Ok(meta) = self.read_page_meta(&id) else {
                continue;
            };
            if row_database(&meta) == Some(db) {
                rows.push(Row::from_meta(&id, &meta, title.as_deref()));
            }
        }
        sort_rows(&mut rows);
        Ok(rows)
    }

    /// One row, refusing a page that isn't a row of `db`.
    pub fn read_row(&self, db: &str, row: &str) -> Result<Row> {
        let meta = self.read_page_meta(row)?;
        if row_database(&meta) != Some(db) {
            return Err(Error::InvalidData {
                path: self.page_dir(row).join(PAGE_META).display().to_string(),
                message: format!("not a row of database {db}"),
            });
        }
        Ok(Row::from_meta(row, &meta, self.title_column_id(db).as_deref()))
    }

    /// Put a row at `position` in a view that orders its rows by hand (a
    /// board whose cards are dragged): `row.positions.<view>` in its
    /// meta.json. Other views keep their order.
    pub fn set_row_view_position(&self, db: &str, row: &str, view: &str, position: f64) -> Result<()> {
        self.read_row(db, row)?;
        self.update_json(&self.page_dir(row).join(PAGE_META), |meta| {
            object_field(object_field(meta, ROW_FIELD), "positions").insert(view.into(), json!(position));
        })
    }

    /// Set a row's cell: the property of its page, keyed by column id, or
    /// its page's title for the title column.
    pub fn set_cell(&self, db: &str, row: &str, column: &str, value: Value) -> Result<()> {
        if self.title_column_id(db).as_deref() == Some(column) {
            return self.set_title(row, value.as_str().unwrap_or_default());
        }
        self.set_page_property(row, column, value)
    }

    /// Empty a cell: its key is removed, or the title emptied.
    pub fn clear_cell(&self, db: &str, row: &str, column: &str) -> Result<()> {
        if self.title_column_id(db).as_deref() == Some(column) {
            return self.set_title(row, "");
        }
        self.clear_page_property(row, column)
    }

    /// The id of a database's title column, if it has one.
    fn title_column_id(&self, db: &str) -> Option<String> {
        let schema = self.read_schema(db).ok()?;
        schema.title_column().map(|c| c.id.clone())
    }

    fn schema_error(&self, db: &str, message: String) -> Error {
        Error::InvalidData {
            path: self.database_dir(db).join(DATABASE_SCHEMA).display().to_string(),
            message,
        }
    }

    /// Delete a row: its page, with its text and attachments.
    pub fn delete_row(&self, _db: &str, row: &str) -> Result<()> {
        self.delete_page(row)
    }

    /// The database a page is a row of, if it is one.
    pub fn find_row(&self, row: &str) -> Option<String> {
        if row.is_empty() || row.contains(['/', '\\', '.']) {
            return None;
        }
        let meta = self.read_page_meta(row).ok()?;
        row_database(&meta).map(str::to_string)
    }

    /// Delete a database with its rows.
    pub fn delete_database(&self, id: &str) -> Result<()> {
        for row in self.list_rows(id)? {
            self.delete_page(&row)?;
        }
        let dir = self.database_dir(id);
        fs::remove_dir_all(&dir).at(&dir)
    }
}
