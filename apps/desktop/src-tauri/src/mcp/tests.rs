//! The MCP server as an agent meets it: JSON-RPC messages in, replies out,
//! on a real workspace.

use std::path::Path;
use std::sync::Arc;

use docsync::{SyncConfig, SyncEngine, SystemClock, Workspace};
use serde_json::{Value, json};

use super::Server;

/// An agent connected to a new workspace.
struct Agent {
    server: Server,
    dir: tempfile::TempDir,
    next_id: u64,
}

impl Agent {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let git = Arc::new(crate::git::find_git().unwrap());
        SyncEngine::init(git, dir.path(), SyncConfig::new("laptop"), Arc::new(SystemClock)).unwrap();
        let mut agent = Self {
            server: Server::open(dir.path()).unwrap(),
            dir,
            next_id: 0,
        };
        let hello = agent.request(
            "initialize",
            json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "claude-code", "title": "Claude Code", "version": "2.0.0" },
            }),
        );
        assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
        assert!(
            agent
                .server
                .handle(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
                .is_none()
        );
        agent
    }

    fn root(&self) -> &Path {
        self.dir.path()
    }

    fn ws(&self) -> Workspace {
        Workspace::new(self.root())
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let message = json!({ "jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params });
        let reply = self.server.handle(&message.to_string()).expect("a reply");
        assert_eq!(reply["id"], self.next_id);
        reply
    }

    /// A tool's blocks of text, or what it said went wrong.
    fn call(&mut self, tool: &str, arguments: Value) -> Result<Vec<String>, String> {
        let reply = self.request("tools/call", json!({ "name": tool, "arguments": arguments }));
        let result = &reply["result"];
        let blocks: Vec<String> = result["content"]
            .as_array()
            .unwrap_or_else(|| panic!("no content in {reply}"))
            .iter()
            .map(|block| {
                assert_eq!(block["type"], "text");
                block["text"].as_str().unwrap().to_string()
            })
            .collect();
        if result["isError"] == true {
            Err(blocks.join("\n"))
        } else {
            Ok(blocks)
        }
    }

    /// A tool's answer, which is JSON in its first block.
    fn ask(&mut self, tool: &str, arguments: Value) -> Value {
        let blocks = self
            .call(tool, arguments)
            .unwrap_or_else(|e| panic!("{tool} failed: {e}"));
        serde_json::from_str(&blocks[0]).unwrap()
    }

    /// "author <email> | subject" of every commit, newest first.
    fn history(&self) -> Vec<String> {
        let out = std::process::Command::new("git")
            .current_dir(self.root())
            .args(["log", "--format=%an <%ae> | %s"])
            .output()
            .unwrap();
        String::from_utf8(out.stdout)
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect()
    }
}

fn titles(pages: &Value) -> Vec<&str> {
    pages
        .as_array()
        .unwrap()
        .iter()
        .map(|page| page["title"].as_str().unwrap())
        .collect()
}

#[test]
fn speaks_the_protocol() {
    let mut agent = Agent::new();

    let hello = agent.request("initialize", json!({ "protocolVersion": "1999-01-01" }));
    let result = &hello["result"];
    assert_eq!(result["protocolVersion"], super::PROTOCOL_VERSIONS[0]);
    assert!(result["capabilities"]["tools"].is_object());
    assert_eq!(result["serverInfo"]["name"], "sawmill");
    // What an agent would get wrong in a page's text without being told.
    let instructions = result["instructions"].as_str().unwrap();
    for rule in [
        "../<page id>/page.md",
        "> [!NOTE]",
        "<summary>The line</summary>",
        "<!-- sync-conflict:start -->",
    ] {
        assert!(instructions.contains(rule), "{rule}");
    }

    assert_eq!(agent.request("ping", json!({}))["result"], json!({}));

    let tools = agent.request("tools/list", json!({}));
    let tools = tools["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "list_pages",
            "search",
            "read_page",
            "create_page",
            "update_page",
            "show_page",
            "list_databases",
            "create_database",
            "add_rows",
            "update_row",
            "query_database",
            "list_backlinks",
        ]
    );
    for tool in tools {
        assert!(!tool["description"].as_str().unwrap().is_empty());
        assert_eq!(tool["inputSchema"]["type"], "object");
        // Each is one the server runs.
        let name = tool["name"].as_str().unwrap();
        assert!(agent.server.tools.call(name, &json!({})).is_some(), "{name}");
    }
    assert!(!names.iter().any(|name| name.contains("delete")));

    assert_eq!(
        agent.request("resources/list", json!({}))["error"]["code"],
        -32601
    );
    let unknown = agent.request("tools/call", json!({ "name": "delete_page", "arguments": {} }));
    assert_eq!(unknown["error"]["code"], -32602);
    let garbage = agent.server.handle("{not json").unwrap();
    assert_eq!(garbage["error"]["code"], -32700);
    assert_eq!(garbage["id"], Value::Null);
}

#[test]
fn answers_messages_line_by_line() {
    let mut agent = Agent::new();
    let input = concat!(
        r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
        "\n\n",
        r#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":"two","method":"tools/call","params":{"name":"list_pages"}}"#,
        "\n",
    );
    let mut output = Vec::new();
    agent.server.serve(input.as_bytes(), &mut output).unwrap();

    let replies: Vec<Value> = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(
        replies.len(),
        2,
        "one line per request, none for the notification"
    );
    assert_eq!(replies[0], json!({ "jsonrpc": "2.0", "id": 1, "result": {} }));
    assert_eq!(replies[1]["id"], "two");
    assert_eq!(replies[1]["result"]["content"][0]["text"], "[]");
}

#[test]
fn creates_finds_and_reads_pages() {
    let mut agent = Agent::new();
    let plan = agent.ask(
        "create_page",
        json!({ "title": "Launch plan", "text": "# Goals\n\nShip the *beta* in March." }),
    );
    let plan = plan["id"].as_str().unwrap();
    let notes = agent.ask(
        "create_page",
        json!({
            "title": "Meeting notes",
            "parent": plan,
            "text": format!("We agreed on the [plan](../{plan}/page.md).\n\nThe launch moves to April.\n"),
        }),
    );
    let notes = notes["id"].as_str().unwrap();

    let pages = agent.ask("list_pages", json!({}));
    assert_eq!(titles(&pages), ["Launch plan", "Meeting notes"]);
    assert_eq!(pages[1]["parent"], plan);
    assert_eq!(pages[1]["kind"], "page");

    // By title first, then by what the text says, as the reader sees it.
    let found = agent.ask("search", json!({ "query": "LAUNCH" }));
    assert_eq!(titles(&found["pages"]), ["Launch plan", "Meeting notes"]);
    assert_eq!(found["pages"][1]["text"], "The launch moves to April.");
    let found = agent.ask("search", json!({ "query": "the beta" }));
    assert_eq!(titles(&found["pages"]), ["Launch plan"]);
    assert_eq!(found["pages"][0]["text"], "Ship the beta in March.");
    assert_eq!(agent.ask("search", json!({ "query": "nowhere" }))["total"], 0);

    // The text comes as written, in a block of its own.
    let read = agent.call("read_page", json!({ "id": plan })).unwrap();
    let page: Value = serde_json::from_str(&read[0]).unwrap();
    assert_eq!(page["title"], "Launch plan");
    assert_eq!(page["kind"], "page");
    assert_eq!(read[1], "# Goals\n\nShip the *beta* in March.\n");

    let links = agent.ask("list_backlinks", json!({ "id": plan }));
    assert_eq!(links[0]["id"], notes);
    assert_eq!(
        links[0]["text"],
        format!("We agreed on the [plan](../{plan}/page.md).")
    );
    assert_eq!(agent.ask("list_backlinks", json!({ "id": notes })), json!([]));

    let missing = agent.call("read_page", json!({ "id": "nope" })).unwrap_err();
    assert!(missing.contains("search or list_pages"), "{missing}");
    let orphan = agent
        .call("create_page", json!({ "title": "Lost", "parent": "nope" }))
        .unwrap_err();
    assert!(orphan.contains("No page has the id"), "{orphan}");
    assert_eq!(agent.ws().list_pages().unwrap().len(), 2);
}

#[test]
fn changes_part_of_a_page_or_adds_to_it() {
    let mut agent = Agent::new();
    let page = agent.ask(
        "create_page",
        json!({ "title": "Plan", "text": "First step.\n\nSecond step.\n" }),
    );
    let page = page["id"].as_str().unwrap();

    agent.ask(
        "update_page",
        json!({
            "id": page,
            "title": "The plan",
            "edits": [
                { "old_text": "First", "new_text": "1st" },
                { "old_text": "Second step.", "new_text": "Second step, revised." },
            ],
        }),
    );
    agent.ask("update_page", json!({ "id": page, "append": "Third step." }));
    let ws = agent.ws();
    assert_eq!(
        ws.read_body(page).unwrap(),
        "1st step.\n\nSecond step, revised.\n\nThird step.\n"
    );
    assert_eq!(ws.read_page_meta(page).unwrap()["name"], "The plan");

    // Text that isn't there, or is there twice, changes nothing: not even the title.
    for (old, why) in [("Fourth", "isn't in the page"), ("step", "3 times")] {
        let refused = agent
            .call(
                "update_page",
                json!({
                    "id": page,
                    "title": "Changed",
                    "edits": [{ "old_text": "1st", "new_text": "First" }, { "old_text": old, "new_text": "x" }],
                }),
            )
            .unwrap_err();
        assert!(refused.contains(why), "{refused}");
    }
    assert_eq!(ws.read_page_meta(page).unwrap()["name"], "The plan");
    assert!(ws.read_body(page).unwrap().starts_with("1st step."));

    let both = agent
        .call("update_page", json!({ "id": page, "append": "a", "text": "b" }))
        .unwrap_err();
    assert!(both.contains("one of"), "{both}");
    assert!(agent.call("update_page", json!({ "id": page })).is_err());
}

#[test]
fn a_rewrite_keeps_what_the_person_typed_since_the_agent_read_the_page() {
    let mut agent = Agent::new();
    let page = agent.ask(
        "create_page",
        json!({ "title": "Plan", "text": "Intro.\n\nThe plan.\n\nOutro.\n" }),
    );
    let page = page["id"].as_str().unwrap();
    agent.call("read_page", json!({ "id": page })).unwrap();

    // The person changes the first paragraph in the app; the agent, who
    // read the page before that, rewrites the last one.
    agent
        .ws()
        .write_body(page, "Intro, by the person.\n\nThe plan.\n\nOutro.\n")
        .unwrap();
    let result = agent.ask(
        "update_page",
        json!({ "id": page, "text": "Intro.\n\nThe plan.\n\nOutro, by the agent." }),
    );
    assert!(result["note"].as_str().unwrap().contains("merged"), "{result}");
    assert_eq!(
        agent.ws().read_body(page).unwrap(),
        "Intro, by the person.\n\nThe plan.\n\nOutro, by the agent.\n"
    );

    // Both changing the same paragraph keeps both, for the person to choose.
    agent
        .ws()
        .write_body(
            page,
            "Intro, by the person.\n\nThe person's plan.\n\nOutro, by the agent.\n",
        )
        .unwrap();
    let result = agent.ask(
        "update_page",
        json!({ "id": page, "text": "Intro, by the person.\n\nThe agent's plan.\n\nOutro, by the agent.\n" }),
    );
    assert!(result["note"].as_str().unwrap().contains("1 passage"), "{result}");
    let body = agent.ws().read_body(page).unwrap();
    let blocks = docsync::conflicts::find_conflicts(&body);
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].versions[0].label.person(), Some("Claude Code"));
    assert_eq!(blocks[0].versions[0].text.trim(), "The agent's plan.");
    assert_eq!(blocks[0].versions[1].text.trim(), "The person's plan.");
}

#[test]
fn front_matter_becomes_the_title_and_properties() {
    let mut agent = Agent::new();
    let page = agent.ask(
        "create_page",
        json!({ "title": "Draft", "text": "---\ntitle: Budget\nstatus: open\n---\nThe numbers.\n" }),
    );
    let read = agent.call("read_page", json!({ "id": page["id"] })).unwrap();
    let page: Value = serde_json::from_str(&read[0]).unwrap();
    assert_eq!(page["title"], "Budget");
    assert_eq!(page["properties"], json!({ "status": "open" }));
    assert_eq!(read[1], "The numbers.\n");
}

#[test]
fn builds_and_queries_a_database() {
    let mut agent = Agent::new();
    let made = agent.ask(
        "create_database",
        json!({
            "name": "Tasks",
            "columns": [
                { "name": "Task", "type": "title" },
                { "name": "Status", "type": "select", "options": ["Todo", "Done"] },
                { "name": "Hours", "type": "number" },
                { "name": "Due", "type": "date" },
                { "name": "Urgent", "type": "checkbox" },
            ],
        }),
    );
    let (db, page) = (made["database"].as_str().unwrap(), made["page"].as_str().unwrap());
    let column_names: Vec<&str> = made["columns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(column_names, ["Task", "Status", "Hours", "Due", "Urgent"]);

    // It has a page in the sidebar that shows it.
    let pages = agent.ask("list_pages", json!({}));
    assert_eq!(
        pages,
        json!([{ "id": page, "title": "Tasks", "kind": "database", "database": db }])
    );
    let text = agent
        .call("update_page", json!({ "id": page, "text": "Hello" }))
        .unwrap_err();
    assert!(text.contains("shows a database"), "{text}");

    let added = agent.ask(
        "add_rows",
        json!({
            "database": db,
            "rows": [
                { "Task": "Write the spec", "Status": "Done", "Hours": 3, "Due": "2026-12-01" },
                { "task": "Build it", "status": "Todo", "hours": 8.5, "urgent": true },
                { "Task": "Ship it", "Status": "Blocked" },
                { "Task": "Celebrate" },
            ],
        }),
    );
    let rows: Vec<&str> = added["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r.as_str().unwrap())
        .collect();
    assert_eq!(rows.len(), 4);

    // In the order given, cells by column name, empty ones left out.
    let all = agent.ask("query_database", json!({ "database": db }));
    assert_eq!(all["total"], 4);
    assert_eq!(all["rows"][0]["id"], rows[0]);
    assert_eq!(
        all["rows"][0]["cells"],
        json!({ "Task": "Write the spec", "Status": "Done", "Hours": 3, "Due": "2026-12-01" })
    );
    assert_eq!(all["rows"][3]["cells"], json!({ "Task": "Celebrate" }));
    // A new choice was added to the select column.
    assert_eq!(all["columns"][1]["options"], json!(["Todo", "Done", "Blocked"]));

    let tasks = |result: &Value| -> Vec<String> {
        result["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["cells"]["Task"].as_str().unwrap().to_string())
            .collect()
    };
    let todo = agent.ask(
        "query_database",
        json!({ "database": db, "where": { "Status": "todo" } }),
    );
    assert_eq!(tasks(&todo), ["Build it"]);
    let calm = agent.ask(
        "query_database",
        json!({ "database": db, "where": { "Urgent": false } }),
    );
    assert_eq!(calm["total"], 3);
    let unplanned = agent.ask(
        "query_database",
        json!({ "database": db, "where": { "Status": null } }),
    );
    assert_eq!(tasks(&unplanned), ["Celebrate"]);
    let by_hours = agent.ask(
        "query_database",
        json!({ "database": db, "sort_by": "Hours", "descending": true, "limit": 3 }),
    );
    assert_eq!(tasks(&by_hours), ["Build it", "Write the spec", "Ship it"]);
    assert_eq!(by_hours["total"], 4);

    agent.ask(
        "update_row",
        json!({ "row": rows[1], "cells": { "Status": "Done", "Hours": null, "Task": "Build the thing" } }),
    );
    let read = agent.call("read_page", json!({ "id": rows[1] })).unwrap();
    let row: Value = serde_json::from_str(&read[0]).unwrap();
    assert_eq!(row["kind"], "row");
    assert_eq!(row["database"], db);
    assert_eq!(row["title"], "Build the thing");
    assert_eq!(
        row["properties"],
        json!({ "Status": "Done", "Hours": null, "Due": null, "Urgent": true })
    );
    // A row is a page, with text of its own.
    agent.ask(
        "update_page",
        json!({ "id": rows[1], "append": "Notes on building." }),
    );
    assert_eq!(agent.ws().read_body(rows[1]).unwrap(), "Notes on building.\n");

    let listed = agent.ask("list_databases", json!({}));
    assert_eq!(listed[0]["id"], db);
    assert_eq!(listed[0]["rows"], 4);
    assert_eq!(listed[0]["pages"], json!([page]));
}

#[test]
fn refuses_values_that_do_not_fit_their_column() {
    let mut agent = Agent::new();
    let made = agent.ask(
        "create_database",
        json!({ "name": "Tasks", "columns": [{ "name": "Hours", "type": "number" }, { "name": "Due", "type": "date" }] }),
    );
    let db = made["database"].as_str().unwrap();

    for (cells, why) in [
        (json!({ "Hours": "three" }), "takes a number"),
        (json!({ "Due": "next week" }), "YYYY-MM-DD"),
        (json!({ "Owner": "Ada" }), "has no column “Owner”"),
    ] {
        // The good row before it isn't added either.
        let refused = agent
            .call(
                "add_rows",
                json!({ "database": db, "rows": [{ "Name": "Fine" }, cells] }),
            )
            .unwrap_err();
        assert!(refused.contains(why), "{refused}");
    }
    assert_eq!(agent.ask("query_database", json!({ "database": db }))["total"], 0);

    let row = agent.ask(
        "add_rows",
        json!({ "database": db, "rows": [{ "Name": "Fine" }] }),
    );
    let refused = agent
        .call(
            "update_row",
            json!({ "row": row["rows"][0], "cells": { "Hours": true } }),
        )
        .unwrap_err();
    assert!(refused.contains("takes a number"), "{refused}");
    assert!(
        agent
            .call("update_row", json!({ "row": "nope", "cells": {} }))
            .is_err()
    );
    let unknown = agent
        .call(
            "create_database",
            json!({ "name": "X", "columns": [{ "name": "A", "type": "money" }] }),
        )
        .unwrap_err();
    assert!(unknown.contains("isn't a column type"), "{unknown}");
}

#[test]
fn an_id_never_leads_out_of_the_workspace() {
    let mut agent = Agent::new();
    // What a page and a database look like, one folder up from where they belong.
    let root = agent.root().to_path_buf();
    std::fs::write(root.join("meta.json"), r#"{"id": "..", "name": "Outside"}"#).unwrap();
    std::fs::write(root.join("page.md"), "Not a page.\n").unwrap();
    std::fs::write(root.join("schema.json"), r#"{"id": "..", "name": "Outside"}"#).unwrap();
    std::fs::create_dir_all(root.join("pages")).unwrap();
    std::fs::create_dir_all(root.join("databases")).unwrap();

    for id in ["..", "../pages/..", "..\\..", ""] {
        for (tool, arguments) in [
            ("read_page", json!({ "id": id })),
            ("update_page", json!({ "id": id, "text": "Overwritten" })),
            ("list_backlinks", json!({ "id": id })),
            ("create_page", json!({ "title": "Child", "parent": id })),
            ("query_database", json!({ "database": id })),
            ("add_rows", json!({ "database": id, "rows": [{}] })),
            ("update_row", json!({ "row": id, "cells": { "Name": "x" } })),
        ] {
            let refused = agent.call(tool, arguments).unwrap_err();
            assert!(refused.contains("has the id"), "{tool} {id:?}: {refused}");
        }
    }
    assert_eq!(
        std::fs::read_to_string(root.join("page.md")).unwrap(),
        "Not a page.\n"
    );
    assert!(agent.ws().list_pages().unwrap().is_empty());
}

#[test]
fn its_changes_are_committed_in_its_name() {
    let mut agent = Agent::new();
    let page = agent.ask("create_page", json!({ "title": "Plan", "text": "One.\n" }));
    agent.ask("update_page", json!({ "id": page["id"], "append": "Two." }));
    let made = agent.ask("create_database", json!({ "name": "Tasks" }));
    agent.ask(
        "add_rows",
        json!({ "database": made["database"], "rows": [{ "Name": "a" }, { "Name": "b" }] }),
    );
    // Reading commits nothing.
    agent.call("read_page", json!({ "id": page["id"] })).unwrap();
    agent.ask("search", json!({ "query": "one" }));

    let by = "Claude Code <claude-code@agents.invalid> | ";
    let history = agent.history();
    assert_eq!(
        history[..4],
        [
            format!("{by}Add 2 rows to “Tasks”"),
            format!("{by}Create database “Tasks”"),
            format!("{by}Update page “Plan”"),
            format!("{by}Create page “Plan”"),
        ]
    );
    assert!(history[4].ends_with("| Create workspace"), "{history:?}");
    // Nothing is left over for the app to commit as the person's.
    let status = std::process::Command::new("git")
        .current_dir(agent.root())
        .args(["status", "--porcelain"])
        .output()
        .unwrap();
    assert!(status.stdout.is_empty());
}

#[test]
fn shows_a_page_in_the_app_when_it_is_open_on_the_workspace() {
    let mut agent = Agent::new();
    let page = agent.ask("create_page", json!({"title": "Roadmap"}))["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Nobody has the workspace open: the agent hears so, and nothing is
    // left for an app that opens it later.
    let problem = agent.call("show_page", json!({"id": page})).unwrap_err();
    assert!(problem.contains("isn't open"), "{problem}");
    assert_eq!(crate::show::take(agent.root()), None);

    // The app, taking the note as its watcher does (see show.rs).
    let root = agent.root().to_path_buf();
    crate::show::prepare(&root);
    let app = std::thread::spawn(move || {
        for _ in 0..200 {
            if let Some(page) = crate::show::take(&root) {
                return Some(page);
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        None
    });
    assert_eq!(
        agent.ask("show_page", json!({"id": page})),
        json!({"shown": page})
    );
    assert_eq!(app.join().unwrap(), Some(page));

    // A page that isn't there is refused before anything is asked of the app.
    let problem = agent
        .call("show_page", json!({"id": "nosuchpage00"}))
        .unwrap_err();
    assert!(problem.contains("No page has the id"), "{problem}");
    // Showing a page changes nothing in the workspace.
    assert_eq!(
        agent
            .history()
            .iter()
            .filter(|line| line.contains("Roadmap"))
            .count(),
        1
    );
}
