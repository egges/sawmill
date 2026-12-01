//! An open workspace: the sync engine, its worker thread and a file watcher.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use docsync::layout;
use docsync::{SyncEngine, SystemClock, Workspace};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

use crate::worker::{Events, SyncWorker, Timing};
use crate::workspaces::folder_label;
use crate::{cloud, devlog, show};

mod device;
mod remote;

pub(crate) use device::sync_config;
use device::{DeviceSettings, install_id, load_device_settings, save_device_settings};
pub use device::{device_name, init_install_id, set_device_name};
pub use remote::{follow, prepare_move};
use remote::{kept_in, remote_layout};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub path: String,
    pub name: String,
    /// An emoji, `fluent:<name>`, or `assets/<file>` for an image in the
    /// workspace's own folder (see `docsync::Workspace::icon`).
    pub icon: Option<String>,
    pub device: String,
    /// What tells this device apart from others with the same name: the
    /// app install's id. Conflict blocks record it with each version.
    pub device_id: String,
    /// Who new edits here are by (see `person.rs`), if anyone yet, with the
    /// id that conflict blocks record: whose versions are "You".
    pub person: Option<String>,
    pub person_id: Option<String>,
    pub remote: Option<String>,
    /// Where it's kept besides this device, for the sync panel:
    /// "Dropbox › Work", "GitHub", "gitlab.com".
    pub kept_in: Option<String>,
    /// The cloud folder the workspace's own folder is in, which damages it
    /// (see "Never a working copy inside a cloud folder").
    pub inside_cloud: Option<String>,
    /// Another device moved the workspace somewhere this device can't
    /// follow yet; until it can, it keeps syncing where it did.
    pub moved_to: Option<MovedTo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedTo {
    /// "Dropbox › Work", "GitHub", "gitlab.com".
    pub label: String,
    /// A folder (offer "Locate…") rather than a Git repository.
    pub folder: bool,
}

pub struct Session {
    pub engine: Arc<SyncEngine>,
    pub worker: SyncWorker,
    info: WorkspaceInfo,
    _watcher: Option<RecommendedWatcher>,
    /// Watches a folder remote, to sync as soon as another device's
    /// changes arrive in it.
    remote_watcher: Option<RecommendedWatcher>,
}

impl Session {
    /// Open the workspace in `path`, or create one if the folder is empty or
    /// doesn't exist.
    pub fn open_or_create(path: &Path, events: impl Events) -> Result<Self, String> {
        let git = Arc::new(crate::git::find_git()?);
        let config = sync_config();
        let clock = Arc::new(SystemClock);
        let engine = if path.join(".git").exists() {
            if !path.join(layout::WORKSPACE_FILE).is_file() {
                return Err(format!(
                    "{} is a Git repository but not a workspace. Choose an empty folder to \
                     create a workspace in.",
                    path.display()
                ));
            }
            devlog::info("app", format!("Opening workspace {}", path.display()));
            SyncEngine::open(git, path, config, clock)
        } else if is_empty_dir(path)? {
            devlog::info("app", format!("Creating a workspace in {}", path.display()));
            SyncEngine::init(git, path, config, clock).and_then(|engine| {
                // Named after its folder until the user renames it.
                let name = folder_label(engine.root());
                Workspace::new(engine.root()).set_name(&name)?;
                Ok(engine)
            })
        } else {
            return Err(format!(
                "{} isn't empty. Choose an empty folder to create a workspace in, or a folder \
                 that already holds one.",
                path.display()
            ));
        }
        .map_err(|e| {
            devlog::error("app", format!("Couldn't open {}: {e}", path.display()));
            e.to_string()
        })?;
        Self::start(engine, events)
    }

    /// Join an existing workspace: clone `url` into the empty folder `path`.
    /// An empty remote gets a new workspace, published on the first sync.
    pub fn clone_remote(url: &str, path: &Path, events: impl Events) -> Result<Self, String> {
        if !is_empty_dir(path)? {
            return Err(format!("{} isn't empty. Choose an empty folder.", path.display()));
        }
        let git = Arc::new(crate::git::find_git()?);
        devlog::info("app", format!("Joining {url} in {}", path.display()));
        let mut settings = DeviceSettings {
            remote: Some(url.to_string()),
            ..DeviceSettings::default()
        };
        let mut config = sync_config();
        config.layout = remote_layout(&mut settings, path);
        let engine = SyncEngine::clone_remote(git, url, path, config, Arc::new(SystemClock))
            .map_err(|e| e.to_string())?;
        if !path.join(layout::WORKSPACE_FILE).is_file() {
            return Err(format!("{url} holds a Git repository, but not a workspace."));
        }
        save_device_settings(path, &settings)?;
        Self::start(engine, events)
    }

    fn start(engine: SyncEngine, events: impl Events) -> Result<Self, String> {
        let root = engine.root().to_path_buf();
        let mut settings = load_device_settings(&root);
        // The device settings are the source of truth for the remote; make
        // sure git agrees, even if someone edited one of them by hand.
        if let Some(url) = &settings.remote {
            engine.set_remote(url).map_err(|e| e.to_string())?;
        }
        let before = (settings.device_id.clone(), settings.device_id_for.clone());
        engine.set_remote_layout(remote_layout(&mut settings, &root));
        if (settings.device_id.clone(), settings.device_id_for.clone()) != before {
            save_device_settings(&root, &settings)?;
        }
        devlog::info(
            "app",
            format!(
                "Workspace open as \"{}\", remote: {}",
                engine.device_name(),
                settings.remote.as_deref().unwrap_or("none")
            ),
        );
        let info = WorkspaceInfo {
            path: root.display().to_string(),
            name: String::new(),
            icon: None,
            device: engine.device_name(),
            device_id: install_id().to_string(),
            person: None,
            person_id: None,
            remote: settings.remote.clone(),
            kept_in: settings.remote.as_deref().map(kept_in),
            inside_cloud: cloud::containing(&root, &cloud::detect()).map(|f| f.name),
            moved_to: None,
        };
        if let Some(cloud) = &info.inside_cloud {
            devlog::warn("cloud", format!("The workspace's folder is inside {cloud}"));
        }
        engine.set_person(crate::person::person(
            crate::github::known_user().as_ref(),
            crate::person::linked(settings.remote.as_deref()),
        ));
        let engine = Arc::new(engine);
        let show_page = events.page_shower();
        let worker = SyncWorker::start(
            engine.clone(),
            settings.remote.is_some(),
            events,
            Timing::default(),
        );

        // Without a watcher the app still works; it just notices outside
        // edits on the next sync instead of right away.
        let notify = worker.file_change_notifier();
        show::prepare(&root);
        let watched = root.clone();
        let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            if let Ok(event) = event {
                let paths: Vec<&Path> = event.paths.iter().map(PathBuf::as_path).collect();
                notify(&paths);
                // An AI agent asks for a page to be shown (see show.rs).
                if paths.iter().any(|path| show::is_note(path))
                    && let Some(page) = show::take(&watched)
                {
                    devlog::info("app", format!("An AI agent asked to show page {page}"));
                    show_page(&page);
                }
            }
        })
        .and_then(|mut w| w.watch(&root, RecursiveMode::Recursive).map(|()| w))
        .map_err(|e| devlog::warn("watch", format!("Not watching {}: {e}", root.display())))
        .ok();

        let mut session = Self {
            engine,
            worker,
            info,
            _watcher: watcher,
            remote_watcher: None,
        };
        session.watch_remote();
        Ok(session)
    }

    /// For a folder remote: sync when another device's files arrive in it
    /// rather than at the next timed sync, and have iCloud download it.
    fn watch_remote(&mut self) {
        self.remote_watcher = None;
        let Some(url) = self.info.remote.as_deref().filter(|u| cloud::is_folder_remote(u)) else {
            return;
        };
        let folder = cloud::folder_of(url);
        cloud::request_download(&folder);
        let sync = self.worker.remote_change_notifier();
        self.remote_watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            if event.is_ok_and(|e| !e.kind.is_access()) {
                sync();
            }
        })
        .and_then(|mut w| w.watch(&folder, RecursiveMode::Recursive).map(|()| w))
        .map_err(|e| devlog::warn("watch", format!("Not watching {}: {e}", folder.display())))
        .ok();
    }

    /// The name is read from `workspace.json` each time, so a rename that
    /// arrived with a sync shows up.
    pub fn info(&self) -> WorkspaceInfo {
        let root = self.engine.root();
        let writer = self.engine.writer();
        let ws = Workspace::new(root);
        WorkspaceInfo {
            name: ws.name().unwrap_or_else(|| folder_label(root)),
            icon: ws.icon(),
            person: writer.person,
            person_id: writer.person_id,
            ..self.info.clone()
        }
    }

    /// Rename the workspace on every device. The folder and the remote keep
    /// their names; see "Where workspaces live" in docs/sync-design.md.
    pub fn rename(&self, name: &str) -> Result<WorkspaceInfo, String> {
        Workspace::new(self.engine.root())
            .set_name(name)
            .map_err(|e| e.to_string())?;
        devlog::info("app", format!("Renamed the workspace to \"{}\"", name.trim()));
        self.worker.edit_notifier()();
        Ok(self.info())
    }

    /// Give the workspace an icon on every device, or remove it with `None`.
    pub fn set_icon(&self, icon: Option<&str>) -> Result<WorkspaceInfo, String> {
        Workspace::new(self.engine.root())
            .set_icon(icon)
            .map_err(|e| e.to_string())?;
        devlog::info("app", format!("Workspace icon: {}", icon.unwrap_or("removed")));
        self.worker.edit_notifier()();
        Ok(self.info())
    }

    /// Work out again who new commits are by (see `person.rs`): after
    /// signing in or out, changing the name, or moving the workspace
    /// between a Git repository and a cloud folder.
    pub fn refresh_person(&self) {
        self.engine.set_person(crate::person::person(
            crate::github::known_user().as_ref(),
            crate::person::linked(self.info.remote.as_deref()),
        ));
    }

    /// This device was renamed (see [`set_device_name`]): new commits and
    /// conflict blocks use the new name.
    pub fn device_renamed(&mut self) {
        let name = device_name();
        devlog::info("app", format!("This device is now called \"{name}\""));
        self.engine.set_device_name(name.clone());
        self.info.device = name;
    }
}

fn is_empty_dir(path: &Path) -> Result<bool, String> {
    match fs::read_dir(path) {
        // .DS_Store appears as soon as a Finder window shows the folder.
        Ok(mut entries) => Ok(entries.all(|e| e.is_ok_and(|e| e.file_name() == ".DS_Store"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(format!("can't read {}: {e}", path.display())),
    }
}

#[cfg(test)]
mod tests;
