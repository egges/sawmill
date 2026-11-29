//! An AI agent changing the workspace beside the app, through
//! [`SyncEngine::edit`]: its changes are committed in its name, and only
//! its changes.

mod common;

use std::sync::Arc;

use common::{Device, Net, assert_valid, git_command, real_git, settle};
use docsync::conflicts::find_conflicts;
use docsync::{Error, PageWrite, Person, SyncConfig, SyncEngine, layout};

/// A second engine on `device`'s folder whose person is an agent, as the
/// MCP server opens one beside the app.
fn agent_on(net: &Net, device: &Device) -> SyncEngine {
    let engine = SyncEngine::open(
        Arc::new(real_git()),
        device.root(),
        SyncConfig::new(device.name.as_str()),
        net.clock.clone(),
    )
    .unwrap();
    engine.set_person(Some(Person::agent("Claude Code")));
    engine
}

/// Each commit that changed `path`, newest first: "author <email>".
fn authors_of(device: &Device, path: &str) -> Vec<String> {
    let out = git_command()
        .current_dir(device.root())
        .args(["log", "--no-merges", "--format=%an <%ae>", "--", path])
        .output()
        .unwrap();
    String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(str::to_string)
        .collect()
}

#[test]
fn an_agents_edit_is_committed_in_its_name() {
    let net = Net::new();
    let a = net.device("laptop");
    let agent = agent_on(&net, &a);

    let page = agent
        .edit("Create a page", |edit| {
            edit.workspace().create_page("From the agent", None)
        })
        .unwrap();

    let meta = format!("pages/{page}/meta.json");
    assert_eq!(
        authors_of(&a, &meta),
        ["Claude Code <claude-code@agents.invalid>"]
    );
    assert!(!layout::is_device_email(&layout::agent_email("Claude Code")));
    // Nothing is left for the app to commit as the person's.
    let head = a.head();
    a.commit();
    assert_eq!(a.head(), head);
    assert_valid(&a);
}

#[test]
fn edits_a_person_made_meanwhile_stay_theirs() {
    let net = Net::new();
    let a = net.device("laptop");
    let mine = a.ws.create_page("Mine", None).unwrap();
    let shared = a.ws.create_page("Shared", None).unwrap();
    a.ws.write_body(&shared, "one\n").unwrap();
    a.commit();
    let agent = agent_on(&net, &a);

    // The person types in two pages; the app hasn't committed yet.
    a.ws.write_body(&mine, "typed by the person\n").unwrap();
    a.ws.write_body(&shared, "one\ntwo\n").unwrap();
    let theirs = agent
        .edit("Add a page and a line", |edit| {
            let ws = edit.workspace();
            let body = ws.read_body(&shared)?;
            ws.write_body(&shared, &format!("{body}three\n"))?;
            ws.create_page("Theirs", None)
        })
        .unwrap();

    let agent_name = "Claude Code <claude-code@agents.invalid>";
    assert_eq!(authors_of(&a, &format!("pages/{theirs}/meta.json")), [agent_name]);
    // A file both changed goes with the agent's commit, as it is on disk.
    assert_eq!(authors_of(&a, &format!("pages/{shared}/page.md"))[0], agent_name);
    // The person's other page isn't in it: the app commits that as theirs.
    let mine_path = format!("pages/{mine}/page.md");
    assert!(!authors_of(&a, &mine_path).iter().any(|who| who == agent_name));
    assert_eq!(a.file(&mine_path).as_deref(), Some("typed by the person\n"));
    a.commit();
    assert!(authors_of(&a, &mine_path)[0].starts_with("laptop <"));
    assert_eq!(a.ws.read_body(&shared).unwrap(), "one\ntwo\nthree\n");

    // And it all reaches another device.
    let b = net.device("desktop");
    settle(&[&a, &b]);
    assert!(b.ws.page_exists(&theirs));
    assert_eq!(b.ws.read_body(&mine).unwrap(), "typed by the person\n");
}

#[test]
fn a_page_the_person_changed_since_the_agent_read_it_is_merged() {
    let net = Net::new();
    let a = net.device("laptop");
    let page = a.ws.create_page("Plan", None).unwrap();
    a.ws.write_body(&page, "intro\n\nthe plan\n\noutro\n").unwrap();
    a.commit();
    let agent = agent_on(&net, &a);

    // The agent read the page, then the person changed two paragraphs.
    let read = a.ws.read_body(&page).unwrap();
    a.ws.write_body(&page, "intro, by the person\n\nthe person's plan\n\noutro\n")
        .unwrap();
    let write = agent
        .edit("Rewrite the plan", |edit| {
            edit.write_page_body(&page, &read, "intro\n\nthe agent's plan\n\noutro, by the agent\n")
        })
        .unwrap();

    let PageWrite::Merged { body, conflicts: 1 } = write else {
        panic!("expected one conflict, got {write:?}");
    };
    assert!(body.starts_with("intro, by the person\n"));
    assert!(body.ends_with("outro, by the agent\n"));
    let blocks = find_conflicts(&body);
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].versions[0].label.person(), Some("Claude Code"));
    assert_eq!(blocks[0].versions[0].label.device(), Some("laptop"));
    assert_valid(&a);
}

#[test]
fn what_was_written_before_a_failure_is_still_the_agents() {
    let net = Net::new();
    let a = net.device("laptop");
    let agent = agent_on(&net, &a);

    let mut made = String::new();
    let result: Result<(), Error> = agent.edit("Create pages", |edit| {
        made = edit.workspace().create_page("Kept", None)?;
        Err(Error::InvalidState("then it failed".into()))
    });

    assert!(result.is_err());
    assert_eq!(
        authors_of(&a, &format!("pages/{made}/meta.json")),
        ["Claude Code <claude-code@agents.invalid>"]
    );
}

#[test]
fn an_edit_that_changes_nothing_commits_nothing() {
    let net = Net::new();
    let a = net.device("laptop");
    let agent = agent_on(&net, &a);
    let page = a.ws.create_page("Waiting", None).unwrap();
    let head = a.head();

    agent
        .edit("Look around", |edit| edit.workspace().list_pages())
        .unwrap();

    assert_eq!(a.head(), head);
    // The person's page is still theirs to commit.
    a.commit();
    let authors = authors_of(&a, &format!("pages/{page}/meta.json"));
    assert_eq!(authors.len(), 1);
    assert!(authors[0].starts_with("laptop <"));
}
