//! Where a workspace syncs, and moving it: switching remotes, and
//! following a move made on another device.

use std::path::Path;

use docsync::{RemoteCheck, RemoteLayout, SyncEngine, Workspace};

use super::device::{DeviceSettings, copy_key, load_device_settings, new_device_id, save_device_settings};
use super::{MovedTo, Session};
use crate::{cloud, devlog};

impl Session {
    /// Set or clear the remote this device syncs with. Refuses a remote
    /// that holds a different workspace. This fetches, so the app runs
    /// [`prepare_move`] and [`SyncEngine::switch_remote`] itself without
    /// holding the session; see `commands::switch_remote`.
    pub fn set_remote(&mut self, url: Option<String>) -> Result<(), String> {
        let mut plan = self.plan_remote(url);
        if let Some(url) = plan.url.clone() {
            prepare_move(&self.engine, self.info.remote.as_deref(), &mut plan)?;
            self.engine
                .switch_remote(&url, plan.layout.clone())
                .map_err(|e| e.to_string())?;
        }
        self.remote_switched(plan)
    }

    /// What syncing with `url` means for this copy: its settings and how
    /// history is shared there.
    pub fn plan_remote(&self, url: Option<String>) -> RemotePlan {
        plan_remote(self.engine.root(), url)
    }

    /// After [`SyncEngine::switch_remote`] or [`follow`] accepted `plan`
    /// (or for no remote): remember it, and sync and watch accordingly.
    pub fn remote_switched(&mut self, plan: RemotePlan) -> Result<(), String> {
        let RemotePlan {
            url,
            layout,
            settings,
        } = plan;
        if url.is_none() {
            self.engine.set_remote_layout(layout);
        }
        save_device_settings(self.engine.root(), &settings)?;
        devlog::info(
            "app",
            format!("Remote set to {}", url.as_deref().unwrap_or("none")),
        );
        self.worker.set_has_remote(url.is_some());
        self.info.kept_in = url.as_deref().map(kept_in);
        self.info.remote = url;
        self.info.moved_to = None;
        self.refresh_person();
        self.watch_remote();
        Ok(())
    }

    /// Where another device moved the workspace, if this copy hasn't
    /// followed yet: the "kept_in" note from `workspace.json`. Cheap, so
    /// it runs after every sync. A copy that syncs nowhere has nothing to
    /// follow, and one that's already there only remembers that.
    pub fn pending_move(&mut self) -> Option<String> {
        let root = self.engine.root().to_path_buf();
        let note = Workspace::new(&root).kept_in();
        let mut settings = load_device_settings(&root);
        let pending = match (&note, &self.info.remote) {
            (Some(note), Some(current)) => {
                settings.followed.as_deref() != Some(note.as_str())
                    && !cloud::same_remote(&cloud::portable_place(current, &cloud::detect()), note)
            }
            _ => false,
        };
        if pending {
            return note;
        }
        self.info.moved_to = None;
        if note.is_some() && self.info.remote.is_some() && settings.followed != note {
            settings.followed = note;
            if let Err(e) = save_device_settings(&root, &settings) {
                devlog::warn("sync", e);
            }
        }
        None
    }

    /// After [`follow`]: switched to where the workspace moved, or say
    /// where that is when this device can't follow yet. Whether the info
    /// changed.
    pub fn moved(&mut self, note: &str, plan: Option<RemotePlan>) -> Result<bool, String> {
        if let Some(plan) = plan {
            let url = plan.url.clone().unwrap_or_default();
            let plan = plan.following(note);
            if self
                .info
                .remote
                .as_deref()
                .is_some_and(|r| cloud::same_remote(r, &url))
            {
                // Nothing to switch; just don't look again.
                save_device_settings(self.engine.root(), &plan.settings)?;
                let changed = self.info.moved_to.take().is_some();
                return Ok(changed);
            }
            self.remote_switched(plan)?;
            devlog::info("sync", format!("Followed the workspace to {url}"));
            self.worker.sync_now();
            return Ok(true);
        }
        let moved_to = Some(MovedTo {
            label: cloud::folder_place_label(note).unwrap_or_else(|| kept_in(note)),
            folder: cloud::folder_place_label(note).is_some(),
        });
        if self.info.moved_to == moved_to {
            return Ok(false);
        }
        devlog::info(
            "sync",
            format!("The workspace moved to {note}; can't follow it there yet"),
        );
        self.info.moved_to = moved_to;
        Ok(true)
    }

    /// [`Session::pending_move`], [`follow`] and [`Session::moved`] in one,
    /// holding the session throughout. For tests.
    #[cfg(test)]
    pub fn follow_move(&mut self) -> Result<bool, String> {
        let Some(note) = self.pending_move() else {
            return Ok(false);
        };
        let current = self.info.remote.clone();
        let plan = follow(&self.engine, &note, current.as_deref());
        self.moved(&note, plan)
    }
}

/// Before switching to `plan`'s remote: refuse one that holds a different
/// workspace, then leave a note where the workspace is kept now
/// ("kept_in" in `workspace.json`) and sync once more with the old remote,
/// so the devices still syncing there follow. If the old remote can't be
/// reached, they switch by hand; nothing is lost either way. Fetches, so
/// it runs without the session.
pub fn prepare_move(engine: &SyncEngine, old: Option<&str>, plan: &mut RemotePlan) -> Result<(), String> {
    let Some(url) = plan.url.clone() else {
        return Ok(());
    };
    let url = &url;
    match engine.check_remote(url, plan.layout.clone()) {
        Ok(RemoteCheck::OtherWorkspace) => {
            return Err(
                "That already holds a different workspace. Join that one instead, or choose an empty one."
                    .into(),
            );
        }
        Ok(_) => {}
        Err(e) => return Err(e.to_string()),
    }
    if cloud::is_folder_remote(url) {
        cloud::ensure_place_id(&cloud::folder_of(url))?;
    }
    let note = cloud::portable_place(url, &cloud::detect());
    plan.settings.followed = Some(note.clone());
    Workspace::new(engine.root())
        .set_kept_in(&note)
        .map_err(|e| e.to_string())?;
    if let Some(old) = old.filter(|old| !cloud::same_remote(old, url)) {
        match engine.sync() {
            Ok(report) if report.offline => devlog::warn(
                "sync",
                format!(
                    "Couldn't tell {old} where the workspace moved: {}",
                    report.offline_reason.unwrap_or_default()
                ),
            ),
            Ok(_) => devlog::info(
                "sync",
                format!("Left a note at {old} that the workspace moved to {note}"),
            ),
            Err(e) => devlog::warn(
                "sync",
                format!("Couldn't tell {old} where the workspace moved: {e}"),
            ),
        }
    }
    Ok(())
}

/// Look for where the workspace moved (`note`, from
/// [`Session::pending_move`]) and switch the engine there once it holds
/// this workspace: the remote may not have arrived yet, or this device
/// may not reach it (no Dropbox here, not signed in to GitHub). Then call
/// [`Session::moved`]. Fetches, so it runs without the session.
pub fn follow(engine: &SyncEngine, note: &str, current: Option<&str>) -> Option<RemotePlan> {
    let root = engine.root();
    for url in cloud::place_candidates(note, &cloud::detect()) {
        if current.is_some_and(|current| cloud::same_remote(current, &url)) {
            // Already there: a folder shared with this person is at another path.
            return Some(plan_remote(root, current.map(str::to_string)));
        }
        let plan = plan_remote(root, Some(url.clone()));
        match engine.follow_remote(&url, plan.layout.clone()) {
            Ok(RemoteCheck::SameWorkspace) => return Some(plan),
            Ok(check) => devlog::debug("sync", format!("Not following to {url} yet: {check:?}")),
            Err(e) => devlog::debug("sync", format!("Not following to {url} yet: {e}")),
        }
    }
    None
}

/// What syncing with `url` means for the copy in `root`: see
/// [`Session::plan_remote`].
fn plan_remote(root: &Path, url: Option<String>) -> RemotePlan {
    let url = url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty());
    let mut settings = load_device_settings(root);
    settings.remote = url.clone();
    if let Some(url) = &url {
        settings.followed = Some(cloud::portable_place(url, &cloud::detect()));
    }
    let layout = remote_layout(&mut settings, root);
    RemotePlan {
        url,
        layout,
        settings,
    }
}

/// A remote to switch to: see [`Session::plan_remote`].
pub struct RemotePlan {
    pub url: Option<String>,
    pub layout: RemoteLayout,
    settings: DeviceSettings,
}

impl RemotePlan {
    /// Switching because of `note`: remember that note as followed, even
    /// when this device writes the place differently (a shared folder at
    /// another path).
    fn following(mut self, note: &str) -> Self {
        self.settings.followed = Some(note.to_string());
        self
    }
}

/// Device refs for a folder remote (making this copy's id if it has none
/// yet, or one made for another copy), one shared branch for anything else.
pub(super) fn remote_layout(settings: &mut DeviceSettings, root: &Path) -> RemoteLayout {
    match &settings.remote {
        Some(url) if cloud::is_folder_remote(url) => {
            let key = copy_key(root);
            if settings.device_id_for.as_deref() != Some(key.as_str()) {
                settings.device_id = None;
            }
            settings.device_id_for = Some(key);
            RemoteLayout::DeviceRefs {
                device_id: settings.device_id.get_or_insert_with(new_device_id).clone(),
            }
        }
        _ => RemoteLayout::SharedBranch,
    }
}

/// Where the workspace is kept, for "Kept in …": the folder a folder
/// remote is in ("Dropbox › Work", "~/Backups"), "GitHub" for a GitHub
/// repo, or a Git server's host.
pub(super) fn kept_in(url: &str) -> String {
    if cloud::is_folder_remote(url) {
        let remote = cloud::folder_of(url);
        let folder = remote.parent().unwrap_or(&remote);
        return cloud::place(folder, &cloud::detect()).label;
    }
    if crate::github::repo_from_url(url).is_some() {
        return "GitHub".into();
    }
    // The host, e.g. "gitlab.com".
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let rest = rest.split_once('@').map_or(rest, |(_, rest)| rest);
    rest.split([':', '/']).next().unwrap_or(rest).to_string()
}
