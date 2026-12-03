//! How a workspace is laid out on disk.
//!
//! ```text
//! workspace.json                      workspace settings: {"format", "id", "name", "kept_in", "icon"}
//! assets/...                          the workspace's own files (an uploaded icon)
//! pages/<page-id>/meta.json           name, parent, properties (+ their types), display, database, row
//! pages/<page-id>/page.md             page body
//! pages/<page-id>/assets/...          attachments
//! databases/<db-id>/schema.json       name, columns, and the agent it belongs to
//! agents/<agent-id>/agent.json        an agent's manifest (see [`crate::agent`])
//! agents/<agent-id>/skills/<skill-id>/SKILL.md
//! agents/<agent-id>/notes.md          feedback, read at the start of every run
//! agents/<agent-id>/runs/<run-id>.json
//! agents/<agent-id>/inbox/<item-id>.json    what it has for a person (see [`crate::inbox`])
//! people/<person-id>/favorites.json   a person's favorite pages: {"pages": {"<page-id>": <added, ms>}}
//! trash.json                          what was deleted forever: {"forgotten": {"<key>": <when, ms>}} (see [`crate::trash`])
//! .docsync/                           this device's own state, never synced
//! ```
//!
//! A database's rows are pages: a row's meta.json has a `row` field naming
//! its database, and its properties are its cells (see [`crate::database`]).
//!
//! Paths are derived from stable random ids, never from titles, so renaming
//! or moving a page only edits a JSON field. Each page, database and agent
//! is an *entity*: a directory that is created, deleted and restored as a
//! whole.

use percent_encoding::{AsciiSet, CONTROLS, utf8_percent_encode};

pub const PAGES_DIR: &str = "pages";
pub const DATABASES_DIR: &str = "databases";
pub const AGENTS_DIR: &str = "agents";
/// What belongs to one person rather than to everyone, by the person's id
/// (see [`crate::Person`]).
pub const PEOPLE_DIR: &str = "people";
/// A person's favorite pages (see [`crate::Workspace::favorites`]).
pub const PERSON_FAVORITES: &str = "favorites.json";
/// This device's own state in a workspace (search index, caches, an agent's
/// downloads). Ignored by git, so it never syncs.
pub const DEVICE_DIR: &str = ".docsync";
pub const WORKSPACE_FILE: &str = "workspace.json";
/// What was taken out of the Trash for good (see [`crate::trash`]).
pub const TRASH_FILE: &str = "trash.json";
/// The field of [`WORKSPACE_FILE`] that holds the workspace's id.
pub const WORKSPACE_ID: &str = "id";
pub const PAGE_META: &str = "meta.json";
pub const PAGE_BODY: &str = "page.md";
pub const PAGE_ASSETS: &str = "assets";
/// The workspace's own files, beside `pages/`: an uploaded icon.
pub const WORKSPACE_ASSETS: &str = "assets";
pub const DATABASE_SCHEMA: &str = "schema.json";
/// Where rows were kept before they were pages (workspace format 1):
/// `databases/<db-id>/rows/<row>.json` and `.md`. See
/// [`crate::Workspace::move_rows_into_pages`].
pub const LEGACY_DATABASE_ROWS: &str = "rows";

/// Suffix for temporary files written before an atomic rename.
pub const TEMP_SUFFIX: &str = ".docsync-tmp";

/// Marker in the name of a file that holds the losing side of a conflict.
pub const CONFLICT_COPY_MARKER: &str = ".conflict-";

pub const GITIGNORE: &str = "\
# Per-device state (search index, caches). Never synced.
.docsync/
*.docsync-tmp
.DS_Store
";

/// How a file is merged when both sides changed it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    /// Line-based merge; overlapping edits become a conflict block.
    Markdown,
    /// Field-by-field merge; clashing fields go to the most recent edit.
    Json,
    /// Opaque; the most recent version wins and the other is kept as a copy.
    Other,
}

pub fn file_kind(path: &str) -> FileKind {
    let name = path.rsplit('/').next().unwrap_or(path);
    if name.ends_with(".md") {
        FileKind::Markdown
    } else if name.ends_with(".json") {
        FileKind::Json
    } else {
        FileKind::Other
    }
}

/// The page, database or agent directory a path belongs to, if any.
pub fn dir_entity(path: &str) -> Option<&str> {
    let mut parts = path.splitn(3, '/');
    let top = parts.next()?;
    let id = parts.next()?;
    parts.next()?; // must be a file inside the entity directory
    if [PAGES_DIR, DATABASES_DIR, AGENTS_DIR].contains(&top) && !id.is_empty() {
        Some(&path[..top.len() + 1 + id.len()])
    } else {
        None
    }
}

/// Whether `path` is `dir` itself or lies inside it.
pub fn is_within(path: &str, dir: &str) -> bool {
    path == dir || (path.starts_with(dir) && path.as_bytes().get(dir.len()) == Some(&b'/'))
}

/// Path for the losing side of a conflict on an opaque file:
/// `img.png` becomes `img.conflict-<label>-<id>.png`.
pub fn conflict_copy_path(path: &str, label: &str, id: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    format!("{dir}{stem}{CONFLICT_COPY_MARKER}{}-{id}{ext}", slug(label))
}

/// Characters to escape in a link to a file in `assets/`.
const PATH_UNSAFE: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'(')
    .add(b')')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'[')
    .add(b']')
    .add(b'\\')
    .add(b'`');

/// The link to attachment `name` from its page's text: `assets/<name>`,
/// escaped so it works as a Markdown link destination.
pub fn asset_link(name: &str) -> String {
    format!("{PAGE_ASSETS}/{}", utf8_percent_encode(name, PATH_UNSAFE))
}

/// Where a device's own email address is: a commit's committer is the
/// device it was made on, and so is its author when nobody was signed in.
const DEVICE_EMAIL_DOMAIN: &str = "@devices.invalid";

/// The email address of the device called `name`, for its commits:
/// `macbook-pro+3f9a1c2b@devices.invalid`, with the device's id when it has
/// one (see [`device_id`]).
pub fn device_email(name: &str, id: Option<&str>) -> String {
    match id {
        Some(id) => format!("{}+{}{DEVICE_EMAIL_DOMAIN}", slug(name), slug(id)),
        None => format!("{}{DEVICE_EMAIL_DOMAIN}", slug(name)),
    }
}

/// The id of the device whose commit email is `email`, from
/// [`device_email`]. `None` for a person's email, or a device's from before
/// devices had ids.
pub fn device_id(email: &str) -> Option<String> {
    let local = email.strip_suffix(DEVICE_EMAIL_DOMAIN)?;
    let (_, id) = local.rsplit_once('+')?;
    (!id.is_empty()).then(|| id.to_string())
}

/// Whether a commit's author or committer email is a device's rather than
/// a person's.
pub fn is_device_email(email: &str) -> bool {
    email.ends_with(DEVICE_EMAIL_DOMAIN)
}

/// The email address of the agent called `name`, for the commits it
/// authors: `claude-code@agents.invalid`. Not a device's and not a
/// person's, so the history shows which changes an AI made.
pub fn agent_email(name: &str) -> String {
    format!("{}@agents.invalid", slug(name))
}

/// Lowercase ASCII letters, digits and dashes.
pub fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "device".into() } else { out }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_files() {
        assert_eq!(file_kind("pages/a/page.md"), FileKind::Markdown);
        assert_eq!(file_kind("pages/a/meta.json"), FileKind::Json);
        assert_eq!(file_kind("pages/a/assets/x.png"), FileKind::Other);
    }

    #[test]
    fn finds_entities() {
        assert_eq!(dir_entity("pages/abc/meta.json"), Some("pages/abc"));
        assert_eq!(dir_entity("pages/abc/assets/x.png"), Some("pages/abc"));
        assert_eq!(dir_entity("databases/d1/schema.json"), Some("databases/d1"));
        assert_eq!(dir_entity("agents/e1/skills/triage/SKILL.md"), Some("agents/e1"));
        assert_eq!(dir_entity("pages/abc"), None);
        assert_eq!(dir_entity("workspace.json"), None);
        assert_eq!(dir_entity("other/abc/x"), None);
    }

    #[test]
    fn ids_come_from_commit_emails() {
        let email = device_email("Arjan's MacBook", Some("3f9a1c2b"));
        assert_eq!(email, "arjan-s-macbook+3f9a1c2b@devices.invalid");
        assert!(is_device_email(&email));
        assert_eq!(device_id(&email).as_deref(), Some("3f9a1c2b"));
        assert_eq!(device_id(&device_email("Laptop", None)), None);
        assert_eq!(device_id("1+ada@users.noreply.github.com"), None);
    }

    #[test]
    fn names_conflict_copies() {
        assert_eq!(
            conflict_copy_path("pages/a/assets/img.png", "Arjan's MacBook", "abc123"),
            "pages/a/assets/img.conflict-arjan-s-macbook-abc123.png"
        );
        assert_eq!(conflict_copy_path("LICENSE", "x", "1"), "LICENSE.conflict-x-1");
    }
}
