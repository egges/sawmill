//! How pages look and where they are, and the space's name
//! (`update_page`'s icon and display options, `tools/arrange.rs`).

use serde_json::{Value, json};

use super::{Agent, titles};

fn page(agent: &mut Agent, title: &str, parent: Option<&str>) -> String {
    let made = agent.ask("create_page", json!({ "title": title, "parent": parent }));
    made["id"].as_str().unwrap().to_string()
}

fn read(agent: &mut Agent, id: &str) -> Value {
    let blocks = agent.call("read_page", json!({ "id": id })).unwrap();
    serde_json::from_str(&blocks[0]).unwrap()
}

#[test]
fn an_agent_sets_a_pages_icon_and_how_it_is_shown() {
    let mut agent = Agent::new();
    let plan = page(&mut agent, "Plan", None);
    let read_now = read(&mut agent, &plan);
    assert!(read_now.get("icon").is_none() && read_now.get("width").is_none());

    agent.ask(
        "update_page",
        json!({ "id": plan, "icon": "🚀", "width": "full", "text_size": "small" }),
    );
    let shown = read(&mut agent, &plan);
    assert_eq!(shown["icon"], "🚀");
    assert_eq!(shown["width"], "full");
    assert_eq!(shown["text_size"], "small");
    assert_eq!(agent.ask("list_pages", json!({}))[0]["icon"], "🚀");
    assert_eq!(
        agent.ask("search", json!({ "query": "plan" }))["pages"][0]["icon"],
        "🚀"
    );
    assert_eq!(
        agent.history()[0],
        "Claude Code <claude-code@agents.invalid> | Update page “Plan”"
    );

    // Back to the defaults.
    agent.ask(
        "update_page",
        json!({ "id": plan, "icon": null, "width": "normal", "text_size": "normal" }),
    );
    let meta = agent.ws().read_page_meta(&plan).unwrap();
    assert!(
        meta.get("icon").is_none() && meta.get("display").is_none(),
        "{meta}"
    );

    // What isn't an icon or a choice changes nothing, the title included.
    for wrong in [
        json!({ "icon": "two words" }),
        json!({ "icon": "assets/missing.png" }),
        json!({ "icon": "assets/..%2F..%2Fworkspace.json" }),
        json!({ "width": "huge" }),
        json!({ "text_size": "tiny" }),
    ] {
        let mut args = wrong.clone();
        args["id"] = plan.clone().into();
        args["title"] = "Changed".into();
        assert!(agent.call("update_page", args).is_err(), "{wrong}");
    }
    assert_eq!(read(&mut agent, &plan)["title"], "Plan");
}

#[test]
fn an_agent_moves_pages_in_the_sidebar() {
    let mut agent = Agent::new();
    let a = page(&mut agent, "A", None);
    let b = page(&mut agent, "B", None);
    let c = page(&mut agent, "C", None);
    let order = |agent: &mut Agent| -> Vec<String> {
        let pages = agent.ask("list_pages", json!({}));
        titles(&pages).iter().map(|t| t.to_string()).collect()
    };
    assert_eq!(order(&mut agent), ["A", "B", "C"]);

    agent.ask("move_page", json!({ "id": c, "before": a }));
    assert_eq!(order(&mut agent), ["C", "A", "B"]);
    agent.ask("move_page", json!({ "id": c, "after": a }));
    assert_eq!(order(&mut agent), ["A", "C", "B"]);

    // Under another page, with the pages under it.
    let child = page(&mut agent, "Child", Some(&c));
    agent.ask("move_page", json!({ "id": c, "parent": b }));
    let pages = agent.ask("list_pages", json!({}));
    let parent_of =
        |id: &str| pages.as_array().unwrap().iter().find(|p| p["id"] == id).unwrap()["parent"].clone();
    assert_eq!(parent_of(&c), b.as_str());
    assert_eq!(parent_of(&child), c.as_str());
    assert_eq!(
        agent.history()[0],
        "Claude Code <claude-code@agents.invalid> | Move page “C”"
    );

    // Back to the top level, last.
    agent.ask("move_page", json!({ "id": c, "parent": null }));
    assert_eq!(order(&mut agent), ["A", "B", "C", "Child"]);

    for (wrong, why) in [
        (json!({ "id": b }), "Say where"),
        (json!({ "id": b, "parent": c, "before": a }), "same parent"),
        (json!({ "id": c, "parent": child }), "inside itself"),
        (json!({ "id": b, "before": a, "after": c }), "not both"),
    ] {
        let refused = agent.call("move_page", wrong).unwrap_err();
        assert!(refused.contains(why), "{refused}");
    }
}

#[test]
fn an_agent_renames_the_space_and_sets_its_icon() {
    let mut agent = Agent::new();
    let space = agent.ask("update_space", json!({ "name": " Studio ", "icon": "🎬" }));
    assert_eq!(space, json!({ "name": "Studio", "icon": "🎬" }));
    let ws = agent.ws();
    assert_eq!(ws.name().as_deref(), Some("Studio"));
    assert_eq!(
        agent.history()[0],
        "Claude Code <claude-code@agents.invalid> | Rename the space to “Studio”"
    );
    agent.ask("update_space", json!({ "icon": "" }));
    assert_eq!(ws.icon(), None);
    assert!(agent.call("update_space", json!({ "name": " " })).is_err());
    assert!(agent.call("update_space", json!({})).is_err());
}

#[test]
fn an_agent_moves_a_page_to_the_trash_with_the_pages_under_it() {
    let mut agent = Agent::new();
    let plan = page(&mut agent, "Plan", None);
    let step = page(&mut agent, "Step", Some(&plan));
    let keep = page(&mut agent, "Keep", None);

    let deleted = agent.ask("delete_page", json!({ "id": plan }));
    assert_eq!(deleted["title"], "Plan");
    assert!(!agent.ws().page_exists(&plan) && !agent.ws().page_exists(&step));
    assert_eq!(titles(&agent.ask("list_pages", json!({}))), ["Keep"]);
    assert_eq!(
        agent.history()[0],
        "Claude Code <claude-code@agents.invalid> | Move page “Plan” to the Trash"
    );

    // In the Trash, as one item, in the agent's name; and it comes back.
    let trash = agent.server.tools.engine().trash().unwrap();
    assert_eq!(trash.len(), 1);
    assert_eq!(
        (trash[0].title.as_str(), trash[0].by.as_str()),
        ("Plan", "Claude Code")
    );
    agent
        .server
        .tools
        .engine()
        .restore_deleted(&trash[0].key)
        .unwrap();
    assert!(agent.ws().page_exists(&plan) && agent.ws().page_exists(&step));

    // A row leaves its database; a page that isn't there is refused.
    let made = agent.ask("create_database", json!({ "name": "Tasks" }));
    let db = made["database"].as_str().unwrap().to_string();
    let rows = agent.ask(
        "add_rows",
        json!({ "database": db, "rows": [{ "Name": "Call" }] }),
    );
    let row = rows["rows"][0].as_str().unwrap().to_string();
    agent.ask("delete_page", json!({ "id": row }));
    assert!(agent.ws().list_rows(&db).unwrap().is_empty());
    assert!(agent.call("delete_page", json!({ "id": "gone" })).is_err());
    assert!(agent.ws().page_exists(&keep));
}
