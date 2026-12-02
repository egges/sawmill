//! Files from the device in a page (`tools/files.rs`).

use serde_json::json;

use super::Agent;

#[test]
fn an_agent_adds_an_image_and_a_file_to_a_page() {
    let mut agent = Agent::new();
    let page = agent.ask("create_page", json!({ "title": "Video", "text": "The plan.\n" }))["id"]
        .as_str()
        .unwrap()
        .to_string();
    let outside = tempfile::Builder::new().prefix("outside").tempdir().unwrap();
    let still = outside.path().join("still 1.png");
    std::fs::write(&still, b"not really a png").unwrap();
    let script = outside.path().join("script.pdf");
    std::fs::write(&script, b"%PDF").unwrap();

    let added = agent.ask(
        "add_file",
        json!({ "page": page, "path": still, "caption": "The opening shot", "width": 320 }),
    );
    assert_eq!(
        added,
        json!({
            "file": "assets/still%201.png",
            "markdown": "![The opening shot|320](assets/still%201.png)",
            "appended": true,
        })
    );
    let ws = agent.ws();
    assert_eq!(
        ws.read_body(&page).unwrap(),
        "The plan.\n\n![The opening shot|320](assets/still%201.png)\n"
    );
    assert_eq!(
        std::fs::read(ws.page_assets_dir(&page).join("still 1.png")).unwrap(),
        b"not really a png"
    );
    assert_eq!(
        agent.history()[0],
        "Claude Code <claude-code@agents.invalid> | Add still 1.png to “Video”"
    );

    // Only copied, then made the page's icon; the same name again gets a number.
    let copied = agent.ask(
        "add_file",
        json!({ "page": page, "path": still, "append": false }),
    );
    assert_eq!(copied["file"], "assets/still%201-2.png");
    agent.ask("update_page", json!({ "id": page, "icon": copied["file"] }));
    let linked = agent.ask("add_file", json!({ "page": page, "path": script }));
    assert_eq!(linked["markdown"], "[script.pdf](assets/script.pdf)");
    // The page uses every file it has, so none of them is removed.
    assert!(ws.remove_unused_page_assets(&page).unwrap().is_empty());
}

#[test]
fn only_files_a_page_shows_or_links_to_go_in_one() {
    let mut agent = Agent::new();
    let page = agent.ask("create_page", json!({ "title": "Notes" }))["id"]
        .as_str()
        .unwrap()
        .to_string();
    let outside = tempfile::Builder::new().prefix("outside").tempdir().unwrap();
    let hidden = outside.path().join(".ssh");
    std::fs::create_dir(&hidden).unwrap();
    for (name, bytes) in [("id_ed25519", &b"key"[..]), ("photo.png", b"png")] {
        std::fs::write(hidden.join(name), bytes).unwrap();
    }
    let config = outside.path().join("settings.json");
    std::fs::write(&config, b"{}").unwrap();

    for (path, why) in [
        (hidden.join("id_ed25519"), "hidden"),
        (hidden.join("photo.png"), "hidden"),
        (config.clone(), "not this kind of file"),
        (outside.path().join("missing.png"), "Couldn't read"),
        ("photo.png".into(), "full path"),
    ] {
        let refused = agent
            .call("add_file", json!({ "page": page, "path": path }))
            .unwrap_err();
        assert!(refused.contains(why), "{path:?}: {refused}");
    }
    assert!(!agent.ws().page_assets_dir(&page).exists());
}
