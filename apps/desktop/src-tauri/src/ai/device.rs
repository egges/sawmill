//! What the AI may use on this device besides the workspace's tools, for
//! Sawyer and for each agent: files, always, in a folder of its own and in
//! the folders it's given, and commands and the web when allowed. Each of
//! those either asks the person first, in the conversation, or doesn't.
//! What a provider gets is an [`OnDevice`]; what the person set is an
//! [`Access`], kept on this device only: an agent's beside it
//! (`agents/device.rs`), Sawyer's in the app's settings (below). Folders
//! are paths on one device, and trusting the AI with the shell is that
//! device's decision.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::commands::{self, CmdResult};
use crate::devlog;

/// Whether the AI may use something, and whether it asks first.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Allow {
    #[default]
    Off,
    /// It asks the person each time, in the conversation.
    Ask,
    /// It goes ahead without asking.
    Always,
}

/// A folder outside the spaces the AI may work in. It reads there without
/// asking; changing a file asks first, unless `always`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Folder {
    pub path: PathBuf,
    #[serde(default)]
    pub always: bool,
}

/// What the person allowed on this device.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Access {
    /// Running commands, and so the programs on the device.
    #[serde(default)]
    pub commands: Allow,
    /// Searching the web and reading pages on it.
    #[serde(default)]
    pub web: Allow,
    #[serde(default)]
    pub folders: Vec<Folder>,
}

/// What a request gets on this device: what was allowed, and a folder of
/// its own to work in, where it changes files without asking.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct OnDevice {
    pub access: Access,
    pub home: PathBuf,
}

impl Access {
    pub fn is_default(&self) -> bool {
        *self == Access::default()
    }

    /// As a request working in `home` gets it. A folder that's gone (an
    /// unplugged disk) is left out.
    pub fn on_device(mut self, home: PathBuf) -> OnDevice {
        self.folders.retain(|folder| folder.path.is_dir());
        OnDevice { access: self, home }
    }

    /// As it's kept: each folder where it really is, and once. A folder
    /// holding one of `spaces`, or inside one, isn't one to give: pages
    /// change through the workspace's tools.
    pub fn checked(self, spaces: &[PathBuf]) -> CmdResult<Access> {
        let spaces: Vec<PathBuf> = spaces
            .iter()
            .filter_map(|space| fs::canonicalize(space).ok())
            .collect();
        let mut kept = Access {
            folders: Vec::new(),
            ..self
        };
        for folder in self.folders {
            let path = checked_folder(&folder.path, &spaces)?;
            if !kept.folders.iter().any(|kept| kept.path == path) {
                kept.folders.push(Folder { path, ..folder });
            }
        }
        Ok(kept)
    }
}

fn checked_folder(folder: &Path, spaces: &[PathBuf]) -> CmdResult<PathBuf> {
    let folder =
        fs::canonicalize(folder).map_err(|_| format!("There's no folder “{}”.", folder.display()))?;
    if !folder.is_dir() {
        return Err(format!("“{}” isn't a folder.", folder.display()));
    }
    if spaces
        .iter()
        .any(|space| folder.starts_with(space) || space.starts_with(&folder))
    {
        return Err(
            "That folder holds a space. The AI changes pages through the app: give it another folder.".into(),
        );
    }
    Ok(folder)
}

/// How the AI's instructions say what it has on this device.
pub fn instructions(device: &OnDevice) -> String {
    let access = &device.access;
    let mut text = format!(
        "On this device you can also read and write files. You work in a folder of your own, {}",
        device.home.display()
    );
    match access.folders.as_slice() {
        [] => text.push('.'),
        folders => {
            let folders: Vec<String> = folders.iter().map(|f| f.path.display().to_string()).collect();
            text.push_str(&format!(
                ", and may read and write in these folders: {}.",
                folders.join(", ")
            ));
        }
    }
    let kinds: Vec<&str> = [
        (access.commands, "commands (and so the programs on it)"),
        (access.web, "the web"),
    ]
    .into_iter()
    .filter(|(allow, _)| *allow != Allow::Off)
    .map(|(_, kind)| kind)
    .collect();
    if !kinds.is_empty() {
        text.push_str(&format!(" You can also use {}.", kinds.join(" and ")));
    }
    text.push_str(
        " Some of what you do there waits for the person's yes, which they're asked in the conversation; \
         when they say no, don't try another way to do the same. Pages and databases still go only \
         through the sawmill tools, never through their files.",
    );
    text
}

/// Sawyer's folder of its own: one for every space, as Sawyer belongs to
/// none.
fn sawyer_home(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("sawyer"))
}

/// What Sawyer gets on this device.
pub fn sawyer(app: &AppHandle) -> Option<OnDevice> {
    Some(commands::load_settings(app).sawyer.on_device(sawyer_home(app)?))
}

/// What Sawyer may use on this device, for Settings.
#[tauri::command]
pub async fn sawyer_device(app: AppHandle) -> CmdResult<Access> {
    Ok(commands::load_settings(&app).sawyer)
}

/// Set what Sawyer may use on this device. Returns it as kept.
#[tauri::command]
pub async fn sawyer_set_device(app: AppHandle, access: Access) -> CmdResult<Access> {
    commands::blocking("sawyer_set_device", move || {
        let spaces: Vec<PathBuf> = commands::load_settings(&app)
            .workspaces
            .into_iter()
            .map(|space| space.path)
            .collect();
        let kept = access.checked(&spaces)?;
        commands::update_settings(&app, |settings| settings.sawyer = kept.clone());
        devlog::info(
            "ai",
            format!("Sawyer may use {} folders here", kept.folders.len()),
        );
        Ok(kept)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn folder(path: &Path, always: bool) -> Folder {
        Folder {
            path: path.to_path_buf(),
            always,
        }
    }

    #[test]
    fn folders_are_kept_where_they_are_and_once() {
        let videos = tempfile::Builder::new().prefix("videos").tempdir().unwrap();
        let access = Access {
            commands: Allow::Always,
            web: Allow::Ask,
            folders: vec![folder(videos.path(), true), folder(videos.path(), false)],
        };
        let kept = access.checked(&[]).unwrap();
        let path = fs::canonicalize(videos.path()).unwrap();
        assert_eq!(kept.folders, [folder(&path, true)]);
        assert_eq!((kept.commands, kept.web), (Allow::Always, Allow::Ask));

        // A folder that's gone goes no further.
        let device = kept.on_device("/home".into());
        assert_eq!(device.access.folders.len(), 1);
        drop(videos);
        assert!(device.access.on_device("/home".into()).access.folders.is_empty());
    }

    #[test]
    fn a_space_is_no_folder_to_give() {
        let space = tempfile::tempdir().unwrap();
        let inside = space.path().join("pages");
        fs::create_dir_all(&inside).unwrap();
        for given in [space.path(), inside.as_path(), space.path().parent().unwrap()] {
            let access = Access {
                folders: vec![folder(given, false)],
                ..Access::default()
            };
            let problem = access.checked(&[space.path().to_path_buf()]).unwrap_err();
            assert!(problem.contains("holds a space"), "{problem}");
        }
        let access = Access {
            folders: vec![folder(&space.path().join("no such folder"), false)],
            ..Access::default()
        };
        assert!(access.checked(&[]).unwrap_err().contains("no folder"));
    }

    #[test]
    fn the_instructions_say_what_it_has() {
        let only_files = Access::default().on_device("/work".into());
        let text = instructions(&only_files);
        assert!(text.contains("/work") && !text.contains("also use"), "{text}");

        let more = Access {
            commands: Allow::Ask,
            web: Allow::Always,
            folders: vec![folder(Path::new("/Videos"), false)],
        };
        let text = instructions(&OnDevice {
            access: more,
            home: "/work".into(),
        });
        assert!(
            text.contains("commands (and so the programs on it) and the web"),
            "{text}"
        );
        assert!(text.contains("/Videos"), "{text}");
    }

    #[test]
    fn the_window_gets_it_in_plain_words() {
        let access = Access {
            commands: Allow::Always,
            web: Allow::Off,
            folders: vec![folder(Path::new("/Videos"), true)],
        };
        assert_eq!(
            serde_json::to_value(&access).unwrap(),
            json!({"commands": "always", "web": "off", "folders": [{"path": "/Videos", "always": true}]})
        );
        // Nothing set is nothing allowed.
        assert_eq!(
            serde_json::from_value::<Access>(json!({})).unwrap(),
            Access::default()
        );
    }
}
