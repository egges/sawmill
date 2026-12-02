//! Changing what databases and pages hold, and how a database is shown
//! (`tools/columns.rs`, `tools/views.rs`).

use serde_json::{Value, json};

use super::Agent;

const BY: &str = "Claude Code <claude-code@agents.invalid> | ";

fn read(agent: &mut Agent, id: &str) -> Value {
    let blocks = agent.call("read_page", json!({ "id": id })).unwrap();
    serde_json::from_str(&blocks[0]).unwrap()
}

/// A database "Tasks" with a Status column and three rows; its id, its
/// page's and the rows'.
fn tasks(agent: &mut Agent) -> (String, String, Vec<String>) {
    let made = agent.ask(
        "create_database",
        json!({ "name": "Tasks", "columns": [{ "name": "Status", "type": "select", "options": ["Todo", "Done"] }] }),
    );
    let (db, page) = (made["database"].as_str().unwrap(), made["page"].as_str().unwrap());
    let rows = agent.ask(
        "add_rows",
        json!({ "database": db, "rows": [{ "Name": "a", "Status": "Todo" }, { "Name": "b", "Status": "Todo" }, { "Name": "c" }] }),
    );
    let rows = rows["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r.as_str().unwrap().to_string())
        .collect();
    (db.to_string(), page.to_string(), rows)
}

#[test]
fn an_agent_adds_and_changes_columns() {
    let mut agent = Agent::new();
    let (db, _, rows) = tasks(&mut agent);

    agent.ask(
        "add_column",
        json!({ "database": db, "name": "Priority", "type": "select", "options": ["High", " Low", "High"] }),
    );
    assert_eq!(agent.history()[0], format!("{BY}Add “Priority” to “Tasks”"));
    agent.ask(
        "update_row",
        json!({ "row": rows[0], "cells": { "priority": "High" } }),
    );
    let changed = agent.ask(
        "update_column",
        json!({ "database": db, "column": "priority", "name": "Urgency", "options": ["High", "Low", "None"] }),
    );
    assert_eq!(
        changed,
        json!({ "column": "Urgency", "type": "select", "options": ["High", "Low", "None"] })
    );
    agent.ask(
        "update_column",
        json!({ "database": db, "column": "Name", "name": "Task" }),
    );
    agent.ask("rename_database", json!({ "database": db, "name": "Work" }));
    assert_eq!(
        agent.history()[0],
        format!("{BY}Rename database “Tasks” to “Work”")
    );

    let read = agent.ask("query_database", json!({ "database": db }));
    assert_eq!(read["name"], "Work");
    let names: Vec<&str> = read["columns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Task", "Status", "Urgency"]);
    assert_eq!(
        read["rows"][0]["cells"],
        json!({ "Task": "a", "Status": "Todo", "Urgency": "High" })
    );

    for (wrong, why) in [
        (json!({ "database": db, "name": "status" }), "already"),
        (
            json!({ "database": db, "name": "Due", "type": "title" }),
            "isn't a column type",
        ),
        (json!({ "name": "Due" }), "Give a “database”"),
    ] {
        let refused = agent.call("add_column", wrong).unwrap_err();
        assert!(refused.contains(why), "{refused}");
    }
    for (wrong, why) in [
        (
            json!({ "database": db, "column": "Task", "type": "number" }),
            "can't be changed",
        ),
        (
            json!({ "database": db, "column": "Nope", "name": "X" }),
            "no column “Nope”",
        ),
        (
            json!({ "database": db, "column": "Status", "name": "urgency" }),
            "already",
        ),
        (json!({ "database": db, "column": "Status" }), "Nothing to change"),
    ] {
        let refused = agent.call("update_column", wrong).unwrap_err();
        assert!(refused.contains(why), "{refused}");
    }
}

#[test]
fn an_agent_sets_a_pages_properties() {
    let mut agent = Agent::new();
    let plan = agent.ask("create_page", json!({ "title": "Plan" }))["id"]
        .as_str()
        .unwrap()
        .to_string();

    // New properties take their type from their value.
    agent.ask(
        "update_page",
        json!({ "id": plan, "properties": { "Due": "2026-12-24", "Budget": 1200, "Owner": "Anna", "Signed": false } }),
    );
    assert_eq!(
        read(&mut agent, &plan)["properties"],
        json!({ "Due": "2026-12-24", "Budget": 1200, "Owner": "Anna", "Signed": false })
    );
    agent.ask(
        "add_column",
        json!({ "page": plan, "name": "Stage", "type": "select", "options": ["Draft", "Final"] }),
    );
    agent.ask(
        "update_page",
        json!({ "id": plan, "properties": { "stage": "Draft", "Owner": null } }),
    );
    let properties = read(&mut agent, &plan)["properties"].clone();
    assert_eq!(properties["Stage"], "Draft");
    assert_eq!(properties["Owner"], Value::Null);
    agent.ask(
        "update_column",
        json!({ "page": plan, "column": "Budget", "name": "Budget (€)" }),
    );
    assert_eq!(read(&mut agent, &plan)["properties"]["Budget (€)"], 1200);

    // A value that doesn't fit changes nothing, the title included.
    let refused = agent
        .call(
            "update_page",
            json!({ "id": plan, "title": "X", "properties": { "Budget (€)": "lots" } }),
        )
        .unwrap_err();
    assert!(refused.contains("a number"), "{refused}");
    assert_eq!(read(&mut agent, &plan)["title"], "Plan");
    assert!(
        agent
            .call(
                "update_page",
                json!({ "id": plan, "properties": { "Nope": null } })
            )
            .is_err()
    );

    // A row's properties are its cells.
    let (_, _, rows) = tasks(&mut agent);
    agent.ask(
        "update_page",
        json!({ "id": rows[0], "properties": { "Status": "Done" } }),
    );
    assert_eq!(read(&mut agent, &rows[0])["properties"]["Status"], "Done");
    assert!(
        agent
            .call(
                "update_page",
                json!({ "id": rows[0], "properties": { "Nope": 1 } })
            )
            .is_err()
    );
}

#[test]
fn an_agent_shows_a_database_as_a_board_and_orders_its_cards() {
    let mut agent = Agent::new();
    let made = agent.ask(
        "create_database",
        json!({
            "name": "Pipeline",
            "columns": [{ "name": "Stage", "type": "select", "options": ["Idea", "Script", "Edit"] }],
            "view": { "type": "board", "name": "By stage", "group_by": "stage" },
        }),
    );
    let page = made["page"].as_str().unwrap().to_string();
    assert_eq!(
        read(&mut agent, &page)["views"],
        json!([{ "name": "By stage", "type": "board", "group_by": "Stage" }])
    );

    let (db, tasks_page, rows) = tasks(&mut agent);
    assert_eq!(
        read(&mut agent, &tasks_page)["views"],
        json!([{ "name": "Table", "type": "table" }])
    );
    let set = agent.ask(
        "set_view",
        json!({ "page": tasks_page, "type": "board", "group_by": "Status" }),
    );
    assert_eq!(
        set["views"],
        json!([{ "name": "Table", "type": "table" }, { "name": "Board", "type": "board", "group_by": "Status" }])
    );
    agent.ask(
        "set_view",
        json!({ "page": tasks_page, "view": "table", "sort_by": "Name", "descending": true }),
    );
    assert_eq!(
        read(&mut agent, &tasks_page)["views"][0],
        json!({ "name": "Table", "type": "table", "sort_by": "Name", "descending": true })
    );
    assert_eq!(
        agent.history()[0],
        format!("{BY}Set up the view “Table” of “Tasks”")
    );

    // Cards in the board's own order; the table keeps the database's.
    agent.ask(
        "move_row",
        json!({ "row": rows[2], "page": tasks_page, "before": rows[0] }),
    );
    agent.ask(
        "move_row",
        json!({ "row": rows[0], "page": tasks_page, "view": "board", "after": rows[1] }),
    );
    let positions: Vec<f64> = rows
        .iter()
        .map(|row| {
            let all = agent.ws().read_rows(&db).unwrap();
            let row = all.iter().find(|r| &r.id == row).unwrap();
            row.view_positions
                .values()
                .next()
                .copied()
                .or(row.position)
                .unwrap()
        })
        .collect();
    // c, b, a
    assert!(
        positions[2] < positions[1] && positions[1] < positions[0],
        "{positions:?}"
    );
    assert_eq!(
        agent.history()[0],
        format!("{BY}Move a card on “Board” of “Tasks”")
    );

    for (tool, wrong, why) in [
        (
            "set_view",
            json!({ "page": tasks_page, "view": "Table", "group_by": "Status" }),
            "Only a board",
        ),
        (
            "set_view",
            json!({ "page": tasks_page, "type": "board", "group_by": "Name" }),
            "select or checkbox",
        ),
        (
            "set_view",
            json!({ "page": tasks_page, "view": "Gantt" }),
            "no view “Gantt”",
        ),
        (
            "set_view",
            json!({ "page": tasks_page, "view": "Board", "name": "table" }),
            "already",
        ),
        (
            "set_view",
            json!({ "page": rows[0], "type": "board" }),
            "doesn't show a database",
        ),
        (
            "move_row",
            json!({ "row": rows[0], "page": tasks_page, "view": "Table", "before": rows[1] }),
            "is a table",
        ),
        (
            "move_row",
            json!({ "row": rows[0], "page": tasks_page }),
            "“before” or “after”",
        ),
        (
            "move_row",
            json!({ "row": rows[0], "page": page, "before": rows[1] }),
            "isn't a row of",
        ),
    ] {
        let refused = agent.call(tool, wrong).unwrap_err();
        assert!(refused.contains(why), "{tool}: {refused}");
    }
    // A board sorted by a column follows that order.
    agent.ask(
        "set_view",
        json!({ "page": tasks_page, "view": "Board", "sort_by": "Name" }),
    );
    let refused = agent
        .call(
            "move_row",
            json!({ "row": rows[0], "page": tasks_page, "before": rows[1] }),
        )
        .unwrap_err();
    assert!(refused.contains("sorted"), "{refused}");
}
