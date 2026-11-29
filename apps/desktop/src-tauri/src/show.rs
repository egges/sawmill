//! Showing a page in the app's window for an AI agent.
//!
//! The agent's tools run in the MCP server (`mcp.rs`), a process of its own
//! beside the app, which can't reach the window. So it leaves a note in the
//! workspace's `.docsync/` folder; the app, which watches that folder, takes
//! the note and shows the page. A note nobody takes means the app isn't
//! open on this workspace, and the agent is told so.
//!
//! The app makes the `.docsync/` folder before it starts watching
//! ([`prepare`]): on Linux a watcher misses what's written into a folder
//! made a moment before, so the note never makes the folder itself.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::workspaces::now_ms;

const DEVICE_DIR: &str = ".docsync";
const NOTE: &str = "show.json";

/// How long the app gets to take a note. It hears of the file within a
/// moment; much longer and the agent would wait on an app that isn't there.
const WAIT: Duration = Duration::from_millis(if cfg!(test) { 1000 } else { 3000 });

/// A note older than this was left behind (the server was stopped while it
/// waited): showing its page now would only surprise.
const FRESH_MS: u64 = 10_000;

fn note(root: &Path) -> PathBuf {
    root.join(DEVICE_DIR).join(NOTE)
}

/// Whether a changed file is a note to show a page.
pub fn is_note(path: &Path) -> bool {
    path.ends_with(Path::new(DEVICE_DIR).join(NOTE))
}

/// From the app, before it watches the workspace in `root`: make the
/// folder notes come in, and drop a note left while nobody was looking.
pub fn prepare(root: &Path) {
    let _ = fs::create_dir_all(root.join(DEVICE_DIR));
    take(root);
}

/// From the MCP server: ask the app that has the workspace in `root` open
/// to show `page`. Whether it did.
pub fn ask(root: &Path, page: &str) -> bool {
    let path = note(root);
    let written = || {
        // No folder: no app has had this workspace open.
        path.parent().filter(|folder| folder.is_dir())?;
        // Whole or not at all: the app reads it the moment it appears.
        let temp = path.with_extension(format!("json{}", docsync::layout::TEMP_SUFFIX));
        fs::write(&temp, json!({ "page": page, "asked": now_ms() }).to_string()).ok()?;
        fs::rename(&temp, &path).ok()
    };
    if written().is_none() {
        return false;
    }
    let until = Instant::now() + WAIT;
    while Instant::now() < until {
        if !path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // Nobody took it. Unless it went just now: then somebody did.
    matches!(fs::remove_file(&path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
}

/// From the app: the page a note asks for, if there is a note. Taking it
/// is the answer to whoever left it.
pub fn take(root: &Path) -> Option<String> {
    let path = note(root);
    let bytes = fs::read(&path).ok()?;
    let _ = fs::remove_file(&path);
    let note: Value = serde_json::from_slice(&bytes).ok()?;
    let fresh = now_ms().saturating_sub(note["asked"].as_u64()?) <= FRESH_MS;
    note["page"].as_str().filter(|_| fresh).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::{RecursiveMode, Watcher};
    use std::sync::mpsc;

    #[test]
    fn nobody_to_show_it_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        // Never opened in the app: there's nowhere to leave a note.
        assert!(!ask(dir.path(), "roadmap00001"));
        assert!(!dir.path().join(DEVICE_DIR).exists());
        // Opened before, but not now.
        prepare(dir.path());
        assert!(!ask(dir.path(), "roadmap00001"));
        assert!(!note(dir.path()).exists());
        assert_eq!(take(dir.path()), None);
    }

    /// The app's side as `session.rs` has it: a watcher on the workspace's
    /// folder that takes a note when one appears.
    #[test]
    fn an_app_watching_the_folder_takes_the_note() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let (shown, was_shown) = mpsc::channel();
        let watched = root.clone();
        prepare(&root);
        let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            if event.paths.iter().any(|path| is_note(path))
                && let Some(page) = take(&watched)
            {
                let _ = shown.send(page);
            }
        })
        .unwrap();
        watcher.watch(&root, RecursiveMode::Recursive).unwrap();

        assert!(ask(&root, "roadmap00001"));
        assert_eq!(was_shown.try_recv().unwrap(), "roadmap00001");
        // Once: taking the note away is a change too, and shows nothing.
        std::thread::sleep(Duration::from_millis(200));
        assert!(was_shown.try_recv().is_err());
        assert!(ask(&root, "plan00000001"));
        assert_eq!(was_shown.try_recv().unwrap(), "plan00000001");
    }

    #[test]
    fn a_note_left_behind_long_ago_shows_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = note(dir.path());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let old = now_ms() - FRESH_MS - 1;
        fs::write(&path, json!({ "page": "roadmap00001", "asked": old }).to_string()).unwrap();
        assert_eq!(take(dir.path()), None);
        assert!(!path.exists());
        // Nor does one that isn't a note at all.
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(take(dir.path()), None);
    }

    #[test]
    fn only_the_note_itself_counts() {
        assert!(is_note(Path::new("/w/.docsync/show.json")));
        assert!(!is_note(Path::new("/w/.docsync/show.json.docsync-tmp")));
        assert!(!is_note(Path::new("/w/.docsync/app.json")));
        assert!(!is_note(Path::new("/w/pages/abc/show.json")));
    }
}
