//! Concrete collaboration scenarios between simulated devices: databases,
//! their columns, rows and views.

mod common;

use common::{Net, assert_converged, settle};
use docsync::database::{ColumnChange, ColumnType};
use docsync::{Resolution, Workspace};
use serde_json::json;

#[test]
fn rows_edited_on_different_devices_merge() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name", "status"]).unwrap();
    let r1 =
        a.ws.add_row(&db, json!({"name": "one"}).as_object().unwrap().clone())
            .unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.set_cell(&db, &r1, "status", json!("done")).unwrap();
    let r2 =
        b.ws.add_row(&db, json!({"name": "two"}).as_object().unwrap().clone())
            .unwrap();
    b.ws.set_cell(&db, &r1, "name", json!("one (renamed)")).unwrap();
    a.sync();
    assert!(b.sync().conflicts.is_empty());
    settle(&[&a, &b]);
    assert_eq!(
        serde_json::Value::Object(a.ws.read_row(&db, &r1).unwrap().cells),
        json!({"name": "one (renamed)", "status": "done"})
    );
    assert!(a.ws.row_exists(&db, &r2));
}

#[test]
fn cards_moved_on_different_devices_merge() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name", "status"]).unwrap();
    let r1 = a.ws.add_row(&db, Default::default()).unwrap();
    let r2 = a.ws.add_row(&db, Default::default()).unwrap();
    // Only a row of the database has a place in its views.
    let page = a.ws.create_page("Notes", None).unwrap();
    assert!(a.ws.set_row_view_position(&db, &page, "board", 1.0).is_err());
    a.sync();
    let b = net.device("b");
    // One card moved in two views, another in one, and a cell of a moved card edited.
    a.ws.set_row_view_position(&db, &r1, "board", 5.0).unwrap();
    b.ws.set_row_view_position(&db, &r1, "other", 7.5).unwrap();
    b.ws.set_row_view_position(&db, &r2, "board", 4.0).unwrap();
    b.ws.set_cell(&db, &r1, "status", json!("done")).unwrap();
    a.sync();
    assert!(b.sync().conflicts.is_empty());
    settle(&[&a, &b]);
    for d in [&a, &b] {
        let one = d.ws.read_row(&db, &r1).unwrap();
        assert_eq!(one.view_positions["board"], 5.0);
        assert_eq!(one.view_positions["other"], 7.5);
        assert_eq!(one.cells["status"], "done");
        assert_eq!(d.ws.read_row(&db, &r2).unwrap().view_positions["board"], 4.0);
    }
    assert_converged(&[&a, &b]);
}

#[test]
fn deleting_a_row_that_was_edited_elsewhere_keeps_the_row() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row =
        a.ws.add_row(&db, json!({"name": "x"}).as_object().unwrap().clone())
            .unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.delete_row(&db, &row).unwrap();
    b.ws.set_cell(&db, &row, "name", json!("y")).unwrap();
    a.sync();
    let report = b.sync();
    // A row is a page: it comes back whole, text and all.
    assert_eq!(report.conflicts[0].resolution, Resolution::RestoredDeleted);
    settle(&[&a, &b]);
    assert_eq!(a.ws.read_row(&db, &row).unwrap().cells["name"], "y");
    assert!(a.ws.read_body(&row).is_ok());
}

#[test]
fn deleting_a_database_while_a_row_is_added_elsewhere_restores_the_database() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let r1 =
        a.ws.add_row(&db, json!({"name": "x"}).as_object().unwrap().clone())
            .unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.delete_database(&db).unwrap();
    let r2 =
        b.ws.add_row(&db, json!({"name": "new"}).as_object().unwrap().clone())
            .unwrap();
    a.sync();
    b.sync();
    settle(&[&a, &b]);
    assert!(
        a.ws.database_exists(&db),
        "schema must come back with the new row"
    );
    assert!(a.ws.row_exists(&db, &r1) && a.ws.row_exists(&db, &r2));
    assert_converged(&[&a, &b]);
}

#[test]
fn deleting_a_database_while_a_row_is_edited_elsewhere_restores_every_row() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let edited =
        a.ws.add_row(&db, json!({"name": "x"}).as_object().unwrap().clone())
            .unwrap();
    let untouched =
        a.ws.add_row(&db, json!({"name": "y"}).as_object().unwrap().clone())
            .unwrap();
    a.ws.write_body(&untouched, "Its text\n").unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.delete_database(&db).unwrap();
    b.ws.set_cell(&db, &edited, "name", json!("x2")).unwrap();
    // Swap the order: the deleting device merges this time.
    b.sync();
    a.sync();
    settle(&[&a, &b]);
    for d in [&a, &b] {
        assert!(d.ws.database_exists(&db));
        assert_eq!(d.ws.read_row(&db, &edited).unwrap().cells["name"], "x2");
        assert_eq!(d.ws.read_body(&untouched).unwrap(), "Its text\n");
    }
    assert_converged(&[&a, &b]);
}

#[test]
fn deleting_a_database_while_an_unrelated_page_is_edited_deletes_its_rows() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row = a.ws.add_row(&db, Default::default()).unwrap();
    let page = a.ws.create_page("Notes", None).unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.delete_database(&db).unwrap();
    b.ws.write_body(&page, "Edited\n").unwrap();
    a.sync();
    b.sync();
    settle(&[&a, &b]);
    for d in [&a, &b] {
        assert!(!d.ws.database_exists(&db));
        assert!(!d.ws.page_exists(&row));
    }
    assert_converged(&[&a, &b]);
}

#[test]
fn column_changes_on_different_devices_merge() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name", "status"]).unwrap();
    a.sync();
    let b = net.device("b");
    let due = a.ws.add_column(&db, "Due", ColumnType::Date).unwrap();
    let owner = b.ws.add_column(&db, "Owner", ColumnType::Text).unwrap();
    b.ws.update_column(
        &db,
        "status",
        &ColumnChange {
            name: Some("Status".into()),
            kind: Some(ColumnType::Select),
            options: Some(vec!["Todo".into(), "Done".into()]),
            ..Default::default()
        },
    )
    .unwrap();
    a.ws.update_column(
        &db,
        "name",
        &ColumnChange {
            name: Some("Title".into()),
            ..Default::default()
        },
    )
    .unwrap();
    a.sync();
    assert!(b.sync().conflicts.is_empty());
    settle(&[&a, &b]);
    let schema = a.ws.read_schema(&db).unwrap();
    let names: Vec<&str> = schema.columns.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names[..3], ["Name", "Title", "Status"]);
    assert_eq!(schema.column("status").unwrap().kind, ColumnType::Select);
    assert!(schema.column(&due).is_some() && schema.column(&owner).is_some());
}

#[test]
fn view_changes_on_a_database_page_merge_across_devices() {
    use docsync::database_page::{DatabasePage, Sort, View, ViewType};
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name", "status"]).unwrap();
    let page = a.ws.create_database_page("Tasks", None, Some(&db)).unwrap();
    a.sync();
    let b = net.device("b");
    let read = |ws: &Workspace| DatabasePage::from_meta(&ws.read_page_meta(&page).unwrap()).unwrap();
    let table = read(&a.ws).views[0].clone();

    // A sorts the table; B adds a board. Different fields: both kept.
    let mut sorted = table.clone();
    sorted.sort = Some(Sort {
        column: "name".into(),
        descending: false,
    });
    a.ws.set_page_view(&page, &table.id, Some(&sorted)).unwrap();
    let mut board = View::new("board1", "Board", ViewType::Board, 1.0);
    board.group_by = Some("status".into());
    b.ws.set_page_view(&page, &board.id, Some(&board)).unwrap();
    b.ws.set_title(&page, "Sprint").unwrap();
    a.sync();
    assert!(b.sync().conflicts.is_empty());
    settle(&[&a, &b]);

    let merged = read(&a.ws);
    assert_eq!(merged.database.as_deref(), Some(db.as_str()));
    assert_eq!(merged.views.len(), 2);
    assert_eq!(merged.views[0].sort, sorted.sort);
    assert_eq!(merged.views[1].group_by.as_deref(), Some("status"));
    assert_eq!(a.ws.pages_showing(&db).unwrap(), [page.as_str()]);
    assert_converged(&[&a, &b]);
}

#[test]
fn deleting_a_database_while_a_row_page_is_written_elsewhere_restores_the_database() {
    let net = Net::new();
    let a = net.device("a");
    let db = a.ws.create_database("Tasks", &["name"]).unwrap();
    let row = a.ws.add_row(&db, Default::default()).unwrap();
    a.sync();
    let b = net.device("b");
    a.ws.delete_database(&db).unwrap();
    b.ws.write_body(&row, "Written while it was deleted\n").unwrap();
    a.sync();
    b.sync();
    settle(&[&a, &b]);
    assert!(a.ws.database_exists(&db));
    assert_eq!(a.ws.read_body(&row).unwrap(), "Written while it was deleted\n");
    assert_converged(&[&a, &b]);
}
