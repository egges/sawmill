//! The Trash, for agents: moving a page there, seeing what's in it, and
//! bringing something back (`docsync::trash`). An agent's own skills go
//! there with `delete_skill` (`itself.rs`). Each is one commit in the
//! agent's name, as every change is.
//!
//! An agent restores pages, databases and rows, and its own skills; another
//! agent's skills, or another agent, are left to that agent or the person.
//! A server for nobody in particular (the chat) restores anything.

use docsync::trash::DeletedKind;
use serde_json::{Value, json};

use super::{For, Tools, limit, optional, page_kind, required};
use crate::commands::{CmdResult, text};
use crate::{trash, tree};

pub(super) fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "delete_page",
            "description": "Move a page to the Trash, with the pages under it. A page that shows \
                            a database takes the database and its rows along, unless another page \
                            shows it too; a database row is taken out of its database. Only when \
                            the user asks for it. It can be restored with restore_from_trash, and \
                            by the user from the Trash in the sidebar.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string", "description": "The page's id." } },
                "required": ["id"],
            },
        }),
        json!({
            "name": "list_trash",
            "description": "What's in the Trash, the last deleted first: pages (with the pages \
                            and databases deleted with them), databases, rows, skills and agents. \
                            Each has a key to restore it with, its kind, title, what it was in \
                            (parent and parent_title, when that's still there), when it was \
                            deleted (time, in seconds since 1970) and by whom.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Only items whose title or parent's title contains this, ignoring case." },
                    "limit": { "type": "integer", "description": "How many items at most (50 if left out)." },
                },
            },
        }),
        json!({
            "name": "restore_from_trash",
            "description": "Bring back an item from the Trash, by the key list_trash gave: a page \
                            with what was deleted with it, under its old parent if that's still \
                            there (else at the top level). Only when the user asks for it.",
            "inputSchema": {
                "type": "object",
                "properties": { "key": { "type": "string", "description": "The item's key." } },
                "required": ["key"],
            },
        }),
    ]
}

impl Tools {
    pub(super) fn call_trash(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        Some(match name {
            "delete_page" => self.delete_page(args),
            "list_trash" => self.list_trash(args),
            "restore_from_trash" => self.restore_from_trash(args),
            _ => return None,
        })
    }

    fn delete_page(&mut self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "id")?;
        let ws = self.ws();
        page_kind(&ws, id)?;
        let meta = ws.read_page_meta(id).unwrap_or_default();
        let title = docsync::workspace::page_name(&meta).to_string();
        let what = self.edit(
            &format!("Move page “{}” to the Trash", super::shown(&title)),
            |edit| tree::delete(edit.workspace(), id),
        )?;
        self.seen.remove(id);
        Ok(json!({ "id": id, "title": title, "moved_to_the_trash": what }))
    }

    fn list_trash(&self, args: &Value) -> CmdResult<Value> {
        let query = optional(args, "query").unwrap_or_default().trim().to_lowercase();
        let ws = self.ws();
        let items: Vec<Value> = self
            .engine
            .trash()
            .map_err(text)?
            .into_iter()
            .map(|deleted| trash::item(&ws, deleted))
            .filter(|item| {
                [Some(&item.title), item.parent_title.as_ref()]
                    .into_iter()
                    .flatten()
                    .any(|text| text.to_lowercase().contains(&query))
            })
            .take(limit(args, 50))
            .map(item_json)
            .collect();
        Ok(json!({ "items": items }))
    }

    fn restore_from_trash(&mut self, args: &Value) -> CmdResult<Value> {
        let key = required(args, "key")?;
        let deleted = self
            .engine
            .trash()
            .map_err(text)?
            .into_iter()
            .find(|item| item.key == key)
            .ok_or("There's nothing in the Trash by that key: see list_trash.")?;
        let own = |agent: &str| self.who == For::Anyone || self.who == For::Agent(agent.to_string());
        match deleted.kind {
            DeletedKind::Skill if !own(deleted.parent.as_deref().unwrap_or_default()) => {
                return Err("That's another agent's skill: only it, or the user, can restore it.".into());
            }
            DeletedKind::Agent if !own(&deleted.id) => {
                return Err("Only the user can restore another agent.".into());
            }
            _ => {}
        }
        let message = format!("Restore “{}” from the Trash", super::shown(&deleted.title));
        let restored = self.edit(&message, |edit| edit.restore_deleted(key).map_err(text))?;
        Ok(item_json(trash::item(&self.ws(), restored)))
    }
}

/// An item as the tools give it, by the names they use.
fn item_json(item: trash::TrashItem) -> Value {
    json!({
        "key": item.key,
        "kind": item.kind,
        "id": item.id,
        "title": item.title,
        "parent": item.parent,
        "parent_title": item.parent_title,
        "time": item.time,
        "by": item.by,
    })
}
