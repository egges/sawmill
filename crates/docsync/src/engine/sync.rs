//! [`SyncEngine::sync`]: commit, fetch, merge and push.

use super::{DEVICE_REFS, RemoteLayout, SyncEngine, prepare_folder_remote};
use crate::git::{Oid, PushResult};
use crate::merge::{self, ResolvedConflict};
use crate::{Error, Result};

/// What a call to [`SyncEngine::sync`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncReport {
    /// Local edits were committed.
    pub committed: bool,
    /// Remote changes were applied without needing a merge.
    pub fast_forwarded: bool,
    /// Local and remote changes were merged.
    pub merged: bool,
    /// Local commits were published to the remote.
    pub pushed: bool,
    /// The remote was unreachable. Local edits are committed and will be
    /// pushed on a later sync.
    pub offline: bool,
    /// What git said when the remote was unreachable, for showing the user
    /// (no network, no remote set, authentication failed, ...).
    pub offline_reason: Option<String>,
    /// Conflicts that were resolved automatically during the merge.
    pub conflicts: Vec<ResolvedConflict>,
    /// Stale git lock files that were removed before syncing.
    pub removed_locks: Vec<String>,
    /// Folder remotes only: devices whose latest changes haven't fully
    /// arrived in the folder yet. They're merged on a later sync.
    pub incomplete_devices: Vec<String>,
}

impl SyncEngine {
    /// Commit local edits, merge in remote changes and publish the result.
    ///
    /// Never leaves the repository mid-merge: conflicts are resolved
    /// automatically and reported in [`SyncReport::conflicts`]. When the
    /// remote is unreachable this succeeds with [`SyncReport::offline`] set.
    pub fn sync(&self) -> Result<SyncReport> {
        let _lock = self.lock()?;
        let report = self.sync_locked()?;
        // What came in may be in an older format (a device that hasn't been
        // updated yet); the upgrade is pushed with the next sync.
        self.upgrade_locked()?;
        Ok(report)
    }

    fn sync_locked(&self) -> Result<SyncReport> {
        let mut report = SyncReport {
            removed_locks: self.remove_stale_locks()?,
            ..SyncReport::default()
        };
        report.committed |= self.commit_locked("Save changes")?.is_some();
        if let RemoteLayout::DeviceRefs { device_id } = self.remote_layout() {
            return self.sync_device_refs(&device_id, report);
        }

        for _ in 0..self.config.max_attempts {
            let local = self
                .head()?
                .ok_or_else(|| Error::InvalidState("the local branch has no commits".into()))?;
            let remote = match self
                .git
                .fetch(&self.root, &self.config.remote, &self.config.branch)
            {
                Ok(remote) => remote,
                Err(Error::Network(reason)) => {
                    report.offline = true;
                    report.offline_reason = Some(reason);
                    return Ok(report);
                }
                Err(e) => return Err(e),
            };

            let to_push = match remote {
                None => local,
                Some(remote) if remote == local => return Ok(report),
                Some(remote) if self.git.is_ancestor(&self.root, &remote, &local)? => local,
                Some(remote) if self.git.is_ancestor(&self.root, &local, &remote)? => {
                    self.check_format(&remote)?;
                    match self.move_to(&local, &remote) {
                        Ok(()) => {
                            report.fast_forwarded = true;
                            return Ok(report);
                        }
                        Err(Error::WorkingTreeChanged(_)) => {
                            report.committed |= self.commit_locked("Save changes")?.is_some();
                            continue;
                        }
                        Err(e) => return Err(e),
                    }
                }
                Some(remote) => {
                    self.check_format(&remote)?;
                    let outcome =
                        merge::merge_commits(self.git.as_ref(), &self.root, &local, &remote, &self.writer())?;
                    let message = merge_message(&outcome.conflicts);
                    let commit = self.commit(&outcome.tree, &[local.clone(), remote], &message)?;
                    match self.move_to(&local, &commit) {
                        Ok(()) => {
                            report.merged = true;
                            report.conflicts.extend(outcome.conflicts);
                            commit
                        }
                        Err(Error::WorkingTreeChanged(_)) => {
                            report.committed |= self.commit_locked("Save changes")?.is_some();
                            continue;
                        }
                        Err(e) => return Err(e),
                    }
                }
            };

            match self
                .git
                .push(&self.root, &self.config.remote, &to_push, &self.config.branch)
            {
                Ok(PushResult::Pushed) => {
                    report.pushed = true;
                    return Ok(report);
                }
                Ok(PushResult::Rejected(_)) => continue,
                Err(Error::Network(reason)) => {
                    report.offline = true;
                    report.offline_reason = Some(reason);
                    return Ok(report);
                }
                Err(e) => return Err(e),
            }
        }
        Err(Error::PushRejected(self.config.max_attempts))
    }

    /// [`SyncEngine::sync`] for a folder remote: fetch every device's ref
    /// that has fully arrived, merge them all into the local branch, and
    /// publish the result as this device's ref. Nobody else writes that
    /// ref, so publishing is never rejected.
    fn sync_device_refs(&self, device_id: &str, mut report: SyncReport) -> Result<SyncReport> {
        let own = format!("{DEVICE_REFS}{device_id}");
        for _ in 0..self.config.max_attempts {
            let local = self
                .head()?
                .ok_or_else(|| Error::InvalidState("the local branch has no commits".into()))?;
            report.incomplete_devices.clear();
            if let Err(reason) = prepare_folder_remote(&self.folder_path()?) {
                report.offline = true;
                report.offline_reason = Some(reason);
                return Ok(report);
            }
            let tips = match self.fetch_device_refs(&mut report) {
                Ok(tips) => tips,
                Err(Error::Network(reason)) => {
                    report.offline = true;
                    report.offline_reason = Some(reason);
                    return Ok(report);
                }
                Err(e) => return Err(e),
            };
            let published = tips
                .iter()
                .find(|(name, _)| *name == own)
                .map(|(_, oid)| oid.clone());

            let mut target = local.clone();
            let mut conflicts = Vec::new();
            let mut merged = false;
            for (_, tip) in &tips {
                if self.git.is_ancestor(&self.root, tip, &target)? {
                    continue;
                }
                self.check_format(tip)?;
                if self.git.is_ancestor(&self.root, &target, tip)? {
                    target = tip.clone();
                    continue;
                }
                let outcome =
                    merge::merge_commits(self.git.as_ref(), &self.root, &target, tip, &self.writer())?;
                target = self.commit(
                    &outcome.tree,
                    &[target.clone(), tip.clone()],
                    &merge_message(&outcome.conflicts),
                )?;
                conflicts.extend(outcome.conflicts);
                merged = true;
            }
            if target != local {
                match self.move_to(&local, &target) {
                    Ok(()) if merged => {
                        report.merged = true;
                        report.conflicts.extend(conflicts);
                    }
                    Ok(()) => report.fast_forwarded = true,
                    Err(Error::WorkingTreeChanged(_)) => {
                        report.committed |= self.commit_locked("Save changes")?.is_some();
                        continue;
                    }
                    Err(e) => return Err(e),
                }
            }
            if published.as_ref() == Some(&target) {
                return Ok(report);
            }
            let folder = self.folder_path()?;
            return match self
                .git
                .publish_to_folder(&self.root, &folder, &target, published.as_ref(), &own)
            {
                Ok(()) => {
                    report.pushed = true;
                    Ok(report)
                }
                Err(Error::Network(reason)) => {
                    report.offline = true;
                    report.offline_reason = Some(reason);
                    Ok(report)
                }
                Err(e) => Err(e),
            };
        }
        Err(Error::PushRejected(self.config.max_attempts))
    }

    /// Every device ref in the folder remote whose objects have all
    /// arrived, fetched, by name. The others go in
    /// [`SyncReport::incomplete_devices`].
    pub(super) fn fetch_device_refs(&self, report: &mut SyncReport) -> Result<Vec<(String, Oid)>> {
        let refs = self
            .git
            .remote_refs(&self.root, &self.config.remote, DEVICE_REFS)?;
        let mut tips = Vec::new();
        for (name, oid) in refs {
            let device = name.trim_start_matches(DEVICE_REFS).to_string();
            if self
                .git
                .resolve(&self.root, &format!("{oid}^{{commit}}"))?
                .is_some()
            {
                tips.push((name, oid));
                continue;
            }
            let branch = name.trim_start_matches("refs/heads/");
            match self.git.fetch(&self.root, &self.config.remote, branch) {
                Ok(Some(fetched)) => tips.push((name, fetched)),
                // Its ref arrived before its objects, or it vanished.
                Ok(None) | Err(Error::Network(_)) => report.incomplete_devices.push(device),
                Err(e) => return Err(e),
            }
        }
        Ok(tips)
    }
}

fn merge_message(conflicts: &[ResolvedConflict]) -> String {
    let mut message = String::from("Merge changes from other devices\n");
    if !conflicts.is_empty() {
        message.push_str("\nAutomatically resolved:\n");
        for c in conflicts {
            message.push_str(&format!("- {}: {}\n", c.path, c.resolution));
        }
    }
    message
}
