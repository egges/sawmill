//! What the AI did with one of the workspace's tools (`mcp/tools.rs`), in
//! words for the chat: "Read “Roadmap”", "Added 3 rows to “Tasks”". Made
//! when the tool has answered, so a page it created is there to link to.

use docsync::Workspace;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::tree;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    /// What it did, read before `what`: "Read", "Created", "Searched for".
    pub did: String,
    /// What it did that to, as it was called then: a page's title, a
    /// database's name, the words it searched for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub what: Option<String>,
    /// The page to open for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    /// It made or changed something.
    #[serde(default)]
    pub changed: bool,
    /// The tool refused: nothing was read or changed.
    #[serde(default)]
    pub failed: bool,
}

/// Something the AI asks to do on this device, in words for the chat:
/// "Run the command “ls”", with why it wants to.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asking {
    /// What the answer goes to (`chat_answer`).
    pub id: String,
    /// What it wants to do, read before `what`: "Run the command".
    pub does: String,
    /// What to, whole: the command, the file, the address.
    pub what: Option<String>,
    /// Why, as it says it.
    pub why: Option<String>,
}

/// One of the harness's own tools on the device (`ai::DeviceTool`): what
/// asking for it says, what was done with it, and what to, as given.
fn on_device(tool: &str, input: &Value) -> Option<(&'static str, &'static str, Option<String>)> {
    let field = |name: &str| input[name].as_str().map(str::to_string);
    Some(match tool {
        "Bash" => ("Run the command", "Ran the command", field("command")),
        "Read" => ("Read the file", "Read the file", field("file_path")),
        "Write" => ("Write the file", "Wrote the file", field("file_path")),
        "Edit" => ("Change the file", "Changed the file", field("file_path")),
        "Glob" => ("Look for the files", "Looked for the files", field("pattern")),
        "Grep" => ("Search the files for", "Searched the files for", field("pattern")),
        "WebFetch" => ("Read the web page", "Read the web page", field("url")),
        "WebSearch" => ("Search the web for", "Searched the web for", field("query")),
        _ => return None,
    })
}

/// How much of a command a step shows; asking shows all of it.
const STEP_WHAT: usize = 120;

/// What asking to use `tool` with `input` says.
pub fn asking(id: String, tool: &str, input: &Value, why: Option<String>) -> Asking {
    let (does, what) = match on_device(tool, input) {
        Some((does, _, what)) => (does.to_string(), what),
        None => (format!("Use {tool}"), None),
    };
    Asking { id, does, what, why }
}

/// The step for a call of `tool` with `input`, which gave `result`.
pub fn step(ws: &Workspace, tool: &str, input: &Value, result: &str, failed: bool) -> Step {
    let pages = tree::list_pages(ws).unwrap_or_default();
    let result: Value = serde_json::from_str(result).unwrap_or_default();
    let page = |id: &Value| pages.iter().find(|page| Some(page.id.as_str()) == id.as_str());
    let titled = |title: &str| Some(if title.is_empty() { "Untitled" } else { title }.to_string());
    let database = |id: &Value| {
        id.as_str()
            .and_then(|id| ws.read_schema(id).ok())
            .map(|schema| schema.name)
    };
    // The first page that shows a database is where its rows are seen.
    let shown_on = |db: &Value| {
        pages
            .iter()
            .find(|page| page.kind == "database" && page.database.as_deref() == db.as_str())
            .map(|page| page.id.clone())
    };
    let about_page = |did: &str, id: &Value, changed: bool| Step {
        did: did.to_string(),
        what: page(id).and_then(|page| titled(&page.title)),
        page: page(id).map(|page| page.id.clone()),
        changed,
        ..Step::default()
    };
    let about_database = |did: String, db: &Value, changed: bool| Step {
        did,
        what: database(db),
        page: shown_on(db),
        changed,
        ..Step::default()
    };
    let only = |did: &str| Step {
        did: did.to_string(),
        ..Step::default()
    };
    let mut step = match tool {
        "list_pages" => only("Looked through the pages"),
        "search" => Step {
            what: input["query"].as_str().map(str::to_string),
            ..only("Searched for")
        },
        "read_page" => about_page("Read", &input["id"], false),
        "create_page" => Step {
            // Before it exists (or when it couldn't be made) there's only
            // the title that was asked for.
            what: input["title"].as_str().and_then(titled),
            ..about_page("Created", &result["id"], true)
        },
        "update_page" => about_page("Changed", &input["id"], true),
        "show_page" => about_page("Opened", &input["id"], false),
        "move_page" => about_page("Moved", &input["id"], true),
        // Gone by now: its title is in the result.
        "delete_page" | "delete_skill" => Step {
            what: result["title"].as_str().and_then(titled),
            changed: true,
            ..only("Moved to the Trash")
        },
        "list_trash" => only("Looked in the Trash"),
        "restore_from_trash" => Step {
            what: result["title"].as_str().and_then(titled),
            // A page (or a row) to open once it's back.
            page: page(&result["id"]).map(|page| page.id.clone()),
            changed: true,
            ..only("Restored")
        },
        "add_file" => about_page("Added a file to", &input["page"], true),
        "update_space" => Step {
            what: input["name"].as_str().map(str::to_string),
            changed: true,
            ..only(if input["name"].is_string() {
                "Renamed the space to"
            } else {
                "Changed the space's icon"
            })
        },
        "list_backlinks" => about_page("Looked for links to", &input["id"], false),
        "list_databases" => only("Looked through the databases"),
        "create_database" => Step {
            what: input["name"].as_str().map(str::to_string),
            page: page(&result["page"]).map(|page| page.id.clone()),
            changed: true,
            ..only("Created the database")
        },
        "add_rows" => {
            let did = match input["rows"].as_array().map_or(0, Vec::len) {
                1 => "Added a row to".to_string(),
                n => format!("Added {n} rows to"),
            };
            about_database(did, &input["database"], true)
        }
        "update_row" => about_page("Changed the row", &input["row"], true),
        "add_column" => about_database("Added a column to".to_string(), &input["database"], true),
        "update_column" => about_database("Changed a column of".to_string(), &input["database"], true),
        "rename_database" => about_database("Renamed the database to".to_string(), &input["database"], true),
        "set_view" => about_page("Set up a view of", &input["page"], true),
        "move_row" => about_page("Moved the card", &input["row"], true),
        "query_database" => about_database("Read the database".to_string(), &input["database"], false),
        // The agent itself, which has no page to open (yet).
        "create_agent" => Step {
            what: input["name"].as_str().map(str::to_string),
            changed: true,
            ..only("Made the agent")
        },
        "update_agent" => Step {
            changed: true,
            ..only(match input["name"].as_str() {
                Some(_) => "Renamed itself",
                None => "Changed what it does",
            })
        },
        "write_skill" => Step {
            what: input["title"].as_str().map(str::to_string),
            changed: true,
            ..only(if result["new"] == false {
                "Changed the skill"
            } else {
                "Added the skill"
            })
        },
        "update_notes" => Step {
            changed: true,
            ..only(if input["add"].is_string() {
                "Added a note"
            } else {
                "Changed its notes"
            })
        },
        // What it has for the person, which the Inbox shows.
        "report" => Step {
            what: input["title"].as_str().map(str::to_string),
            changed: true,
            ..only(if result["did"] == "made" {
                "Put in the Inbox"
            } else {
                "Updated in the Inbox"
            })
        },
        "list_reports" => only("Looked through its Inbox items"),
        "withdraw" => Step {
            changed: true,
            ..only("Took an item out of the Inbox")
        },
        other => match on_device(other, input) {
            Some((_, did, what)) => Step {
                // A file by its name: the folder is in what was asked.
                what: what.map(|what| match other {
                    "Read" | "Write" | "Edit" => what.rsplit(['/', '\\']).next().unwrap_or(&what).to_string(),
                    _ => shortened(&what),
                }),
                ..only(did)
            },
            None => only(other),
        },
    };
    if failed {
        step.failed = true;
        step.changed = false;
    }
    step
}

/// `text` on one line, cut at [`STEP_WHAT`] characters.
fn shortened(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match line.char_indices().nth(STEP_WHAT) {
        Some((end, _)) => format!("{}…", &line[..end]),
        None => line,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::{For, Server};
    use serde_json::json;
    use std::sync::Arc;

    /// A workspace, changed through the tools themselves, so the steps are
    /// made from what the tools really take and give.
    struct Space {
        server: Server,
        dir: tempfile::TempDir,
    }

    impl Space {
        fn new() -> Self {
            Self::working_for(For::Anyone)
        }

        fn working_for(who: For) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let git = Arc::new(crate::git::find_git().unwrap());
            docsync::SyncEngine::init(
                git,
                dir.path(),
                docsync::SyncConfig::new("laptop"),
                Arc::new(docsync::SystemClock),
            )
            .unwrap();
            Self {
                server: Server::open(dir.path(), who).unwrap(),
                dir,
            }
        }

        /// Call a tool, as an agent would, and make the step for it.
        fn call(&mut self, tool: &str, input: Value) -> (Step, Value) {
            let message = json!({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": tool, "arguments": input },
            });
            let reply = self.server.handle(&message.to_string()).unwrap();
            let result = &reply["result"];
            let text: Vec<&str> = result["content"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|block| block["text"].as_str())
                .collect();
            let text = text.join("\n");
            let failed = result["isError"] == true;
            let ws = Workspace::new(self.dir.path());
            (
                step(&ws, tool, &input, &text, failed),
                serde_json::from_str(&text).unwrap_or_default(),
            )
        }
    }

    fn did(did: &str, what: Option<&str>) -> Step {
        Step {
            did: did.into(),
            what: what.map(str::to_string),
            ..Step::default()
        }
    }

    #[test]
    fn pages_read_made_and_changed() {
        let mut space = Space::new();
        let (created, result) = space.call("create_page", json!({"title": "Roadmap", "text": "Soon."}));
        let id = result["id"].as_str().unwrap().to_string();
        assert_eq!(
            created,
            Step {
                page: Some(id.clone()),
                changed: true,
                ..did("Created", Some("Roadmap"))
            }
        );

        let (read, _) = space.call("read_page", json!({"id": id}));
        assert_eq!(
            read,
            Step {
                page: Some(id.clone()),
                ..did("Read", Some("Roadmap"))
            }
        );

        // Renamed in the same call: the step has the new title.
        let (changed, _) = space.call(
            "update_page",
            json!({"id": id, "title": "Plan", "append": "Later."}),
        );
        assert_eq!(
            changed,
            Step {
                page: Some(id.clone()),
                changed: true,
                ..did("Changed", Some("Plan"))
            }
        );

        // Shown in the window: nothing changed. (Here nobody has the
        // workspace open, which is for the tool to say, not the step.)
        let ws = Workspace::new(space.dir.path());
        assert_eq!(
            step(&ws, "show_page", &json!({"id": id}), "{}", false),
            Step {
                page: Some(id.clone()),
                ..did("Opened", Some("Plan"))
            }
        );

        let (links, _) = space.call("list_backlinks", json!({"id": id}));
        assert_eq!(links.did, "Looked for links to");
        assert_eq!(links.page, Some(id));

        assert_eq!(
            space.call("list_pages", json!({})).0,
            did("Looked through the pages", None)
        );
        assert_eq!(
            space.call("search", json!({"query": "later"})).0,
            did("Searched for", Some("later"))
        );
        let (untitled, _) = space.call("create_page", json!({"title": ""}));
        assert_eq!(untitled.what.as_deref(), Some("Untitled"));
    }

    #[test]
    fn databases_and_their_rows() {
        let mut space = Space::new();
        let (created, result) = space.call(
            "create_database",
            json!({"name": "Tasks", "columns": [{"name": "Done", "type": "checkbox"}]}),
        );
        let db = result["database"].as_str().unwrap().to_string();
        let page = result["page"].as_str().unwrap().to_string();
        assert_eq!(
            created,
            Step {
                page: Some(page.clone()),
                changed: true,
                ..did("Created the database", Some("Tasks"))
            }
        );

        let (added, result) = space.call(
            "add_rows",
            json!({"database": db, "rows": [{"Name": "Write"}, {"Name": "Review"}]}),
        );
        assert_eq!(
            added,
            Step {
                page: Some(page.clone()),
                changed: true,
                ..did("Added 2 rows to", Some("Tasks"))
            }
        );
        let (one, _) = space.call("add_rows", json!({"database": db, "rows": [{"Name": "Ship"}]}));
        assert_eq!(one.did, "Added a row to");

        let row = result["rows"][0].as_str().unwrap().to_string();
        let (changed, _) = space.call("update_row", json!({"row": row, "cells": {"Done": true}}));
        assert_eq!(
            changed,
            Step {
                page: Some(row),
                changed: true,
                ..did("Changed the row", Some("Write"))
            }
        );

        let (read, _) = space.call("query_database", json!({"database": db}));
        assert_eq!(
            read,
            Step {
                page: Some(page),
                ..did("Read the database", Some("Tasks"))
            }
        );
        assert_eq!(
            space.call("list_databases", json!({})).0,
            did("Looked through the databases", None)
        );
    }

    #[test]
    fn a_refused_call_changed_nothing() {
        let mut space = Space::new();
        let (read, _) = space.call("read_page", json!({"id": "nosuchpage00"}));
        assert_eq!(
            read,
            Step {
                failed: true,
                ..did("Read", None)
            }
        );
        let (created, _) = space.call(
            "create_page",
            json!({"title": "Under nothing", "parent": "nosuchpage00"}),
        );
        assert_eq!(
            created,
            Step {
                failed: true,
                ..did("Created", Some("Under nothing"))
            }
        );
    }

    #[test]
    fn a_tool_this_build_does_not_know_goes_by_its_name() {
        let space = Space::new();
        let ws = Workspace::new(space.dir.path());
        assert_eq!(
            step(&ws, "delete_everything", &json!({}), "", false),
            did("delete_everything", None)
        );
    }

    #[test]
    fn what_it_did_on_the_device() {
        let space = Space::new();
        let ws = Workspace::new(space.dir.path());
        let long = format!("ffmpeg -i in.mov\n  {} out.mp4", "-vf scale=1280:-2 ".repeat(10));
        let ran = step(&ws, "Bash", &json!({ "command": long }), "", false);
        assert_eq!(ran.did, "Ran the command");
        let what = ran.what.unwrap();
        assert!(
            what.starts_with("ffmpeg -i in.mov -vf") && what.ends_with('…'),
            "{what}"
        );
        assert_eq!(what.chars().count(), STEP_WHAT + 1);
        assert_eq!(
            step(
                &ws,
                "Write",
                &json!({ "file_path": "/Users/ada/Videos/cut.txt" }),
                "",
                false
            ),
            did("Wrote the file", Some("cut.txt"))
        );
        assert_eq!(
            step(&ws, "WebSearch", &json!({ "query": "ffmpeg crop" }), "", true),
            Step {
                failed: true,
                ..did("Searched the web for", Some("ffmpeg crop"))
            }
        );
    }

    #[test]
    fn asking_says_all_of_what_it_wants() {
        let command = "rm -rf ~/Videos/old && echo done";
        assert_eq!(
            asking(
                "r1".into(),
                "Bash",
                &json!({ "command": command }),
                Some("Tidy up".into())
            ),
            Asking {
                id: "r1".into(),
                does: "Run the command".into(),
                what: Some(command.into()),
                why: Some("Tidy up".into()),
            }
        );
        assert_eq!(asking("r2".into(), "Odd", &json!({}), None).does, "Use Odd");
    }

    #[test]
    fn an_agent_made_and_changed() {
        let mut space = Space::working_for(For::NewAgent);
        let changed = |what_it_did: &str, what: Option<&str>| Step {
            changed: true,
            ..did(what_it_did, what)
        };
        let (made, _) = space.call(
            "create_agent",
            json!({"name": "Script coach", "description": "Helps with scripts."}),
        );
        assert_eq!(made, changed("Made the agent", Some("Script coach")));
        let skill = json!({"id": "check-hook", "title": "Check the hook", "description": "", "instructions": "Read it."});
        assert_eq!(
            space.call("write_skill", skill.clone()).0,
            changed("Added the skill", Some("Check the hook"))
        );
        assert_eq!(
            space.call("write_skill", skill).0,
            changed("Changed the skill", Some("Check the hook"))
        );
        assert_eq!(
            space.call("delete_skill", json!({"id": "check-hook"})).0,
            changed("Moved to the Trash", Some("Check the hook"))
        );
        assert_eq!(
            space.call("list_trash", json!({})).0,
            did("Looked in the Trash", None)
        );
        let (_, trash) = space.call("list_trash", json!({}));
        let key = trash["items"][0]["key"].clone();
        assert_eq!(
            space.call("restore_from_trash", json!({"key": key})).0,
            changed("Restored", Some("Check the hook"))
        );
        assert_eq!(
            space.call("update_agent", json!({"name": "Coach"})).0,
            changed("Renamed itself", None)
        );
        assert_eq!(
            space.call("update_agent", json!({"description": "Coaches."})).0,
            changed("Changed what it does", None)
        );
        assert_eq!(
            space.call("update_notes", json!({"add": "Be brief."})).0,
            changed("Added a note", None)
        );
        assert_eq!(
            space.call("update_notes", json!({"text": ""})).0,
            changed("Changed its notes", None)
        );

        // What it leaves in the Inbox.
        let report = json!({"name": "hook", "title": "Which hook?"});
        assert_eq!(
            space.call("report", report.clone()).0,
            changed("Put in the Inbox", Some("Which hook?"))
        );
        let later = json!({"name": "hook", "title": "Which hook, of three?"});
        assert_eq!(
            space.call("report", later).0,
            changed("Updated in the Inbox", Some("Which hook, of three?"))
        );
        assert_eq!(
            space
                .call("withdraw", json!({"name": "hook", "why": "Settled."}))
                .0,
            changed("Took an item out of the Inbox", None)
        );
    }

    #[test]
    fn pages_moved_and_databases_reshaped() {
        let mut space = Space::new();
        let (_, result) = space.call("create_page", json!({"title": "Plan"}));
        let plan = result["id"].as_str().unwrap().to_string();
        let (_, result) = space.call("create_page", json!({"title": "Notes"}));
        let notes = result["id"].as_str().unwrap().to_string();
        let on_page = |done: &str, what: &str, page: &str| Step {
            page: Some(page.to_string()),
            changed: true,
            ..did(done, Some(what))
        };
        assert_eq!(
            space.call("move_page", json!({"id": notes, "parent": plan})).0,
            on_page("Moved", "Notes", &notes)
        );
        let old = space.call("create_page", json!({"title": "Old"})).1["id"].clone();
        assert_eq!(
            space.call("delete_page", json!({"id": old})).0,
            Step {
                changed: true,
                ..did("Moved to the Trash", Some("Old"))
            }
        );
        let (_, trash) = space.call("list_trash", json!({}));
        let key = trash["items"][0]["key"].clone();
        assert_eq!(
            space.call("restore_from_trash", json!({"key": key})).0,
            on_page("Restored", "Old", old.as_str().unwrap())
        );

        let (_, result) = space.call(
            "create_database",
            json!({"name": "Tasks", "columns": [{"name": "Status", "type": "select"}]}),
        );
        let db = result["database"].as_str().unwrap().to_string();
        let page = result["page"].as_str().unwrap().to_string();
        assert_eq!(
            space
                .call(
                    "add_column",
                    json!({"database": db, "name": "Due", "type": "date"})
                )
                .0,
            on_page("Added a column to", "Tasks", &page)
        );
        assert_eq!(
            space.call("set_view", json!({"page": page, "type": "board"})).0,
            on_page("Set up a view of", "Tasks", &page)
        );
        assert_eq!(
            space
                .call("rename_database", json!({"database": db, "name": "Work"}))
                .0,
            on_page("Renamed the database to", "Work", &page)
        );
        assert_eq!(
            space.call("update_space", json!({"name": "Studio"})).0,
            Step {
                changed: true,
                ..did("Renamed the space to", Some("Studio"))
            }
        );
    }
}
