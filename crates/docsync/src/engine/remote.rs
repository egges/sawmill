//! Which remote a workspace syncs with, how devices share it, and what it
//! holds.

use std::fs;
use std::path::Path;

use super::{SyncEngine, SyncReport};
use crate::{Error, Result};

/// Where device refs live in a folder remote.
pub const DEVICE_REFS: &str = "refs/heads/devices/";

/// How devices share history through the remote.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum RemoteLayout {
    /// One branch that every device pushes to; git refuses a push that
    /// would lose another device's commits. For git hosts.
    #[default]
    SharedBranch,
    /// A bare repository in a cloud folder (Dropbox, iCloud Drive, ...),
    /// which copies files one by one, in any order and with delays. Each
    /// device writes only its own ref, `refs/heads/devices/<device_id>`,
    /// so no file has two writers, and merges everyone else's.
    DeviceRefs { device_id: String },
}

/// What a remote holds, compared with this workspace's history: see
/// [`SyncEngine::check_remote`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoteCheck {
    /// It shares history with this workspace.
    SameWorkspace,
    /// No commits yet (for a folder remote: none that have fully arrived).
    Empty,
    /// Commits with no history in common: a different workspace.
    OtherWorkspace,
    /// It can't be reached right now, with git's reason.
    Unreachable(String),
}

impl SyncEngine {
    pub fn set_remote(&self, url: &str) -> Result<()> {
        self.git.set_remote_url(&self.root, &self.config.remote, url)
    }

    /// Sync with `url` from now on, shared as `layout`, refusing a remote
    /// that already holds a different workspace: one whose history has
    /// nothing in common with this one's, which the next sync would mix in.
    /// An empty remote is fine, and so is one that can't be reached right
    /// now; a folder remote that isn't there is refused.
    ///
    /// Holds the sync lock, so no sync runs against `url` before it's
    /// checked. On failure the previous remote is kept.
    pub fn switch_remote(&self, url: &str, layout: RemoteLayout) -> Result<()> {
        match self.switch_if(url, layout, |check| *check != RemoteCheck::OtherWorkspace)? {
            RemoteCheck::OtherWorkspace => Err(Error::DifferentWorkspace(
                "That already holds a different workspace. Join that one instead, or choose an empty one."
                    .into(),
            )),
            _ => Ok(()),
        }
    }

    /// What `url` holds, shared as `layout`, without switching to it.
    pub fn check_remote(&self, url: &str, layout: RemoteLayout) -> Result<RemoteCheck> {
        self.switch_if(url, layout, |_| false)
    }

    /// Switch to `url` only if it already holds this workspace's history,
    /// e.g. to follow another device that moved the workspace there. An
    /// empty remote, or one that can't be reached yet, keeps the current
    /// one. Returns what `url` holds.
    pub fn follow_remote(&self, url: &str, layout: RemoteLayout) -> Result<RemoteCheck> {
        self.switch_if(url, layout, |check| *check == RemoteCheck::SameWorkspace)
    }

    /// Point the remote at `url`, check what it holds, and keep it there if
    /// `keep` says so; otherwise go back to the previous remote. Under the
    /// sync lock, so no sync runs against `url` meanwhile.
    fn switch_if(
        &self,
        url: &str,
        layout: RemoteLayout,
        keep: impl FnOnce(&RemoteCheck) -> bool,
    ) -> Result<RemoteCheck> {
        let _lock = self.lock()?;
        let old_url = self.git.remote_url(&self.root, &self.config.remote)?;
        let old_layout = self.remote_layout();
        self.git.set_remote_url(&self.root, &self.config.remote, url)?;
        self.set_remote_layout(layout);
        let check = self.check_current_remote();
        if let Ok(check) = &check
            && keep(check)
        {
            return Ok(check.clone());
        }
        if let Some(old) = old_url {
            self.git.set_remote_url(&self.root, &self.config.remote, &old)?;
        }
        self.set_remote_layout(old_layout);
        check
    }

    /// What the remote holds, compared with this workspace's history. A
    /// folder remote that isn't there is an [`Error::Network`].
    fn check_current_remote(&self) -> Result<RemoteCheck> {
        let Some(local) = self.head()? else {
            return Ok(RemoteCheck::Empty);
        };
        let tips = match self.remote_layout() {
            RemoteLayout::SharedBranch => {
                match self
                    .git
                    .fetch(&self.root, &self.config.remote, &self.config.branch)
                {
                    Ok(tip) => tip.into_iter().collect(),
                    Err(Error::Network(reason)) => return Ok(RemoteCheck::Unreachable(reason)),
                    Err(e) => return Err(e),
                }
            }
            RemoteLayout::DeviceRefs { .. } => {
                // Unlike a server that's down, a folder that isn't there is
                // an error: it's usually the wrong folder.
                prepare_folder_remote(&self.folder_path()?).map_err(Error::Network)?;
                match self.fetch_device_refs(&mut SyncReport::default()) {
                    Ok(tips) => tips.into_iter().map(|(_, oid)| oid).collect::<Vec<_>>(),
                    Err(Error::Network(reason)) => return Ok(RemoteCheck::Unreachable(reason)),
                    Err(e) => return Err(e),
                }
            }
        };
        for tip in &tips {
            if self.git.merge_base(&self.root, &local, tip)?.is_some() {
                return Ok(RemoteCheck::SameWorkspace);
            }
        }
        Ok(if tips.is_empty() {
            RemoteCheck::Empty
        } else {
            RemoteCheck::OtherWorkspace
        })
    }

    /// How history is shared through the remote, e.g. after switching from
    /// a git host to a cloud folder. Takes effect on the next sync.
    pub fn set_remote_layout(&self, layout: RemoteLayout) {
        *self.layout.lock().unwrap() = layout;
    }

    pub fn remote_layout(&self) -> RemoteLayout {
        self.layout.lock().unwrap().clone()
    }
}

/// Check a folder remote before syncing with it: say why it can't be used
/// (moved, deleted, a drive that isn't connected, not downloaded yet), and
/// put back the empty folders git needs. Some sync services don't sync
/// empty folders, and git won't open a repository without them.
pub fn prepare_folder_remote(dir: &Path) -> std::result::Result<(), String> {
    if !dir.is_dir() {
        return Err(format!(
            "the folder {} isn't there: it was moved or deleted, or it's on a drive that isn't connected",
            dir.display()
        ));
    }
    if !dir.join("HEAD").is_file() {
        return Err(format!(
            "{} isn't a workspace's sync folder, or it hasn't finished downloading",
            dir.display()
        ));
    }
    for sub in ["objects/pack", "objects/info", "refs/heads", "refs/tags"] {
        // A read-only folder can still be read; git says so if it can't.
        let _ = fs::create_dir_all(dir.join(sub));
    }
    Ok(())
}
