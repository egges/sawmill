//! A symlink in a workspace's history never becomes one on a device: git
//! writes it as a plain file, so nothing the app writes into a workspace
//! can be led outside it.
#![cfg(unix)]

mod common;

use std::path::Path;

use common::Net;

fn git(dir: &Path, args: &[&str]) {
    let out = common::git_command()
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "t")
        .env("GIT_AUTHOR_EMAIL", "t@t")
        .env("GIT_COMMITTER_NAME", "t")
        .env("GIT_COMMITTER_EMAIL", "t@t")
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn a_symlink_from_the_remote_arrives_as_a_plain_file() {
    let net = Net::new();
    let a = net.device("a");
    a.ws.create_page("Notes", None).unwrap();
    a.sync();

    // Someone else pushes a folder that is a symlink to outside the workspace.
    let outside = tempfile::tempdir().unwrap();
    let clone = tempfile::tempdir().unwrap();
    git(clone.path(), &["clone", "-q", &net.url(), "."]);
    std::fs::create_dir_all(clone.path().join("agents/x")).unwrap();
    std::os::unix::fs::symlink(outside.path(), clone.path().join("agents/x/skills")).unwrap();
    git(clone.path(), &["add", "-A"]);
    git(clone.path(), &["commit", "-q", "-m", "link"]);
    git(clone.path(), &["push", "-q", "origin", "HEAD:refs/heads/main"]);

    a.sync();
    let b = net.device("b");
    for device in [&a, &b] {
        let link = device.root().join("agents/x/skills");
        let kind = std::fs::symlink_metadata(&link).unwrap().file_type();
        assert!(kind.is_file(), "{} is {kind:?}", link.display());
    }
}
