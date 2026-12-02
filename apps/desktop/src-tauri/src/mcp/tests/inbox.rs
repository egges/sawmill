//! The tools an agent has for its Inbox items (`tools/inbox.rs`).

use serde_json::json;

use super::Agent;
use crate::mcp::For;

#[test]
fn an_agent_reports_to_the_inbox_and_keeps_its_item_right() {
    let mut other = None;
    let mut agent = Agent::working_for(|ws| {
        other = Some(ws.create_agent("Script coach", "").unwrap());
        For::Agent(ws.create_agent("Email", "").unwrap())
    });
    let ws = agent.ws();
    let For::Agent(email) = agent.server.tools.who().clone() else {
        unreachable!()
    };
    let page = agent.ask("create_page", json!({ "title": "Sponsorship rules" }))["id"]
        .as_str()
        .unwrap()
        .to_string();
    let report = json!({
        "name": "replies",
        "title": "6 replies\nto approve ",
        "summary": "23 new: 14 archived, 6 drafts",
        "needs": "Sending an email asks first",
        "about": [page],
        "blocks": [
            { "type": "facts", "facts": [{ "label": "New", "value": 23 }, { "label": "Drafts", "value": "6" }] },
            { "type": "text", "text": " Three need a decision. ", "extra": true },
        ],
    });
    let made = agent.ask("report", report.clone());
    assert_eq!(made["did"], "made");
    let id = made["id"].as_str().unwrap();
    let item = ws.read_item(&email, id).unwrap();
    assert_eq!(item.title, "6 replies to approve");
    assert_eq!(item.about, [page]);
    assert_eq!(
        item.blocks,
        [
            json!({ "type": "facts", "facts": [{ "label": "New", "value": "23" }, { "label": "Drafts", "value": "6" }] }),
            json!({ "type": "text", "text": "Three need a decision." }),
        ]
    );

    // Again under its name: the same item, changed or left as it is.
    assert!(
        agent.ask("report", report.clone())["did"]
            .as_str()
            .unwrap()
            .starts_with("unchanged")
    );
    let mut later = report.clone();
    later["title"] = json!("9 replies to approve");
    later["changed"] = json!("4 new since 8:00");
    assert_eq!(
        agent.ask("report", later.clone()),
        json!({ "id": id, "did": "updated" })
    );
    let item = ws.read_item(&email, id).unwrap();
    assert_eq!(
        (item.title.as_str(), item.changed.as_deref()),
        ("9 replies to approve", Some("4 new since 8:00"))
    );

    // One decision, as the window draws it: options, and nothing to type.
    let mut asks = later.clone();
    asks["decision"] = json!({
        "question": " Send them? ",
        "options": [{ "label": "Send all", "detail": "As drafted" }, { "label": "Not yet", "extra": 1 }],
        "input": "What should change?",
    });
    agent.ask("report", asks.clone());
    assert_eq!(
        ws.read_item(&email, id).unwrap().decision,
        Some(json!({
            "question": "Send them?",
            "options": [{ "label": "Send all", "detail": "As drafted" }, { "label": "Not yet" }],
        }))
    );
    // Several of them, when it says so.
    asks["decision"] = json!({
        "question": "Which ones go out?",
        "options": [{ "label": "Anna", "recommended": true }, { "label": "Tom", "recommended": false }],
        "multiple": true,
    });
    agent.ask("report", asks);
    assert_eq!(
        ws.read_item(&email, id).unwrap().decision,
        Some(json!({
            "question": "Which ones go out?",
            "options": [{ "label": "Anna", "recommended": true }, { "label": "Tom" }],
            "multiple": true,
        }))
    );
    agent.ask("report", later);
    assert_eq!(ws.read_item(&email, id).unwrap().decision, None);

    // What doesn't fit is refused, with why.
    let six = ["a", "b", "c", "d", "e", "f"].map(|label| json!({ "label": label }));
    let twice = json!([{ "label": "Yes" }, { "label": "Yes" }]);
    let refused = [
        ("name", json!("My Replies"), "can't be an item's name"),
        ("title", json!(" "), "Give the item a “title”"),
        ("summary", json!("x".repeat(201)), "at most 200 characters"),
        ("about", json!(["nosuchpage"]), "No page has the id"),
        ("blocks", json!([{ "type": "chart" }]), "no block of type “chart”"),
        ("blocks", json!([{ "type": "text" }]), "needs its “text”"),
        (
            "blocks",
            json!([{ "type": "facts", "facts": [] }]),
            "needs “facts”",
        ),
        (
            "blocks",
            json!([{ "type": "text", "text": "x".repeat(8001) }]),
            "holds at most 8000",
        ),
        (
            "decision",
            json!({ "options": [{ "label": "Yes" }] }),
            "needs its “question”",
        ),
        ("decision", json!({ "question": "Send?" }), "needs “options”"),
        (
            "decision",
            json!({ "question": "What should it say?", "input": "Your answer" }),
            "needs “options”",
        ),
        (
            "decision",
            json!({ "question": "Send?", "options": [{}] }),
            "needs a “label”",
        ),
        (
            "decision",
            json!({ "question": "Send?", "options": [{ "label": "x".repeat(41) }] }),
            "at most 40",
        ),
        (
            "decision",
            json!({ "question": "Send?", "options": twice }),
            "Two options",
        ),
        (
            "decision",
            json!({ "question": "Pick", "options": six }),
            "at most 5 options",
        ),
        (
            "decision",
            json!({ "question": "Send?", "options": [{ "label": "Send" }], "multiple": true }),
            "at least two options",
        ),
        (
            "decision",
            json!({ "question": "Send?", "options": [{ "label": "Send", "recommended": true }] }),
            "what you propose already",
        ),
        (
            "decision",
            json!({ "question": "Which?", "options": [{ "label": "A", "recommended": true }, { "label": "B", "recommended": true }] }),
            "Recommend one option",
        ),
    ];
    for (field, value, why) in refused {
        let mut wrong = report.clone();
        wrong[field] = value;
        let said = agent.call("report", wrong).unwrap_err();
        assert!(said.contains(why), "{field}: {said}");
    }
    assert_eq!(ws.read_item(&email, id).unwrap().title, "9 replies to approve");

    // Done by the person: its name makes a new item. Withdrawn by itself.
    ws.close_item(&email, id, i64::MAX).unwrap();
    let again = agent.ask("report", report);
    assert_eq!(again["did"], "made");
    assert_ne!(again["id"], id);
    agent.ask(
        "withdraw",
        json!({ "name": "replies", "why": "You answered them all." }),
    );
    assert!(ws.list_items(&email).unwrap().iter().all(|item| !item.is_open()));
    let none = agent.call("withdraw", json!({ "name": "replies", "why": "Again" }));
    assert!(none.unwrap_err().contains("no open item"));
    assert!(agent.call("withdraw", json!({ "name": "replies" })).is_err());

    // Its own items only, each change in its name.
    assert!(ws.list_items(&other.unwrap()).unwrap().is_empty());
    let history = agent.history();
    assert!(
        history[0].starts_with("Claude Code <")
            && history[0].ends_with("| Withdraw “replies” from the Inbox")
    );
    assert!(
        history
            .iter()
            .any(|line| line.ends_with("| Report “9 replies to approve”"))
    );
}

#[test]
fn an_agent_lists_its_items_open_and_closed() {
    let mut agent = Agent::working_for(|ws| For::Agent(ws.create_agent("Email", "").unwrap()));
    let For::Agent(email) = agent.server.tools.who().clone() else {
        unreachable!()
    };
    assert_eq!(agent.ask("list_reports", json!({})), json!([]));
    agent.ask(
        "report",
        json!({ "name": "numbers", "title": "Weekly numbers", "summary": "Up 4%" }),
    );
    let asked = agent.ask(
        "report",
        json!({
            "name": "sponsor",
            "title": "Reply to the sponsor?",
            "needs": "Sending asks first",
            "decision": { "question": "Send it?", "options": [{ "label": "Send" }, { "label": "Wait" }] },
        }),
    );
    let ws = agent.ws();
    ws.answer_item(
        &email,
        asked["id"].as_str().unwrap(),
        json!({ "choice": "Send" }),
        crate::util::now_secs(),
    )
    .unwrap();

    let open = agent.ask("list_reports", json!({}));
    assert_eq!(open.as_array().unwrap().len(), 1);
    let numbers = &open[0];
    assert_eq!(
        (
            &numbers["name"],
            &numbers["title"],
            &numbers["summary"],
            &numbers["asks"]
        ),
        (
            &json!("numbers"),
            &json!("Weekly numbers"),
            &json!("Up 4%"),
            &json!(false)
        )
    );
    assert!(numbers["made"].as_str().unwrap().starts_with("20"), "{numbers}");

    let all = agent.ask("list_reports", json!({ "closed": true }));
    let sponsor = all
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["name"] == "sponsor")
        .unwrap();
    assert_eq!(sponsor["asks"], true);
    assert_eq!(sponsor["needs"], "Sending asks first");
    assert_eq!(sponsor["answer"], json!({ "choice": "Send" }));
    assert_eq!(sponsor["closed_by"], "the person");
}
