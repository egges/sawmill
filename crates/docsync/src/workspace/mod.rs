//! Reading and writing pages and databases in the on-disk format described
//! in [`crate::layout`]. This is deliberately thin: it only writes files.
//! Syncing is the [`crate::SyncEngine`]'s job.

use std::fs;
use std::path::{Path, PathBuf};

use rand::RngExt;
use serde_json::{Map, Value, json};

use crate::database::{Column, ColumnChange, ColumnType};
use crate::error::IoContext;
use crate::layout::{self, DATABASES_DIR, PAGE_BODY, PAGE_META, PAGES_DIR};
use crate::{Error, Result, front_matter, json_merge};

mod databases;
mod migrations;

#[derive(Debug, Clone)]
pub struct Workspace {
    root: PathBuf,
}

/// A random id: 12 characters from `[0-9a-z]`.
pub fn new_id() -> String {
    const ALPHABET: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut rng = rand::rng();
    (0..12)
        .map(|_| ALPHABET[rng.random_range(0..ALPHABET.len())] as char)
        .collect()
}

impl Workspace {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    // ---- workspace settings -------------------------------------------

    /// The workspace's name, from `workspace.json`. It syncs like any other
    /// field, so every device shows the same name; folders and remotes keep
    /// whatever name they were created with. `None` for workspaces made
    /// before names were stored, or when the file is missing or broken.
    pub fn name(&self) -> Option<String> {
        let value = self.read_json(&self.root.join(layout::WORKSPACE_FILE)).ok()?;
        let name = value.get("name")?.as_str()?.trim();
        (!name.is_empty()).then(|| name.to_string())
    }

    /// Rename the workspace. Leading and trailing whitespace is dropped; an
    /// empty name is refused.
    pub fn set_name(&self, name: &str) -> Result<()> {
        let path = self.root.join(layout::WORKSPACE_FILE);
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::InvalidData {
                path: path.display().to_string(),
                message: "a workspace name can't be empty".into(),
            });
        }
        if !path.exists() {
            return self.write_json(&path, &json!({ "name": name }));
        }
        self.update_json(&path, |settings| {
            settings.insert("name".into(), name.into());
        })
    }

    /// The workspace's id, from `workspace.json`: it stays the same on every
    /// device and across moves and renames, so links and views can name the
    /// workspace by it. `None` until [`crate::SyncEngine`] has given it one.
    pub fn id(&self) -> Option<String> {
        let value = self.read_json(&self.root.join(layout::WORKSPACE_FILE)).ok()?;
        let id = value.get(layout::WORKSPACE_ID)?.as_str()?.trim();
        (!id.is_empty()).then(|| id.to_string())
    }

    /// Record the workspace's id. Doesn't commit.
    pub(crate) fn set_id(&self, id: &str) -> Result<()> {
        let path = self.root.join(layout::WORKSPACE_FILE);
        if self.read_json(&path).is_err() {
            return self.write_json(&path, &json!({ layout::WORKSPACE_ID: id }));
        }
        self.update_json(&path, |settings| {
            settings.insert(layout::WORKSPACE_ID.into(), id.into());
        })
    }

    /// The workspace format of the files on disk: the `format` field of
    /// `workspace.json`, or 1 when it's missing (see
    /// [`crate::WORKSPACE_FORMAT`]).
    pub fn format(&self) -> u32 {
        self.read_json(&self.root.join(layout::WORKSPACE_FILE))
            .ok()
            .and_then(|v| v.get("format")?.as_u64())
            .and_then(|f| u32::try_from(f).ok())
            .unwrap_or(1)
    }

    /// Record the workspace format. Doesn't commit.
    pub fn set_format(&self, format: u32) -> Result<()> {
        let path = self.root.join(layout::WORKSPACE_FILE);
        if self.read_json(&path).is_err() {
            return self.write_json(&path, &json!({ "format": format }));
        }
        self.update_json(&path, |settings| {
            settings.insert("format".into(), format.into());
        })
    }

    /// Where the workspace is kept besides each device, from
    /// `workspace.json`: written by the device that last moved it, so the
    /// others follow (see "Following a move" in docs/sync-design.md). The
    /// app chooses the format; a single string, so a merge never mixes two
    /// places.
    pub fn kept_in(&self) -> Option<String> {
        let value = self.read_json(&self.root.join(layout::WORKSPACE_FILE)).ok()?;
        let place = value.get("kept_in")?.as_str()?.trim();
        (!place.is_empty()).then(|| place.to_string())
    }

    /// Record where the workspace is kept now. Doesn't commit.
    pub fn set_kept_in(&self, place: &str) -> Result<()> {
        let path = self.root.join(layout::WORKSPACE_FILE);
        if !path.exists() {
            return self.write_json(&path, &json!({ "kept_in": place }));
        }
        self.update_json(&path, |settings| {
            settings.insert("kept_in".into(), place.into());
        })
    }

    /// The workspace's icon, from `workspace.json`: like a page's (see
    /// [`page_icon`]), with an uploaded image in the workspace's own
    /// `assets/` folder.
    pub fn icon(&self) -> Option<String> {
        let value = self.read_json(&self.root.join(layout::WORKSPACE_FILE)).ok()?;
        page_icon(&value).map(str::to_string)
    }

    /// Set the workspace's icon; `None` removes it.
    pub fn set_icon(&self, icon: Option<&str>) -> Result<()> {
        let path = self.root.join(layout::WORKSPACE_FILE);
        if !path.exists() {
            return self.write_json(&path, &json!({ PAGE_ICON: icon }));
        }
        self.update_json(&path, |settings| match icon {
            Some(icon) => {
                settings.insert(PAGE_ICON.into(), icon.into());
            }
            None => {
                settings.remove(PAGE_ICON);
            }
        })
    }

    /// Save `bytes` in the workspace's own `assets/` folder, as
    /// [`Workspace::add_page_asset`] does for a page. Returns the link to it
    /// from the workspace's root: `assets/<file>`.
    pub fn add_workspace_asset(&self, name: &str, bytes: &[u8]) -> Result<String> {
        save_new_file(&self.root.join(layout::WORKSPACE_ASSETS), name, bytes)
    }

    // ---- pages ---------------------------------------------------------

    pub fn create_page(&self, title: &str, parent: Option<&str>) -> Result<String> {
        let id = new_id();
        self.create_page_with_id(&id, title, parent)?;
        Ok(id)
    }

    pub fn create_page_with_id(&self, id: &str, title: &str, parent: Option<&str>) -> Result<()> {
        self.create_page_with(id, title, parent, Map::new(), "")
    }

    /// Create a page with its properties and body in one go.
    pub fn create_page_with(
        &self,
        id: &str,
        title: &str,
        parent: Option<&str>,
        properties: Map<String, Value>,
        body: &str,
    ) -> Result<()> {
        let meta = json!({ "id": id, PAGE_NAME: title, "parent": parent, "properties": properties });
        self.write_json(&self.page_dir(id).join(PAGE_META), &meta)?;
        self.write_file(&self.page_dir(id).join(PAGE_BODY), body.as_bytes())
    }

    pub fn page_exists(&self, id: &str) -> bool {
        self.page_dir(id).join(PAGE_META).is_file()
    }

    /// Every page, database rows included (see [`Workspace::find_row`]).
    pub fn list_pages(&self) -> Result<Vec<String>> {
        list_ids(&self.root.join(PAGES_DIR), Some(PAGE_META))
    }

    pub fn read_page_meta(&self, id: &str) -> Result<Value> {
        self.read_json(&self.page_dir(id).join(PAGE_META))
    }

    /// Rename a page: its meta.json's `name` (a `title` from a hand edit
    /// goes).
    pub fn set_title(&self, id: &str, title: &str) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            meta.insert(PAGE_NAME.into(), title.into());
            meta.remove(OLD_PAGE_NAME);
        })
    }

    /// Where a page sits among the pages next to it, once it's been put
    /// there by hand: its meta.json's `position`. `None` removes it, and the
    /// page sorts by name after the ones that have one.
    pub fn set_page_position(&self, id: &str, position: Option<f64>) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            put_position(meta, position);
        })
    }

    /// Put a page under `parent` (`None`: the top level) at `position`, in
    /// one write.
    pub fn move_page(&self, id: &str, parent: Option<&str>, position: Option<f64>) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            meta.insert("parent".into(), parent.into());
            put_position(meta, position);
        })
    }

    pub fn set_page_property(&self, id: &str, key: &str, value: Value) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            object_field(meta, "properties").insert(key.into(), value);
        })
    }

    /// Empty a page's property: its value is removed, its type stays.
    pub fn clear_page_property(&self, id: &str, key: &str) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            object_field(meta, "properties").remove(key);
        })
    }

    /// A page's properties as columns, in order, and their values. A value
    /// without a type (front matter, an agent, a hand edit) reads as a text
    /// property named by its key, so nothing is hidden.
    pub fn page_properties(&self, id: &str) -> Result<(Vec<Column>, Map<String, Value>)> {
        let meta = self.read_page_meta(id)?;
        Ok(page_properties_from(&meta))
    }

    /// Add a typed property to a page; returns its key.
    pub fn add_page_property(&self, id: &str, name: &str, kind: ColumnType) -> Result<String> {
        let key = new_id();
        let (columns, _) = self.page_properties(id)?;
        let column = Column {
            id: key.clone(),
            name: name.to_string(),
            kind,
            position: Some(crate::database::next_position(&columns)),
            options: Vec::new(),
        };
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            object_field(meta, PROPERTY_SCHEMA).insert(key.clone(), column.to_json());
        })?;
        Ok(key)
    }

    /// Rename, retype, move or change the choices of a page's property. A
    /// property without a type yet gets one.
    pub fn update_page_property(&self, id: &str, key: &str, change: &ColumnChange) -> Result<()> {
        let path = self.page_dir(id).join(PAGE_META);
        let (columns, _) = self.page_properties(id)?;
        let mut column = columns
            .into_iter()
            .find(|c| c.id == key)
            .ok_or_else(|| Error::InvalidData {
                path: path.display().to_string(),
                message: format!("no property {key}"),
            })?;
        change.apply(&mut column);
        self.update_json(&path, |meta| {
            object_field(meta, PROPERTY_SCHEMA).insert(key.to_string(), column.to_json());
        })
    }

    /// Remove a page's property, with its value: unlike a database column,
    /// it's in one file, so nothing else is rewritten.
    pub fn remove_page_property(&self, id: &str, key: &str) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            object_field(meta, PROPERTY_SCHEMA).remove(key);
            object_field(meta, "properties").remove(key);
            if meta[PROPERTY_SCHEMA].as_object().is_some_and(Map::is_empty) {
                meta.remove(PROPERTY_SCHEMA);
            }
        })
    }

    /// How the page is shown (`"width"`, `"textSize"`, ...), in the
    /// `display` field of its meta.json. `None` removes the option, which
    /// means the default. Options merge one by one, like properties.
    pub fn set_page_display(&self, id: &str, key: &str, value: Option<Value>) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            let display = meta.entry("display").or_insert_with(|| json!({}));
            if !display.is_object() {
                *display = json!({});
            }
            let display = display.as_object_mut().expect("object");
            match value {
                Some(value) => display.insert(key.into(), value),
                None => display.remove(key),
            };
            if display.is_empty() {
                meta.remove("display");
            }
        })
    }

    /// A page's icon: `icon` in its meta.json (see [`page_icon`]). `None`
    /// removes it.
    pub fn set_page_icon(&self, id: &str, icon: Option<&str>) -> Result<()> {
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| match icon {
            Some(icon) => {
                meta.insert(PAGE_ICON.into(), icon.into());
            }
            None => {
                meta.remove(PAGE_ICON);
            }
        })
    }

    pub fn read_body(&self, id: &str) -> Result<String> {
        let path = self.page_dir(id).join(PAGE_BODY);
        fs::read_to_string(&path).at(&path)
    }

    pub fn write_body(&self, id: &str, body: &str) -> Result<()> {
        self.write_file(&self.page_dir(id).join(PAGE_BODY), body.as_bytes())
    }

    /// Move YAML front matter at the top of the page's body into its
    /// meta.json: `title` (or `name`) becomes the page's name, every other
    /// field a property.
    /// Front matter was written after meta.json (by another tool or an AI
    /// agent), so its values replace the ones there. Returns whether the
    /// page changed. Doesn't commit.
    ///
    /// meta.json is written first: if the process stops in between, the
    /// front matter is still in the body and is moved again next time.
    pub fn lift_front_matter(&self, id: &str) -> Result<bool> {
        if !self.page_exists(id) || self.find_row(id).is_some() {
            // A database row's properties are its database's columns, keyed
            // by column id, which front matter can't name.
            return Ok(false);
        }
        let body = match self.read_body(id) {
            Ok(body) => body,
            Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => {
                return Ok(false);
            }
            Err(e) => return Err(e),
        };
        let Some(front) = front_matter::parse(&body) else {
            return Ok(false);
        };
        self.update_json(&self.page_dir(id).join(PAGE_META), |meta| {
            if let Some(title) = front.title {
                meta.insert(PAGE_NAME.into(), title.into());
                meta.remove(OLD_PAGE_NAME);
            }
            let props = meta.entry("properties").or_insert_with(|| json!({}));
            if !props.is_object() {
                *props = json!({});
            }
            props.as_object_mut().expect("object").extend(front.properties);
        })?;
        self.write_body(id, &front.body)?;
        Ok(true)
    }

    /// Where a page's attachments go: `pages/<id>/assets`.
    pub fn page_assets_dir(&self, id: &str) -> PathBuf {
        self.page_dir(id).join(layout::PAGE_ASSETS)
    }

    /// Save `bytes` in the page's `assets/` as `name`, or as `name-2`,
    /// `name-3`, … when that's taken. `name` is only a suggestion: anything
    /// before the last `/` or `\\` is dropped. Returns the link to the file
    /// from the page's text (see [`layout::asset_link`]).
    pub fn add_page_asset(&self, id: &str, name: &str, bytes: &[u8]) -> Result<String> {
        save_new_file(&self.page_assets_dir(id), name, bytes)
    }

    pub fn delete_page(&self, id: &str) -> Result<()> {
        let dir = self.page_dir(id);
        fs::remove_dir_all(&dir).at(&dir)
    }

    // ---- helpers -------------------------------------------------------

    fn page_dir(&self, id: &str) -> PathBuf {
        self.root.join(PAGES_DIR).join(id)
    }

    pub(crate) fn database_dir(&self, id: &str) -> PathBuf {
        self.root.join(DATABASES_DIR).join(id)
    }

    pub(crate) fn read_json(&self, path: &Path) -> Result<Value> {
        let bytes = fs::read(path).at(path)?;
        serde_json::from_slice(&bytes).map_err(|e| Error::InvalidData {
            path: path.display().to_string(),
            message: e.to_string(),
        })
    }

    pub(crate) fn write_json(&self, path: &Path, value: &Value) -> Result<()> {
        self.write_file(path, &json_merge::to_canonical_bytes(value))
    }

    pub(crate) fn update_json(&self, path: &Path, edit: impl FnOnce(&mut Map<String, Value>)) -> Result<()> {
        let mut value = self.read_json(path)?;
        let map = value.as_object_mut().ok_or_else(|| Error::InvalidData {
            path: path.display().to_string(),
            message: "expected a JSON object".into(),
        })?;
        edit(map);
        self.write_json(path, &value)
    }

    /// Write via a temporary file and rename, so a crash never leaves a
    /// half-written file for the next commit to pick up.
    pub(crate) fn write_file(&self, path: &Path, content: &[u8]) -> Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).at(dir)?;
        }
        let mut tmp = path.as_os_str().to_owned();
        tmp.push(layout::TEMP_SUFFIX);
        let tmp = PathBuf::from(tmp);
        fs::write(&tmp, content).at(&tmp)?;
        fs::rename(&tmp, path).at(path)
    }
}

/// The field of a page's meta.json that holds its name (its title).
pub const PAGE_NAME: &str = "name";

/// What [`PAGE_NAME`] was called before workspace format 3. Still read, for
/// pages written by hand or by an agent, and renamed when the workspace is
/// opened or synced ([`Workspace::rename_title_fields`]).
pub const OLD_PAGE_NAME: &str = "title";

/// A page's name from its meta.json: `name`, else `title`, else empty.
pub fn page_name(meta: &Value) -> &str {
    meta[PAGE_NAME]
        .as_str()
        .or_else(|| meta[OLD_PAGE_NAME].as_str())
        .unwrap_or_default()
}

/// Save `bytes` in `dir` as `name`, or as `name-2`, `name-3`, … when that's
/// taken. `name` is only a suggestion: anything before the last `/` or `\\`
/// is dropped. Returns the link to it from `dir`'s parent: `assets/<file>`
/// (see [`layout::asset_link`]).
fn save_new_file(dir: &Path, name: &str, bytes: &[u8]) -> Result<String> {
    fs::create_dir_all(dir).at(dir)?;
    let name = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim()
        .trim_start_matches('.');
    let name = if name.is_empty() { "file" } else { name };
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    let mut file = name.to_string();
    for n in 2.. {
        let path = dir.join(&file);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut out) => {
                std::io::Write::write_all(&mut out, bytes).at(&path)?;
                break;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => file = format!("{stem}-{n}{ext}"),
            Err(e) => return Err(e).at(&path),
        }
    }
    Ok(layout::asset_link(&file))
}

/// The field of a page's meta.json that holds its icon.
pub const PAGE_ICON: &str = "icon";

/// A page's icon from its meta.json: an emoji (`"🚀"`), an icon by name
/// (`"fluent:calendar"`), or a link to an image in the page's `assets/`
/// (`"assets/logo.png"`), as the page's text links to its images. `None` when it has none.
pub fn page_icon(meta: &Value) -> Option<&str> {
    meta[PAGE_ICON]
        .as_str()
        .map(str::trim)
        .filter(|icon| !icon.is_empty())
}

/// The id of the title column of a database made with
/// [`Workspace::create_database`], or given one by
/// [`Workspace::give_databases_titles`]. Other databases' title columns
/// have other ids.
pub const TITLE_COLUMN: &str = "title";

/// The field of a row's meta.json that makes it a row:
/// `{"database": "<db-id>", "position": <sort key>, "positions": {"<view-id>": <sort key>}}`.
pub const ROW_FIELD: &str = "row";

/// The database a page is a row of, from its meta.json.
pub fn row_database(meta: &Value) -> Option<&str> {
    meta[ROW_FIELD]["database"].as_str().filter(|db| !db.is_empty())
}

/// Where a page keeps its properties' types; see [`page_properties_from`].
const PROPERTY_SCHEMA: &str = "property_schema";

/// A page's properties from its meta.json: `property_schema` holds their
/// types in the format of a database's columns, `properties` their values.
pub fn page_properties_from(meta: &Value) -> (Vec<Column>, Map<String, Value>) {
    let values = meta["properties"].as_object().cloned().unwrap_or_default();
    let mut columns = crate::database::columns_from_json(&meta[PROPERTY_SCHEMA]);
    // A page's title is its own; a title property (a hand edit) is text.
    for column in columns.iter_mut().filter(|c| c.kind == ColumnType::Title) {
        column.kind = ColumnType::Text;
    }
    for key in values.keys() {
        if !columns.iter().any(|c| &c.id == key) {
            columns.push(Column {
                id: key.clone(),
                name: key.clone(),
                kind: ColumnType::Text,
                position: None,
                options: Vec::new(),
            });
        }
    }
    (columns, values)
}

/// Where a new row goes: the time in milliseconds, but always after the
/// last one handed out here, so rows added in one go (an import, an agent)
/// stay in the order they were added.
fn next_row_position() -> f64 {
    static LAST: std::sync::Mutex<u64> = std::sync::Mutex::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or_default();
    let mut last = LAST.lock().unwrap();
    *last = now.max(*last + 1);
    *last as f64
}

/// `map[key]` as an object, made one if it's missing or something else.
fn object_field<'a>(map: &'a mut Map<String, Value>, key: &str) -> &'a mut Map<String, Value> {
    let field = map.entry(key).or_insert_with(|| json!({}));
    if !field.is_object() {
        *field = json!({});
    }
    field.as_object_mut().expect("object")
}

/// Ids of the entries in `dir`: subdirectories containing `marker`, or with
/// no marker, `<id>.json` files. Conflict copies are skipped, and so are
/// directories without their marker file: git does not track directories,
/// so an emptied one can linger on disk after its files were synced away.
pub(crate) fn list_ids(dir: &Path, marker: Option<&str>) -> Result<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).at(dir),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let entry = entry.at(dir)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.contains(layout::CONFLICT_COPY_MARKER) {
            continue;
        }
        let is_dir = entry.file_type().at(entry.path())?.is_dir();
        match (marker, is_dir) {
            (Some(marker), true) => {
                if entry.path().join(marker).is_file() {
                    ids.push(name);
                }
            }
            (None, false) => {
                if let Some(id) = name.strip_suffix(".json") {
                    ids.push(id.to_string());
                }
            }
            _ => {}
        }
    }
    ids.sort();
    Ok(ids)
}

fn put_position(meta: &mut Map<String, Value>, position: Option<f64>) {
    match position {
        Some(position) => meta.insert("position".into(), json!(position)),
        None => meta.remove("position"),
    };
}
