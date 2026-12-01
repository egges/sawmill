//! Moving a workspace to a newer format ([`crate::WORKSPACE_FORMAT`]): each
//! step is safe to run again, and on two devices at once.

use std::fs;

use serde_json::{Value, json};

use super::{
    OLD_PAGE_NAME, PAGE_NAME, ROW_FIELD, TITLE_COLUMN, Workspace, list_ids, object_field, row_database,
};
use crate::Result;
use crate::database::{Column, ColumnType};
use crate::error::IoContext;
use crate::layout::{LEGACY_DATABASE_ROWS, PAGE_BODY, PAGE_META};

impl Workspace {
    /// Rename every page's `title` field to `name` ([`PAGE_NAME`], workspace
    /// format 3). A page with both keeps its `name`. Returns how many pages
    /// changed. Safe to run again, and on two devices at once.
    pub fn rename_title_fields(&self) -> Result<usize> {
        let mut changed = 0;
        for id in self.list_pages()? {
            let Ok(meta) = self.read_page_meta(&id) else {
                continue;
            };
            if meta.get(OLD_PAGE_NAME).is_none() {
                continue;
            }
            self.update_json(&self.page_dir(&id).join(PAGE_META), |meta| {
                if let Some(title) = meta.remove(OLD_PAGE_NAME)
                    && !meta.get(PAGE_NAME).is_some_and(Value::is_string)
                {
                    meta.insert(PAGE_NAME.into(), title);
                }
            })?;
            changed += 1;
        }
        Ok(changed)
    }

    /// Give every database a title column, as databases made before there
    /// was one don't have (workspace format 3): its first text column
    /// becomes the title column, or a new one called "Name" (id
    /// [`TITLE_COLUMN`]) comes first. Then a row's cell of the title column
    /// becomes its page's title, replacing it. Returns how many files
    /// changed. Safe to run again, and on two devices at once: both make
    /// the same change.
    pub fn give_databases_titles(&self) -> Result<usize> {
        let mut changed = 0;
        let mut titles: std::collections::HashMap<String, String> = Default::default();
        for db in self.list_databases()? {
            let Ok(schema) = self.read_schema(&db) else {
                continue;
            };
            let column = match schema.title_column() {
                Some(c) => c.clone(),
                None => {
                    let column = match schema.columns.iter().find(|c| c.kind == ColumnType::Text) {
                        Some(text) => Column {
                            kind: ColumnType::Title,
                            ..text.clone()
                        },
                        None => {
                            let first = schema
                                .columns
                                .iter()
                                .filter_map(|c| c.position)
                                .fold(0.0, f64::min);
                            let mut id = TITLE_COLUMN.to_string();
                            for n in 2.. {
                                if schema.column(&id).is_none() {
                                    break;
                                }
                                id = format!("{TITLE_COLUMN}-{n}");
                            }
                            Column {
                                id,
                                name: "Name".into(),
                                kind: ColumnType::Title,
                                position: Some(first - 1.0),
                                options: Vec::new(),
                            }
                        }
                    };
                    self.edit_columns(&db, |columns| {
                        columns.insert(column.id.clone(), column.to_json());
                    })?;
                    changed += 1;
                    column
                }
            };
            titles.insert(db, column.id);
        }
        // One pass over the pages, rather than one per database.
        for row in self.list_pages()? {
            let Ok(meta) = self.read_page_meta(&row) else {
                continue;
            };
            let Some(column) = row_database(&meta).and_then(|db| titles.get(db)) else {
                continue;
            };
            let Some(cell) = meta["properties"].get(column) else {
                continue;
            };
            let title = match cell {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                other => other.to_string(),
            };
            self.update_json(&self.page_dir(&row).join(PAGE_META), |meta| {
                meta.insert(PAGE_NAME.into(), title.into());
                meta.remove(OLD_PAGE_NAME);
                object_field(meta, "properties").remove(column);
            })?;
            changed += 1;
        }
        Ok(changed)
    }

    /// Move rows from the first layout (`databases/<db>/rows/<row>.json`
    /// and `.md`) into pages of their own. Returns how many were moved.
    /// Safe to run again, and after a crash halfway: a row's page is
    /// written before its old files are removed.
    pub fn move_rows_into_pages(&self) -> Result<usize> {
        let mut moved = 0;
        for db in self.list_databases()? {
            let dir = self.database_dir(&db).join(LEGACY_DATABASE_ROWS);
            for row in list_ids(&dir, None)? {
                let json_path = dir.join(format!("{row}.json"));
                let body_path = dir.join(format!("{row}.md"));
                let Ok(old) = self.read_json(&json_path) else {
                    continue;
                };
                let mut meta = json!({
                    "id": row,
                    PAGE_NAME: "",
                    "parent": null,
                    "properties": old["cells"].as_object().cloned().unwrap_or_default(),
                    ROW_FIELD: { "database": db },
                });
                if let Some(position) = old["position"].as_f64() {
                    meta[ROW_FIELD]["position"] = json!(position);
                }
                if old["display"].is_object() {
                    meta["display"] = old["display"].clone();
                }
                let body = match fs::read_to_string(&body_path) {
                    Ok(body) => body,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
                    Err(e) => return Err(e).at(&body_path),
                };
                self.write_file(&self.page_dir(&row).join(PAGE_BODY), body.as_bytes())?;
                self.write_json(&self.page_dir(&row).join(PAGE_META), &meta)?;
                if body_path.is_file() {
                    fs::remove_file(&body_path).at(&body_path)?;
                }
                fs::remove_file(&json_path).at(&json_path)?;
                moved += 1;
            }
            // Gone once empty; whatever else is left (a conflict copy) stays.
            let _ = fs::remove_dir(&dir);
        }
        Ok(moved)
    }
}
