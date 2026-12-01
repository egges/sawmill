use super::device::{computer_name, new_device_id};
use super::*;
use crate::worker::SyncStatus;
use docsync::RemoteLayout;

struct NoEvents;
impl Events for NoEvents {
    fn status(&self, _: &SyncStatus) {}
    fn workspace_changed(&self) {}
}

#[test]
fn creates_a_workspace_in_an_empty_folder_and_reopens_it() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Notes");
    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert_eq!(session.info().name, "Notes");
    let page = Workspace::new(session.engine.root())
        .create_page("Hello", None)
        .unwrap();
    drop(session);

    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert!(Workspace::new(session.engine.root()).page_exists(&page));
}

#[test]
fn renaming_the_device_names_its_next_edits() {
    let dir = tempfile::tempdir().unwrap();
    let mut session = Session::open_or_create(&dir.path().join("Notes"), NoEvents).unwrap();
    let computer = computer_name();

    // One line with single spaces; this is the only test that renames.
    let kept = set_device_name(Some("  Arjan's \n  Mac "));
    assert_eq!(kept.as_deref(), Some("Arjan's Mac"));
    session.device_renamed();
    assert_eq!(session.info().device, "Arjan's Mac");
    assert_eq!(session.engine.writer().device.as_deref(), Some("Arjan's Mac"));
    // Renaming keeps the id that tells this device apart.
    assert_eq!(session.engine.writer().device_id.as_deref(), Some("tests"));
    assert_eq!(session.info().device_id, "tests");

    // No name, or the computer's own, goes back to following the computer.
    for name in ["  ", computer.as_str()] {
        set_device_name(Some("Other"));
        assert_eq!(set_device_name(Some(name)), None);
        session.device_renamed();
        assert_eq!(session.info().device, computer);
    }
}

#[test]
fn the_name_is_stored_in_the_workspace_not_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Notes");
    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert_eq!(Workspace::new(&root).name().as_deref(), Some("Notes"));
    assert_eq!(session.rename(" Team Notes ").unwrap().name, "Team Notes");
    assert!(session.rename("  ").is_err());
    drop(session);
    assert!(root.is_dir(), "the folder keeps its name");

    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert_eq!(session.info().name, "Team Notes");
    // A rename from another device shows up without reopening.
    Workspace::new(&root).set_name("Synced name").unwrap();
    assert_eq!(session.info().name, "Synced name");
}

#[test]
fn workspaces_without_a_stored_name_use_the_folder_name() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Old workspace");
    drop(Session::open_or_create(&root, NoEvents).unwrap());
    fs::write(root.join(layout::WORKSPACE_FILE), "{\n  \"format\": 1\n}\n").unwrap();
    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert_eq!(session.info().name, "Old workspace");
}

/// Says which pages it was asked to show.
struct Showing(std::sync::mpsc::Sender<String>);
impl Events for Showing {
    fn status(&self, _: &SyncStatus) {}
    fn workspace_changed(&self) {}
    fn page_shower(&self) -> Box<dyn Fn(&str) + Send> {
        let shown = self.0.clone();
        Box::new(move |page| drop(shown.send(page.to_string())))
    }
}

#[test]
fn an_open_workspace_shows_the_page_an_agent_asks_for() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Notes");
    let (shown, was_shown) = std::sync::mpsc::channel();
    let _session = Session::open_or_create(&root, Showing(shown)).unwrap();
    // As the MCP server does, from its own process (see show.rs).
    assert!(show::ask(&root, "roadmap00001"));
    assert_eq!(was_shown.try_recv().unwrap(), "roadmap00001");
    // (With nobody watching, the page isn't shown: show.rs tests that.
    // Not here by closing the workspace: on Linux its watcher goes on
    // for a moment after it's dropped.)
}

#[test]
fn refuses_folders_that_are_not_workspaces() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("thesis.docx"), b"").unwrap();
    let err = Session::open_or_create(dir.path(), NoEvents).err().unwrap();
    assert!(err.contains("isn't empty"), "{err}");

    let repo = tempfile::tempdir().unwrap();
    fs::create_dir(repo.path().join(".git")).unwrap();
    let err = Session::open_or_create(repo.path(), NoEvents).err().unwrap();
    assert!(err.contains("not a workspace"), "{err}");
}

#[test]
fn a_docsync_folder_syncs_with_one_ref_per_device() {
    let dir = tempfile::tempdir().unwrap();
    let remote = dir.path().join("Dropbox").join("Notes.docsync");
    fs::create_dir_all(remote.parent().unwrap()).unwrap();
    let git = crate::git::find_git().unwrap();
    SyncEngine::create_folder_remote(&git, &remote).unwrap();

    let root = dir.path().join("Notes");
    let mut session = Session::open_or_create(&root, NoEvents).unwrap();
    session.set_remote(Some(remote.display().to_string())).unwrap();
    let RemoteLayout::DeviceRefs { device_id } = session.engine.remote_layout() else {
        panic!("expected device refs");
    };
    // The worker syncs at once too; either way it has published after this.
    session.engine.sync().unwrap();
    assert!(remote.join("refs/heads/devices").join(&device_id).is_file());
    drop(session);

    // The id is kept, so reopening publishes to the same ref.
    let session = Session::open_or_create(&root, NoEvents).unwrap();
    assert_eq!(
        session.engine.remote_layout(),
        RemoteLayout::DeviceRefs { device_id }
    );
}

#[test]
fn a_copied_workspace_folder_gets_its_own_device_ref() {
    let dir = tempfile::tempdir().unwrap();
    let remote = dir.path().join("Dropbox").join("Notes.docsync");
    fs::create_dir_all(remote.parent().unwrap()).unwrap();
    let git = crate::git::find_git().unwrap();
    SyncEngine::create_folder_remote(&git, &remote).unwrap();
    let root = dir.path().join("Notes");
    let mut session = Session::open_or_create(&root, NoEvents).unwrap();
    session.set_remote(Some(remote.display().to_string())).unwrap();
    let original = session.engine.remote_layout();
    drop(session);

    // Copied in Finder, or restored from a backup: app.json comes along.
    let copy = dir.path().join("Notes copy");
    let status = std::process::Command::new("cp")
        .arg("-R")
        .arg(&root)
        .arg(&copy)
        .status()
        .unwrap();
    assert!(status.success());
    let session = Session::open_or_create(&copy, NoEvents).unwrap();
    let RemoteLayout::DeviceRefs { device_id } = session.engine.remote_layout() else {
        panic!("expected device refs");
    };
    assert_ne!(session.engine.remote_layout(), original);
    // And it keeps that one from now on.
    drop(session);
    let session = Session::open_or_create(&copy, NoEvents).unwrap();
    assert_eq!(
        session.engine.remote_layout(),
        RemoteLayout::DeviceRefs { device_id }
    );
}

#[test]
fn switching_where_it_syncs_takes_the_history_along() {
    let dir = tempfile::tempdir().unwrap();
    let git = crate::git::find_git().unwrap();
    let count = |git_dir: &Path, rev: &str| {
        let out = std::process::Command::new("git")
            .arg("--git-dir")
            .arg(git_dir)
            .args(["rev-list", "--count", rev])
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    };

    let root = dir.path().join("Notes");
    let mut session = Session::open_or_create(&root, NoEvents).unwrap();
    for n in 0..3 {
        fs::write(root.join(format!("note-{n}.txt")), "hello").unwrap();
        session.engine.commit_local(&format!("Edit {n}")).unwrap();
    }

    // A folder remote first.
    let first = dir.path().join("Dropbox").join("Notes.docsync");
    fs::create_dir_all(first.parent().unwrap()).unwrap();
    SyncEngine::create_folder_remote(&git, &first).unwrap();
    session.set_remote(Some(first.display().to_string())).unwrap();
    // The worker syncs at once too; either way it has synced after this.
    session.engine.sync().unwrap();

    // Then a git server: the whole history goes there.
    let server = dir.path().join("server.git");
    let status = std::process::Command::new("git")
        .args(["init", "--bare", "-q", "-b", "main"])
        .arg(&server)
        .status()
        .unwrap();
    assert!(status.success());
    session.set_remote(Some(server.display().to_string())).unwrap();
    assert_eq!(session.engine.remote_layout(), RemoteLayout::SharedBranch);
    session.engine.sync().unwrap();
    // Everything, plus the note saying where it's kept now.
    let local = count(&root.join(".git"), "HEAD");
    assert_eq!(count(&server, "main"), local);

    // And back to a new folder remote, under the same device ref.
    let second = dir.path().join("OneDrive").join("Notes.docsync");
    fs::create_dir_all(second.parent().unwrap()).unwrap();
    SyncEngine::create_folder_remote(&git, &second).unwrap();
    session.set_remote(Some(second.display().to_string())).unwrap();
    let RemoteLayout::DeviceRefs { device_id } = session.engine.remote_layout() else {
        panic!("expected device refs");
    };
    session.engine.sync().unwrap();
    let local = count(&root.join(".git"), "HEAD");
    assert_eq!(count(&second, &format!("refs/heads/devices/{device_id}")), local);
}

#[test]
fn other_devices_follow_when_the_workspace_moves() {
    let dir = tempfile::tempdir().unwrap();
    let git = crate::git::find_git().unwrap();
    let folder_remote = |name: &str| {
        let remote = dir.path().join(name).join("Notes.docsync");
        fs::create_dir_all(remote.parent().unwrap()).unwrap();
        SyncEngine::create_folder_remote(&git, &remote).unwrap();
        remote.display().to_string()
    };
    let first = folder_remote("Dropbox");
    let mut a = Session::open_or_create(&dir.path().join("a"), NoEvents).unwrap();
    a.set_remote(Some(first.clone())).unwrap();
    a.engine.sync().unwrap();
    let mut b = Session::clone_remote(&first, &dir.path().join("b"), NoEvents).unwrap();
    b.engine.sync().unwrap();
    assert_eq!(b.follow_move(), Ok(false), "already where the note says");

    // a moves it; the note reaches b through the old folder.
    let second = folder_remote("OneDrive");
    a.set_remote(Some(second.clone())).unwrap();
    b.engine.sync().unwrap();
    assert!(Workspace::new(b.engine.root()).kept_in().is_some());
    // a's worker may not have published there yet; once it has, b follows.
    a.engine.sync().unwrap();
    assert_eq!(b.follow_move(), Ok(true));
    assert_eq!(b.info().remote.as_deref(), Some(second.as_str()));
    assert!(b.info().moved_to.is_none());
    assert!(matches!(
        b.engine.remote_layout(),
        RemoteLayout::DeviceRefs { .. }
    ));
    assert_eq!(b.follow_move(), Ok(false), "only once");

    // Edits now go through the new folder.
    let page = Workspace::new(b.engine.root())
        .create_page("From b", None)
        .unwrap();
    b.engine.sync().unwrap();
    a.engine.sync().unwrap();
    assert!(Workspace::new(a.engine.root()).page_exists(&page));

    // A place b can't reach (a drive that isn't connected here): b says
    // so, and keeps syncing where it is.
    let third = folder_remote("USB");
    a.set_remote(Some(third.clone())).unwrap();
    a.engine.sync().unwrap();
    b.engine.sync().unwrap();
    fs::rename(dir.path().join("USB"), dir.path().join("USB unplugged")).unwrap();
    assert_eq!(b.follow_move(), Ok(true));
    let moved_to = b.info().moved_to.unwrap();
    assert!(moved_to.folder);
    assert!(moved_to.label.ends_with("USB"), "{}", moved_to.label);
    assert_eq!(b.info().remote.as_deref(), Some(second.as_str()));
    assert_eq!(b.follow_move(), Ok(false), "nothing new to say");

    // Plugged in again: b follows.
    fs::rename(dir.path().join("USB unplugged"), dir.path().join("USB")).unwrap();
    assert_eq!(b.follow_move(), Ok(true));
    assert_eq!(b.info().remote.as_deref(), Some(third.as_str()));
    assert!(b.info().moved_to.is_none());
}

/// The move-and-follow scenario against this device's real Dropbox
/// and OneDrive folders, as two copies of one workspace. It creates
/// "Move test …" folders there and removes them afterwards. Run with
/// `cargo test --lib real_cloud -- --ignored --nocapture`.
#[test]
#[ignore = "uses the real Dropbox and OneDrive folders"]
fn real_cloud_folders_follow_a_move() {
    struct Cleanup(Vec<PathBuf>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            // Deleting a folder Dropbox is still uploading makes it put
            // the folder back: let it finish first.
            std::thread::sleep(std::time::Duration::from_secs(15));
            for path in &self.0 {
                let _ = fs::remove_dir_all(path);
            }
        }
    }
    let clouds = cloud::detect();
    let find = |service: &str| {
        clouds
            .iter()
            .find(|c| c.name.starts_with(service))
            .unwrap_or_else(|| panic!("no {service} folder on this device"))
            .clone()
    };
    let (dropbox, onedrive) = (find("Dropbox"), find("OneDrive"));
    let git = crate::git::find_git().unwrap();
    let name = format!("Move test {}", &new_device_id()[..]);
    let home = PathBuf::from(std::env::var_os("HOME").unwrap());
    let drive = home.join("Desktop").join(format!("{name} drive"));
    let unplugged = home.join("Desktop").join(format!("{name} drive off"));
    let first = cloud::new_remote_path(&dropbox.path, &name);
    let second = cloud::new_remote_path(&onedrive.path, &name);
    let third = drive.join(format!("{name}.docsync"));
    let _cleanup = Cleanup(vec![
        first.clone(),
        second.clone(),
        drive.clone(),
        unplugged.clone(),
    ]);
    fs::create_dir_all(&drive).unwrap();
    for remote in [&first, &second, &third] {
        SyncEngine::create_folder_remote(&git, remote).unwrap();
    }
    let dir = tempfile::tempdir().unwrap();
    let path = |p: &Path| p.display().to_string();
    let kept_in = |s: &Session| Workspace::new(s.engine.root()).kept_in().unwrap_or_default();

    eprintln!("1. Copy A syncs through {}", path(&first));
    let mut a = Session::open_or_create(&dir.path().join("a"), NoEvents).unwrap();
    a.set_remote(Some(path(&first))).unwrap();
    a.engine.sync().unwrap();
    eprintln!("   note: {}", kept_in(&a));
    let mut b = Session::clone_remote(&path(&first), &dir.path().join("b"), NoEvents).unwrap();
    b.engine.sync().unwrap();
    eprintln!("   copy B joined; follows? {:?}", b.follow_move());

    eprintln!("2. Copy B moves it to {}", path(&second));
    b.set_remote(Some(path(&second))).unwrap();
    b.engine.sync().unwrap();
    a.engine.sync().unwrap();
    eprintln!("   copy A got the note: {}", kept_in(&a));
    assert_eq!(a.follow_move(), Ok(true));
    eprintln!(
        "   copy A now kept in {:?} ({:?})",
        a.info().kept_in,
        a.info().remote
    );
    assert_eq!(a.info().remote.as_deref(), Some(path(&second).as_str()));

    let page = Workspace::new(a.engine.root())
        .create_page("Written by A", None)
        .unwrap();
    a.engine.sync().unwrap();
    b.engine.sync().unwrap();
    eprintln!(
        "   a page from A reached B: {}",
        Workspace::new(b.engine.root()).page_exists(&page)
    );
    assert!(Workspace::new(b.engine.root()).page_exists(&page));

    eprintln!("3. Copy B moves it to {}, which is then unplugged", path(&third));
    b.set_remote(Some(path(&third))).unwrap();
    b.engine.sync().unwrap();
    a.engine.sync().unwrap();
    fs::rename(&drive, &unplugged).unwrap();
    assert_eq!(a.follow_move(), Ok(true));
    eprintln!("   copy A says: moved to {:?}", a.info().moved_to);
    eprintln!("   and keeps syncing through {:?}", a.info().kept_in);
    assert!(a.info().moved_to.is_some());
    assert_eq!(a.info().remote.as_deref(), Some(path(&second).as_str()));
    fs::rename(&unplugged, &drive).unwrap();
    assert_eq!(a.follow_move(), Ok(true));
    eprintln!(
        "   plugged in again: copy A kept in {:?}, notice {:?}",
        a.info().kept_in,
        a.info().moved_to
    );
    assert_eq!(a.info().remote.as_deref(), Some(path(&third).as_str()));

    eprintln!("4. Copy B stops syncing (On this device): A stays put");
    b.set_remote(None).unwrap();
    a.engine.sync().unwrap();
    assert_eq!(a.follow_move(), Ok(false));
    assert_eq!(a.info().remote.as_deref(), Some(path(&third).as_str()));
    eprintln!("   copy A still kept in {:?}", a.info().kept_in);
    drop((a, b));
    eprintln!("Done; removing the test folders");
}

#[test]
fn moving_to_a_different_workspaces_folder_leaves_no_note() {
    let dir = tempfile::tempdir().unwrap();
    let git = crate::git::find_git().unwrap();
    let theirs = dir.path().join("Dropbox").join("Theirs.docsync");
    fs::create_dir_all(theirs.parent().unwrap()).unwrap();
    SyncEngine::create_folder_remote(&git, &theirs).unwrap();
    let mut other = Session::open_or_create(&dir.path().join("other"), NoEvents).unwrap();
    other.set_remote(Some(theirs.display().to_string())).unwrap();
    other.engine.sync().unwrap();

    let mut ours = Session::open_or_create(&dir.path().join("ours"), NoEvents).unwrap();
    ours.engine.commit_local("Start").unwrap();
    let err = ours.set_remote(Some(theirs.display().to_string())).unwrap_err();
    assert!(err.contains("different workspace"), "{err}");
    assert_eq!(Workspace::new(ours.engine.root()).kept_in(), None);
    assert_eq!(ours.info().remote, None);
}

#[test]
fn remembers_the_remote_per_device() {
    let dir = tempfile::tempdir().unwrap();
    let mut session = Session::open_or_create(dir.path(), NoEvents).unwrap();
    // A remote that doesn't exist: syncs fail at once, as when offline.
    let elsewhere = tempfile::tempdir().unwrap();
    let remote = elsewhere.path().join("missing.git").display().to_string();
    session.set_remote(Some(format!(" {remote} "))).unwrap();
    drop(session);
    let mut session = Session::open_or_create(dir.path(), NoEvents).unwrap();
    assert_eq!(session.info().remote.as_deref(), Some(remote.as_str()));
    session.set_remote(Some("  ".into())).unwrap();
    assert_eq!(session.info().remote, None);
    // Device settings are never synced.
    assert!(
        fs::read_to_string(dir.path().join(".gitignore"))
            .unwrap()
            .contains(".docsync/")
    );
}
