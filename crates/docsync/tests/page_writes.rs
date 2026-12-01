//! Writing pages from the editor while sync changes them underneath, and
//! resolving the conflict blocks that leaves.

mod common;

use common::{Net, assert_valid, settle};
use docsync::conflicts::{ResolveError, find_conflicts};
use docsync::{Error, OTHER_CHANGES_LABEL, PageWrite};

#[test]
fn writes_as_given_when_the_page_did_not_change_on_disk() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Notes", None).unwrap();
    a.ws.write_body(&page, "one\n").unwrap();

    let write = a.engine.write_page_body(&page, "one\n", "one\ntwo\n").unwrap();
    assert_eq!(write, PageWrite::Written);
    assert_eq!(a.ws.read_body(&page).unwrap(), "one\ntwo\n");
}

#[test]
fn merges_with_what_sync_pulled_in_meanwhile() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Notes", None).unwrap();
    a.ws.write_body(&page, "first\n\nmiddle\n\nlast\n").unwrap();
    a.sync();
    let b = net.device("desktop");

    // The laptop's editor opened the page, then sync pulled the desktop's edit.
    let base = a.ws.read_body(&page).unwrap();
    b.ws.write_body(&page, "first\n\nmiddle\n\nlast, from the desktop\n")
        .unwrap();
    b.sync();
    a.sync();

    let write = a
        .engine
        .write_page_body(&page, &base, "first, from the laptop\n\nmiddle\n\nlast\n")
        .unwrap();
    let merged = "first, from the laptop\n\nmiddle\n\nlast, from the desktop\n";
    assert_eq!(
        write,
        PageWrite::Merged {
            body: merged.into(),
            conflicts: 0
        }
    );
    assert_eq!(a.ws.read_body(&page).unwrap(), merged);
    settle(&[&a, &b]);
}

#[test]
fn overlapping_edits_become_a_conflict_block_that_both_devices_can_resolve() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Notes", None).unwrap();
    a.ws.write_body(&page, "intro\n\nthe plan\n\noutro\n").unwrap();
    a.sync();
    let b = net.device("desktop");

    let base = a.ws.read_body(&page).unwrap();
    // An AI agent rewrote the same line on disk while the user was typing.
    a.ws.write_body(&page, "intro\n\nthe agent's plan\n\noutro\n")
        .unwrap();
    let write = a
        .engine
        .write_page_body(&page, &base, "intro\n\nthe user's plan\n\noutro\n")
        .unwrap();
    let PageWrite::Merged { body, conflicts: 1 } = write else {
        panic!("expected one conflict, got {write:?}");
    };
    let blocks = find_conflicts(&body);
    assert_eq!(blocks.len(), 1);
    let labels: Vec<_> = blocks[0].versions.iter().map(|v| v.label.to_string()).collect();
    assert_eq!(labels, ["laptop", OTHER_CHANGES_LABEL]);
    assert_eq!(blocks[0].versions[0].label.device(), Some("laptop"));
    assert_valid(&a);

    // The block syncs like any other text, and the desktop resolves it.
    settle(&[&a, &b]);
    let resolved = b.engine.resolve_page_conflict(&page, 0, 1).unwrap();
    assert_eq!(resolved, "intro\n\nthe agent's plan\n\noutro\n");
    settle(&[&a, &b]);
    assert_eq!(a.ws.read_body(&page).unwrap(), resolved);

    // Resolving again finds nothing to resolve.
    assert!(matches!(
        a.engine.resolve_page_conflict(&page, 0, 0),
        Err(Error::Resolve(ResolveError::NoSuchBlock { index: 0, count: 0 }))
    ));
}

#[test]
fn does_not_recreate_a_page_that_sync_deleted() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Doomed", None).unwrap();
    a.ws.write_body(&page, "text\n").unwrap();
    a.sync();
    let b = net.device("desktop");
    b.ws.delete_page(&page).unwrap();
    b.sync();
    a.sync();

    assert!(!a.ws.page_exists(&page));
    let write = a
        .engine
        .write_page_body(&page, "text\n", "text, edited\n")
        .unwrap();
    assert_eq!(write, PageWrite::PageGone);
    assert!(!a.root().join("pages").join(&page).join("page.md").exists());
}

#[test]
fn a_database_row_is_a_page_of_its_own() {
    let net = Net::new();
    let a = net.device("laptop");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row = a.ws.add_row(&db, Default::default()).unwrap();
    assert!(a.ws.page_exists(&row));
    assert_eq!(a.ws.find_row(&row).as_deref(), Some(db.as_str()));
    assert_eq!(a.ws.read_body(&row).unwrap(), "");

    let write = a.engine.write_page_body(&row, "", "Notes on the task\n").unwrap();
    assert_eq!(write, PageWrite::Written);
    let path = a.root().join(format!("pages/{row}/page.md"));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "Notes on the task\n");
    assert_eq!(a.ws.list_rows(&db).unwrap(), [row.as_str()]);

    a.ws.set_page_display(&row, "width", Some("full".into())).unwrap();
    assert_eq!(a.ws.read_page_meta(&row).unwrap()["display"]["width"], "full");

    a.ws.delete_row(&db, &row).unwrap();
    assert!(!path.exists() && !a.ws.page_exists(&row));
    assert_eq!(
        a.engine.write_page_body(&row, "", "x\n").unwrap(),
        PageWrite::PageGone
    );
}

#[test]
fn deleting_a_database_deletes_its_rows() {
    let net = Net::new();
    let a = net.device("laptop");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row = a.ws.add_row(&db, Default::default()).unwrap();
    let page = a.ws.create_page("Unrelated", None).unwrap();
    a.ws.delete_database(&db).unwrap();
    assert!(!a.ws.page_exists(&row));
    assert!(a.ws.page_exists(&page));
}

#[test]
fn row_bodies_edited_on_two_devices_merge() {
    let net = Net::new();
    let a = net.device("laptop");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row = a.ws.add_row(&db, Default::default()).unwrap();
    a.ws.write_body(&row, "first\n\nmiddle\n\nlast\n").unwrap();
    a.sync();
    let b = net.device("desktop");
    a.ws.write_body(&row, "first, from the laptop\n\nmiddle\n\nlast\n")
        .unwrap();
    b.ws.write_body(&row, "first\n\nmiddle\n\nlast, from the desktop\n")
        .unwrap();
    a.sync();
    assert!(b.sync().conflicts.is_empty());
    settle(&[&a, &b]);
    assert_eq!(
        a.ws.read_body(&row).unwrap(),
        "first, from the laptop\n\nmiddle\n\nlast, from the desktop\n"
    );
    assert_valid(&a);
}

#[test]
fn pasted_images_go_into_the_page_assets_and_sync() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Notes", None).unwrap();

    let first = a.engine.add_page_asset(&page, "image.png", b"one").unwrap();
    let second = a.engine.add_page_asset(&page, "image.png", b"two").unwrap();
    let spaced = a
        .engine
        .add_page_asset(&page, "../My photo (1).jpg", b"three")
        .unwrap();
    assert_eq!(first, "assets/image.png");
    assert_eq!(second, "assets/image-2.png");
    assert_eq!(spaced, "assets/My%20photo%20%281%29.jpg");
    let dir = a.ws.page_assets_dir(&page);
    assert_eq!(std::fs::read(dir.join("image-2.png")).unwrap(), b"two");
    assert_eq!(std::fs::read(dir.join("My photo (1).jpg")).unwrap(), b"three");
    assert!(a.engine.add_page_asset("missing", "image.png", b"x").is_err());

    a.ws.write_body(&page, &format!("![]({first})\n")).unwrap();
    a.sync();
    let b = net.device("desktop");
    assert_eq!(
        std::fs::read(b.ws.page_assets_dir(&page).join("image.png")).unwrap(),
        b"one"
    );
}

#[test]
fn files_a_page_no_longer_links_to_are_removed_and_the_removal_syncs() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Notes", None).unwrap();
    let add = |name: &str| a.engine.add_page_asset(&page, name, b"x").unwrap();
    let (kept, spaced, icon) = (add("kept.png"), add("My photo (1).jpg"), add("icon.png"));
    for name in [
        "in brackets.png",
        "gone.png",
        "gone too.pdf",
        "kept.conflict-desktop-abc123.png",
        "shared.png",
    ] {
        add(name);
    }
    let other = a.ws.create_page("Other", None).unwrap();
    a.ws.write_body(&other, &format!("![](../{page}/assets/shared.png)\n"))
        .unwrap();
    a.ws.write_body(
        &page,
        &format!("![]({kept})\n\n![Caption|200]({spaced})\n\n[file](<assets/in brackets.png>)\n"),
    )
    .unwrap();
    a.ws.set_page_icon(&page, Some(&icon)).unwrap();
    a.sync();
    let b = net.device("desktop");

    let removed = a.engine.remove_unused_page_assets(&page).unwrap();
    assert_eq!(removed, ["gone too.pdf", "gone.png"]);
    let dir = a.ws.page_assets_dir(&page);
    let mut left: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(
        left,
        [
            "My photo (1).jpg",
            "icon.png",
            "in brackets.png",
            "kept.conflict-desktop-abc123.png",
            "kept.png",
            "shared.png"
        ]
    );
    a.sync();
    b.sync();
    assert!(!b.ws.page_assets_dir(&page).join("gone.png").exists());
    assert!(b.ws.page_assets_dir(&page).join("kept.png").exists());

    // With nothing linked any more, the folder goes too.
    a.ws.write_body(&page, "No images.\n").unwrap();
    a.ws.set_page_icon(&page, None).unwrap();
    a.ws.write_body(&other, "").unwrap();
    std::fs::remove_file(dir.join("kept.conflict-desktop-abc123.png")).unwrap();
    assert_eq!(a.engine.remove_unused_page_assets(&page).unwrap().len(), 5);
    assert!(!dir.exists());
    assert!(a.engine.remove_unused_page_assets(&page).unwrap().is_empty());
    assert!(a.engine.remove_unused_page_assets("missing").unwrap().is_empty());
}

#[test]
fn a_skill_edited_by_hand_merges_with_the_agents_own_change() {
    use docsync::agent::Skill;
    let net = Net::new();
    let a = net.device("laptop");
    let agent = a.ws.create_agent("Email", "").unwrap();
    let skill = Skill {
        id: "reply".into(),
        title: "Reply".into(),
        description: "Answers an email.".into(),
        instructions: "Read it.\n\nWrite back.\n\nSign off.\n".into(),
    };
    a.ws.write_skill(&agent, &skill).unwrap();
    let base = a.ws.read_skill(&agent, "reply").unwrap().instructions;
    assert_eq!(base, skill.instructions);

    // Meanwhile the agent changed its last step.
    let mut changed = skill.clone();
    changed.instructions = "Read it.\n\nWrite back.\n\nSign off as Anna.\n".into();
    a.ws.write_skill(&agent, &changed).unwrap();

    let write = a
        .engine
        .write_skill_instructions(
            &agent,
            "reply",
            &base,
            "Read it twice.\n\nWrite back.\n\nSign off.\n",
        )
        .unwrap();
    let merged = "Read it twice.\n\nWrite back.\n\nSign off as Anna.\n";
    assert_eq!(
        write,
        PageWrite::Merged {
            body: merged.into(),
            conflicts: 0
        }
    );
    let now = a.ws.read_skill(&agent, "reply").unwrap();
    assert_eq!(now.instructions, merged);
    assert_eq!(
        (now.title.as_str(), now.description.as_str()),
        ("Reply", "Answers an email.")
    );

    assert_eq!(
        a.engine
            .write_skill_instructions(&agent, "gone", "", "x")
            .unwrap(),
        PageWrite::PageGone
    );
}

#[test]
fn notes_edited_by_hand_are_written_as_they_are() {
    let net = Net::new();
    let a = net.device("laptop");
    let agent = a.ws.create_agent("Email", "").unwrap();
    a.ws.add_note(&agent, "Keep it short.").unwrap();
    let base = a.ws.read_notes(&agent).unwrap();
    let body = "- Keep it short.\n- British spelling.\n";
    assert_eq!(
        a.engine.write_agent_notes(&agent, &base, body).unwrap(),
        PageWrite::Written
    );
    assert_eq!(a.ws.read_notes(&agent).unwrap(), body);
    assert_eq!(
        a.engine.write_agent_notes("nobody", "", body).unwrap(),
        PageWrite::PageGone
    );
}
