//! Inbox items: what an agent has for a person (`docs/agents-design.md`,
//! "Inbox items").
//!
//! ```text
//! agents/<agent>/inbox/<item>.json
//! ```
//!
//! An item belongs to its agent, which writes it as a report and keeps it
//! up to date: a report under the name of an item that's still open updates
//! that item. A person only closes one: by marking it done, or by answering
//! the one decision it may carry, which goes to the agent. What the agent
//! writes and what a person does are fields of their own, so a device that
//! reports and one that closes never conflict in a sync.

use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::agent::is_skill_id;
use crate::workspace::{Workspace, list_ids, new_id};
use crate::{Error, Result};

pub const AGENT_INBOX: &str = "inbox";

/// An Inbox item, from its file.
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub id: String,
    /// The agent's own name for it, which a later report finds it by.
    pub name: String,
    pub title: String,
    /// One line for lists: "23 new: 14 archived, 6 drafts".
    pub summary: String,
    /// Why it waits for a person; one without is only to read.
    pub needs: Option<String>,
    /// The pages it is about, by id.
    pub about: Vec<String>,
    /// What it shows, as the agent wrote it: the window draws the kinds it
    /// knows.
    pub blocks: Vec<Value>,
    /// The one thing it asks of a person, as the agent wrote it: a
    /// question with options to choose from, a typed answer, or both.
    pub decision: Option<Value>,
    /// What a person answered, which closed it.
    pub answer: Option<Value>,
    /// What the last update changed, in the agent's words.
    pub changed: Option<String>,
    /// Seconds since the Unix epoch.
    pub made: i64,
    pub updated: i64,
    pub closed: Option<Closed>,
}

/// How an item left the Inbox.
#[derive(Debug, Clone, PartialEq)]
pub struct Closed {
    /// Seconds since the Unix epoch.
    pub at: i64,
    /// The agent withdrew it; else a person marked it done.
    pub by_agent: bool,
    /// The agent's reason for withdrawing it.
    pub why: Option<String>,
    /// The item's `updated` when it was closed: what the close covers.
    pub updated: i64,
}

impl Item {
    /// Whether it's in the Inbox. A close covers the update it was made
    /// on: an update from another device that crossed it, which the person
    /// never saw, brings the item back.
    pub fn is_open(&self) -> bool {
        self.closed
            .as_ref()
            .is_none_or(|closed| closed.updated != self.updated)
    }

    /// Read an item. `None` when it's no item: no name, title or times.
    pub fn from_json(id: &str, value: &Value) -> Option<Item> {
        let text = |key: &str| value[key].as_str().map(String::from);
        let closed = &value["closed"];
        Some(Item {
            id: id.to_string(),
            name: text("name")?,
            title: text("title")?,
            summary: text("summary").unwrap_or_default(),
            needs: text("needs"),
            about: value["about"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|about| about["page"].as_str().map(String::from))
                .collect(),
            blocks: value["blocks"].as_array().cloned().unwrap_or_default(),
            decision: value.get("decision").filter(|d| d.is_object()).cloned(),
            answer: value.get("answer").filter(|a| a.is_object()).cloned(),
            changed: text("changed"),
            made: value["made"].as_i64()?,
            updated: value["updated"].as_i64()?,
            closed: closed["at"].as_i64().map(|at| Closed {
                at,
                by_agent: closed["by"] == "agent",
                why: closed["why"].as_str().map(String::from),
                updated: closed["updated"].as_i64().unwrap_or_default(),
            }),
        })
    }
}

/// What an agent reports: an item to make, or an open one to update.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Report {
    pub name: String,
    pub title: String,
    pub summary: String,
    pub needs: Option<String>,
    pub about: Vec<String>,
    pub blocks: Vec<Value>,
    pub decision: Option<Value>,
    /// For an update: what it changes.
    pub changed: Option<String>,
}

impl Report {
    /// The fields a report writes, with `null` for those it doesn't have,
    /// so writing them removes them from the file. `changed` isn't one:
    /// it says how this report differs from the one before.
    fn fields(&self) -> Map<String, Value> {
        let about: Vec<Value> = self.about.iter().map(|page| json!({ "page": page })).collect();
        let fields = json!({
            "name": self.name,
            "title": self.title,
            "summary": self.summary,
            "needs": self.needs,
            "about": about,
            "blocks": self.blocks,
            "decision": self.decision,
        });
        match fields {
            Value::Object(map) => map,
            _ => unreachable!("an object"),
        }
    }
}

/// What a report did.
#[derive(Debug, Clone, PartialEq)]
pub struct Reported {
    pub id: String,
    /// It made an item; else it found an open one by that name.
    pub new: bool,
    /// The file was written: not when an open item says the same already.
    pub written: bool,
}

/// Whether `name` can name an item: what a skill's id allows, lowercase
/// letters, digits and single hyphens.
pub fn is_item_name(name: &str) -> bool {
    is_skill_id(name)
}

impl Workspace {
    /// Put `report` in the agent's Inbox at `now`: it updates the agent's
    /// open item by that name, or makes a new one when there's none. An
    /// item that was closed is never written again.
    pub fn report(&self, agent: &str, report: &Report, now: i64) -> Result<Reported> {
        let mut open = self.open_items(agent, &report.name)?.into_iter();
        let fields = report.fields();
        let Some(item) = open.next() else {
            let id = new_id();
            let mut file = fields;
            file.retain(|_, value| !value.is_null());
            file.extend([
                ("id".into(), id.as_str().into()),
                ("made".into(), now.into()),
                ("updated".into(), now.into()),
            ]);
            self.write_json(&self.item_path(agent, &id)?, &Value::Object(file))?;
            return Ok(Reported {
                id,
                new: true,
                written: true,
            });
        };
        // Two devices each made one under this name before they synced:
        // the newest carries on.
        for extra in open {
            self.close(agent, &extra, now, true, Some("Joined with a newer item"))?;
        }
        let path = self.item_path(agent, &item.id)?;
        let on_disk = self.read_json(&path)?;
        let same = fields
            .iter()
            .all(|(key, value)| on_disk.get(key).unwrap_or(&Value::Null) == value);
        if !same {
            self.update_json(&path, |file| {
                for (key, value) in fields {
                    match value {
                        Value::Null => file.remove(&key),
                        value => file.insert(key, value),
                    };
                }
                match &report.changed {
                    Some(changed) => file.insert("changed".into(), changed.as_str().into()),
                    None => file.remove("changed"),
                };
                // An answer that crossed it was to what the item said before.
                file.remove("answer");
                // Always newer, so a close that crossed it doesn't cover it.
                file.insert("updated".into(), now.max(item.updated + 1).into());
            })?;
        }
        Ok(Reported {
            id: item.id,
            new: false,
            written: !same,
        })
    }

    /// The agent withdraws its open item named `name`, as nothing in it
    /// needs a person any more. Whether there was one.
    pub fn withdraw_item(&self, agent: &str, name: &str, why: &str, now: i64) -> Result<bool> {
        let open = self.open_items(agent, name)?;
        for item in &open {
            self.close(agent, item, now, true, Some(why))?;
        }
        Ok(!open.is_empty())
    }

    /// A person marks the item done, on any device: only `closed` changes.
    pub fn close_item(&self, agent: &str, id: &str, now: i64) -> Result<()> {
        let item = self.read_item(agent, id)?;
        self.close(agent, &item, now, false, None)
    }

    /// A person answers the item's decision, on any device: it's closed,
    /// with the answer on it.
    pub fn answer_item(&self, agent: &str, id: &str, answer: Value, now: i64) -> Result<()> {
        let item = self.read_item(agent, id)?;
        let closed = json!({ "at": now, "by": "person", "updated": item.updated });
        self.update_json(&self.item_path(agent, id)?, |file| {
            file.insert("answer".into(), answer);
            file.insert("closed".into(), closed);
        })
    }

    /// Put an answered item back in the Inbox, unanswered: its answer
    /// didn't reach the agent.
    pub fn unanswer_item(&self, agent: &str, id: &str) -> Result<()> {
        self.update_json(&self.item_path(agent, id)?, |file| {
            file.remove("answer");
            file.remove("closed");
        })
    }

    fn close(&self, agent: &str, item: &Item, now: i64, by_agent: bool, why: Option<&str>) -> Result<()> {
        let mut closed = json!({
            "at": now,
            "by": if by_agent { "agent" } else { "person" },
            "updated": item.updated,
        });
        if let Some(why) = why {
            closed["why"] = why.into();
        }
        self.update_json(&self.item_path(agent, &item.id)?, |file| {
            file.insert("closed".into(), closed);
        })
    }

    pub fn read_item(&self, agent: &str, id: &str) -> Result<Item> {
        let path = self.item_path(agent, id)?;
        Item::from_json(id, &self.read_json(&path)?).ok_or_else(|| Error::InvalidData {
            path: path.display().to_string(),
            message: "not an Inbox item".into(),
        })
    }

    /// The agent's items, open and closed, the last updated first. Files
    /// that can't be read as one are left out.
    pub fn list_items(&self, agent: &str) -> Result<Vec<Item>> {
        let ids = list_ids(&self.agent_dir(agent).join(AGENT_INBOX), None)?;
        let mut items: Vec<Item> = ids
            .iter()
            .filter_map(|id| self.read_item(agent, id).ok())
            .collect();
        items.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
        Ok(items)
    }

    /// The agent's open items named `name`, the last updated first: one,
    /// unless two devices each made one before they synced.
    fn open_items(&self, agent: &str, name: &str) -> Result<Vec<Item>> {
        let mut items = self.list_items(agent)?;
        items.retain(|item| item.is_open() && item.name == name);
        Ok(items)
    }

    /// An item's file. Its id can come from the window and names a file,
    /// so only letters and digits will do.
    fn item_path(&self, agent: &str, id: &str) -> Result<PathBuf> {
        let path = self.agent_dir(agent).join(AGENT_INBOX).join(format!("{id}.json"));
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(Error::InvalidData {
                path: path.display().to_string(),
                message: format!("{id:?} can't be an item's id"),
            });
        }
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace() -> (tempfile::TempDir, Workspace, String) {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let agent = ws.create_agent("Email", "").unwrap();
        (dir, ws, agent)
    }

    fn replies(title: &str) -> Report {
        Report {
            name: "replies".into(),
            title: title.into(),
            summary: "23 new: 14 archived, 6 drafts".into(),
            needs: Some("Sending an email asks first".into()),
            about: vec!["p1".into()],
            blocks: vec![json!({ "type": "text", "text": "Three need a decision." })],
            decision: None,
            changed: None,
        }
    }

    #[test]
    fn a_report_makes_an_item_and_reads_back() {
        let (_dir, ws, agent) = workspace();
        let reported = ws.report(&agent, &replies("6 replies to approve"), 100).unwrap();
        assert!(reported.new && reported.written);
        let item = ws.read_item(&agent, &reported.id).unwrap();
        assert_eq!(
            (item.name.as_str(), item.title.as_str(), item.made, item.updated),
            ("replies", "6 replies to approve", 100, 100)
        );
        assert_eq!(item.needs.as_deref(), Some("Sending an email asks first"));
        assert_eq!(item.about, ["p1"]);
        assert_eq!(item.blocks, replies("").blocks);
        assert!(item.is_open());
        assert_eq!(ws.list_items(&agent).unwrap(), [item]);
    }

    #[test]
    fn a_report_under_an_open_items_name_updates_it() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies to approve"), 100).unwrap();
        let mut later = replies("9 replies to approve");
        later.needs = None;
        later.changed = Some("4 new since 8:00".into());
        let second = ws.report(&agent, &later, 200).unwrap();
        assert_eq!(
            (second.id.as_str(), second.new, second.written),
            (first.id.as_str(), false, true)
        );
        let item = ws.read_item(&agent, &first.id).unwrap();
        assert_eq!(
            (item.title.as_str(), item.made, item.updated),
            ("9 replies to approve", 100, 200)
        );
        assert_eq!(
            (item.needs, item.changed.as_deref()),
            (None, Some("4 new since 8:00"))
        );
        assert_eq!(ws.list_items(&agent).unwrap().len(), 1);

        // Another name is another item.
        let mut other = replies("Weekly numbers");
        other.name = "weekly".into();
        assert!(ws.report(&agent, &other, 300).unwrap().new);
    }

    #[test]
    fn the_same_report_again_writes_nothing() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies to approve"), 100).unwrap();
        let mut again = replies("6 replies to approve");
        again.changed = Some("Nothing".into());
        let second = ws.report(&agent, &again, 200).unwrap();
        assert!(!second.new && !second.written);
        let item = ws.read_item(&agent, &first.id).unwrap();
        assert_eq!((item.updated, item.changed), (100, None));
    }

    #[test]
    fn an_update_drops_the_line_on_what_the_one_before_changed() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies"), 100).unwrap();
        let mut later = replies("7 replies");
        later.changed = Some("1 new".into());
        ws.report(&agent, &later, 200).unwrap();
        // The same second: still newer than what was there.
        ws.report(&agent, &replies("8 replies"), 200).unwrap();
        let item = ws.read_item(&agent, &first.id).unwrap();
        assert_eq!((item.updated, item.changed), (201, None));
    }

    #[test]
    fn a_closed_item_is_never_written_again() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies to approve"), 100).unwrap();
        ws.close_item(&agent, &first.id, 150).unwrap();
        let done = ws.read_item(&agent, &first.id).unwrap();
        assert!(!done.is_open());
        let closed = done.closed.unwrap();
        assert_eq!((closed.at, closed.by_agent, closed.updated), (150, false, 100));

        let second = ws.report(&agent, &replies("2 replies to approve"), 200).unwrap();
        assert!(second.new);
        assert_eq!(
            ws.read_item(&agent, &first.id).unwrap().title,
            "6 replies to approve"
        );
        let titles: Vec<String> = ws
            .list_items(&agent)
            .unwrap()
            .into_iter()
            .map(|i| i.title)
            .collect();
        assert_eq!(titles, ["2 replies to approve", "6 replies to approve"]);
    }

    #[test]
    fn an_answer_closes_the_item_and_one_that_did_not_arrive_reopens_it() {
        let (_dir, ws, agent) = workspace();
        let mut asks = replies("Which hook?");
        asks.decision =
            Some(json!({ "question": "Which one?", "options": [{ "label": "A" }, { "label": "B" }] }));
        let id = ws.report(&agent, &asks, 100).unwrap().id;
        assert_eq!(ws.read_item(&agent, &id).unwrap().decision, asks.decision);

        ws.answer_item(&agent, &id, json!({ "options": ["A"] }), 150)
            .unwrap();
        let answered = ws.read_item(&agent, &id).unwrap();
        assert!(!answered.is_open());
        assert_eq!(answered.answer, Some(json!({ "options": ["A"] })));
        // What the agent reports next is another item.
        assert!(ws.report(&agent, &replies("Hook rewritten"), 160).unwrap().new);

        ws.unanswer_item(&agent, &id).unwrap();
        let back = ws.read_item(&agent, &id).unwrap();
        assert!(back.is_open());
        assert_eq!((back.answer, back.closed), (None, None));

        // A decision that's gone from the report is gone from the item.
        ws.withdraw_item(&agent, "replies", "Settled", 170).unwrap();
        ws.report(&agent, &asks, 180).unwrap();
        let later = ws.report(&agent, &replies("No question"), 190).unwrap();
        assert_eq!(ws.read_item(&agent, &later.id).unwrap().decision, None);
    }

    #[test]
    fn the_agent_withdraws_an_item_by_name() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies to approve"), 100).unwrap();
        assert!(
            ws.withdraw_item(&agent, "replies", "You answered them all", 150)
                .unwrap()
        );
        let closed = ws.read_item(&agent, &first.id).unwrap().closed.unwrap();
        assert!(closed.by_agent);
        assert_eq!(closed.why.as_deref(), Some("You answered them all"));
        assert!(!ws.withdraw_item(&agent, "replies", "Again", 160).unwrap());
    }

    #[test]
    fn a_close_covers_only_the_update_it_was_made_on() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies"), 100).unwrap();
        let path = ws.item_path(&agent, &first.id).unwrap();
        // As a sync merges a person's "Done" on another device into an
        // item this device updated meanwhile.
        ws.report(&agent, &replies("9 replies"), 200).unwrap();
        ws.update_json(&path, |file| {
            file.insert(
                "closed".into(),
                json!({ "at": 150, "by": "person", "updated": 100 }),
            );
        })
        .unwrap();
        assert!(ws.read_item(&agent, &first.id).unwrap().is_open());
        // The next report carries on with it.
        assert!(!ws.report(&agent, &replies("10 replies"), 300).unwrap().new);
    }

    #[test]
    fn two_open_items_under_one_name_become_one() {
        let (_dir, ws, agent) = workspace();
        let first = ws.report(&agent, &replies("6 replies"), 100).unwrap();
        // As when another device made one under the same name before it
        // synced.
        let other = ws.item_path(&agent, "other1").unwrap();
        ws.write_json(
            &other,
            &json!({ "name": "replies", "title": "3 replies", "made": 120, "updated": 120 }),
        )
        .unwrap();
        let updated = ws.report(&agent, &replies("9 replies"), 200).unwrap();
        assert_eq!(updated.id, "other1");
        let old = ws.read_item(&agent, &first.id).unwrap();
        assert!(!old.is_open() && old.closed.unwrap().by_agent);
    }

    #[test]
    fn a_file_that_is_no_item_is_left_out_and_fields_it_does_not_know_stay() {
        let (_dir, ws, agent) = workspace();
        let odd = ws.item_path(&agent, "odd").unwrap();
        ws.write_json(&odd, &json!({ "title": "No name" })).unwrap();
        assert!(ws.list_items(&agent).unwrap().is_empty());
        assert!(ws.read_item(&agent, "../agent").is_err());

        let first = ws.report(&agent, &replies("6 replies"), 100).unwrap();
        let path = ws.item_path(&agent, &first.id).unwrap();
        ws.update_json(&path, |file| {
            file.insert("answers".into(), json!({ "q1": "a" }));
        })
        .unwrap();
        ws.report(&agent, &replies("7 replies"), 200).unwrap();
        ws.close_item(&agent, &first.id, 300).unwrap();
        assert_eq!(ws.read_json(&path).unwrap()["answers"], json!({ "q1": "a" }));
    }
}
