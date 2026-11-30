//! Every workspace has an id in workspace.json that stays the same on every
//! device and across renames, and is made once: two devices never make
//! different ones. See "The workspace's id" in docs/sync-design.md.

mod common;

use std::fs;

use common::{Device, Net};
use serde_json::Value;

fn without_id(device: &Device) {
    let path = device.root().join("workspace.json");
    let mut settings: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    settings.as_object_mut().unwrap().remove("id");
    fs::write(&path, serde_json::to_vec_pretty(&settings).unwrap()).unwrap();
    device.commit();
}

#[test]
fn a_new_workspace_has_an_id_every_device_shares() {
    let net = Net::new();
    let a = net.device("a");
    let id = a.ws.id().expect("an id");
    assert_eq!(id.len(), 12);

    let b = net.device("b");
    assert_eq!(b.ws.id().as_deref(), Some(id.as_str()));

    // A rename changes the name only.
    a.ws.set_name("Renamed").unwrap();
    a.sync();
    b.sync();
    assert_eq!(b.ws.name().as_deref(), Some("Renamed"));
    assert_eq!(b.ws.id().as_deref(), Some(id.as_str()));
    let b = net.reopen(b);
    assert_eq!(b.ws.id().as_deref(), Some(id.as_str()));
}

#[test]
fn two_workspaces_have_different_ids() {
    let (one, two) = (Net::new(), Net::new());
    assert_ne!(one.device("a").ws.id(), two.device("a").ws.id());
}

#[test]
fn devices_give_an_older_workspace_the_same_id_without_a_conflict() {
    let net = Net::new();
    let (a, b) = (net.device("a"), net.device("b"));
    // As it was before workspaces had ids, on both.
    without_id(&a);
    without_id(&b);

    // Each gives it an id after its own sync, before hearing of the
    // other's.
    let report = a.sync();
    assert!(report.conflicts.is_empty());
    let id = a.ws.id().expect("an id");
    let report = b.sync();
    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    assert_eq!(b.ws.id().as_deref(), Some(id.as_str()));

    common::settle(&[&a, &b]);
    assert_eq!(a.ws.id().as_deref(), Some(id.as_str()));
    assert_eq!(b.ws.id().as_deref(), Some(id.as_str()));
}

#[test]
fn a_sync_gives_an_id_to_a_workspace_that_came_without_one() {
    let net = Net::new();
    let a = net.device("a");
    let id = a.ws.id().unwrap();
    without_id(&a);
    a.sync();
    assert_eq!(a.ws.id().as_deref(), Some(id.as_str()), "the same id again");
}

#[test]
fn two_devices_starting_one_workspace_end_up_with_one_id() {
    let net = Net::new();
    let a = net.device_unsynced("a");
    let b = net.device_unsynced("b");
    assert_ne!(a.ws.id(), b.ws.id());
    common::settle(&[&a, &b]);
    assert!(a.ws.id().is_some());
    assert_eq!(a.ws.id(), b.ws.id());
}
