//! How pages look and where they are, and what the space is called: a
//! page's icon and display options (which update_page sets), moving a page
//! in the sidebar, and the space's name and icon.

use std::collections::BTreeMap;

use docsync::{Workspace, layout};
use serde_json::{Value, json};

use super::{Tools, optional, page_kind, required};
use crate::commands::{CmdResult, check_icon, text};
use crate::tree;

pub(super) fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "move_page",
            "description": "Move a page, with the pages under it, in the sidebar: under another \
                            page, to the top level, or to another place among the pages beside \
                            it. Database rows aren't moved this way.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The page's id." },
                    "parent": {
                        "type": ["string", "null"],
                        "description": "The id of the page to put it under; \"\" or null for the top level. Left out: it stays under the page it's under.",
                    },
                    "before": { "type": "string", "description": "The id of a page under the same parent to put it just before." },
                    "after": { "type": "string", "description": "The id of a page under the same parent to put it just after." },
                },
                "required": ["id"],
            },
        }),
        json!({
            "name": "update_space",
            "description": "Rename this space (the workspace, on every device), change its icon, \
                            or both.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "icon": {
                        "type": ["string", "null"],
                        "description": "An emoji, or one of the app's Fluent icons by name (“fluent:building”). \"\" or null removes it.",
                    },
                },
            },
        }),
    ]
}

impl Tools {
    pub(super) fn call_arrange(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        Some(match name {
            "move_page" => self.move_page(args),
            "update_space" => self.update_space(args),
            _ => return None,
        })
    }

    fn move_page(&mut self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "id")?;
        let ws = self.ws();
        page_kind(&ws, id)?;
        // Left out: where it is. Null or "": the top level.
        let parent: Option<Option<&str>> = match args.get("parent") {
            None => None,
            Some(Value::Null) => Some(None),
            Some(Value::String(parent)) => Some(Some(parent.as_str()).filter(|p| !p.is_empty())),
            Some(_) => return Err("“parent” is a page's id, or null for the top level.".into()),
        };
        let (before, after) = (optional(args, "before"), optional(args, "after"));
        if before.is_some() && after.is_some() {
            return Err("Give “before” or “after”, not both.".into());
        }
        if parent.is_none() && before.is_none() && after.is_none() {
            return Err("Say where it goes: a “parent”, or a page to put it “before” or “after”.".into());
        }
        let pages = tree::list_pages(&ws).map_err(text)?;
        let page = pages
            .iter()
            .find(|p| p.id == id && p.kind != "row")
            .ok_or("A database row stays in its database: it can't be moved in the sidebar.")?;
        let parent = parent.unwrap_or(page.parent.as_deref());
        let others: Vec<(&str, f64)> = pages
            .iter()
            .filter(|p| p.kind != "row" && p.id != id && p.parent.as_deref() == parent)
            .map(|p| (p.id.as_str(), p.position.unwrap_or(f64::INFINITY)))
            .collect();
        let index = match (before, after) {
            (Some(next), _) => sibling(&others, next)?,
            (_, Some(previous)) => sibling(&others, previous)? + 1,
            _ => others.len(),
        };
        let item = (id, page.position.unwrap_or(f64::INFINITY));
        let positions: BTreeMap<String, Option<f64>> = drop_positions(&others, index, item)
            .into_iter()
            .map(|(id, position)| (id, Some(position)))
            .collect();
        let title = super::shown(&page.title).to_string();
        self.edit(&format!("Move page “{title}”"), |edit| {
            tree::move_page(edit.workspace(), id, parent, &positions)
        })?;
        Ok(json!({ "id": id, "parent": parent }))
    }

    fn update_space(&mut self, args: &Value) -> CmdResult<Value> {
        let name = optional(args, "name").map(str::trim);
        if name.is_some_and(str::is_empty) {
            return Err("The space needs a name.".into());
        }
        let icon = match args.get("icon") {
            None => None,
            Some(Value::Null) => Some(None),
            Some(Value::String(icon)) => Some(Some(icon.trim()).filter(|i| !i.is_empty())),
            Some(_) => return Err("“icon” is text: an emoji or “fluent:<name>”.".into()),
        };
        if let Some(Some(icon)) = icon {
            check_icon(icon)?;
            if let Some(file) = icon.strip_prefix("assets/")
                && !self
                    .engine
                    .root()
                    .join(layout::WORKSPACE_ASSETS)
                    .join(file)
                    .is_file()
            {
                return Err("The space has no such image: give an emoji or “fluent:<name>”.".into());
            }
        }
        if name.is_none() && icon.is_none() {
            return Err("Nothing to change: give a name, an icon or both.".into());
        }
        let message = match name {
            Some(name) => format!("Rename the space to “{name}”"),
            None => "Change the space's icon".to_string(),
        };
        self.edit(&message, |edit| {
            let ws = edit.workspace();
            if let Some(name) = name {
                ws.set_name(name).map_err(text)?;
            }
            if let Some(icon) = icon {
                ws.set_icon(icon).map_err(text)?;
            }
            Ok(())
        })?;
        let ws = self.ws();
        Ok(json!({ "name": ws.name(), "icon": ws.icon() }))
    }
}

/// What update_page changes in how a page looks. Each `Some` is a change;
/// `Some(None)` puts it back to the default.
#[derive(Default)]
pub(super) struct Looks {
    icon: Option<Option<String>>,
    /// Display options by their key in meta.json.
    display: Vec<(&'static str, Option<String>)>,
}

impl Looks {
    pub(super) fn from_args(args: &Value) -> CmdResult<Self> {
        let mut looks = Looks::default();
        if let Some(icon) = args.get("icon") {
            let icon = match icon {
                Value::Null => None,
                Value::String(icon) => Some(icon.trim().to_string()).filter(|i| !i.is_empty()),
                _ => return Err("“icon” is text: an emoji, “fluent:<name>” or “assets/<file>”.".into()),
            };
            if let Some(icon) = &icon {
                crate::commands::check_icon(icon)?;
            }
            looks.icon = Some(icon);
        }
        // The argument, its key in meta.json, and the default's name.
        for (arg, key, normal) in [("width", "width", "normal"), ("text_size", "textSize", "normal")] {
            if let Some(value) = optional(args, arg) {
                let value = Some(value.to_string()).filter(|v| v != normal);
                if let Some(value) = &value {
                    crate::commands::check_display(key, value)
                        .map_err(|_| format!("“{value}” isn't a choice for “{arg}”."))?;
                }
                looks.display.push((key, value));
            }
        }
        Ok(looks)
    }

    pub(super) fn is_empty(&self) -> bool {
        self.icon.is_none() && self.display.is_empty()
    }

    pub(super) fn apply(&self, ws: &Workspace, id: &str) -> CmdResult<()> {
        if let Some(icon) = &self.icon {
            // As add_file gives it: URI-encoded, as a link is.
            // Decoded, it names a file in the page's assets/ and nowhere else.
            if let Some(file) = icon.as_deref().and_then(|i| i.strip_prefix("assets/"))
                && !percent_encoding::percent_decode_str(file)
                    .decode_utf8()
                    .is_ok_and(|file| {
                        !file.contains(['/', '\\'])
                            && file != ".."
                            && ws.page_assets_dir(id).join(&*file).is_file()
                    })
            {
                return Err(format!(
                    "The page has no file “{file}” in its assets: add it with add_file first."
                ));
            }
            ws.set_page_icon(id, icon.as_deref()).map_err(text)?;
        }
        for (key, value) in &self.display {
            ws.set_page_display(id, key, value.clone().map(Value::from))
                .map_err(text)?;
        }
        Ok(())
    }
}

/// Where page `id` is among `others`, which are under the same parent.
fn sibling(others: &[(&str, f64)], id: &str) -> CmdResult<usize> {
    others.iter().position(|(other, _)| *other == id).ok_or_else(|| {
        format!("“{id}” isn't a page under the same parent: give one that is, or leave it out to put the page last.")
    })
}

/// The positions, by id, that put `item` before the one at `index` of
/// `others` (the other items in order, each with its position, infinity
/// for none; `index` past the end: last), as the window's `dropPositions`
/// (positions.ts) works them out: nearly always one, halfway between its
/// new neighbours; none when it sorts there already; the lot numbered again
/// when there's no room between them.
pub(super) fn drop_positions(others: &[(&str, f64)], index: usize, item: (&str, f64)) -> Vec<(String, f64)> {
    let low = index
        .checked_sub(1)
        .and_then(|i| others.get(i))
        .map_or(f64::NEG_INFINITY, |o| o.1);
    let high = others.get(index).map_or(f64::INFINITY, |o| o.1);
    let fits = |k: f64| k.is_finite() && low < k && k < high;
    if fits(item.1) || others.is_empty() {
        return Vec::new();
    }
    let k = if index == 0 {
        high - 1.0
    } else if index >= others.len() {
        low + 1.0
    } else {
        (low + high) / 2.0
    };
    if fits(k) {
        return vec![(item.0.to_string(), k)];
    }
    let start = others.iter().map(|o| o.1).find(|k| k.is_finite()).unwrap_or(0.0);
    let index = index.min(others.len());
    others[..index]
        .iter()
        .chain([&item])
        .chain(&others[index..])
        .enumerate()
        .map(|(i, (id, _))| (id.to_string(), start + i as f64))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::drop_positions;

    #[test]
    fn a_drop_takes_the_middle_of_its_neighbours_or_numbers_them_again() {
        let others = [("a", 0.0), ("b", 1.0), ("c", 2.0)];
        assert_eq!(drop_positions(&others, 1, ("x", 9.0)), vec![("x".into(), 0.5)]);
        assert_eq!(drop_positions(&others, 0, ("x", 9.0)), vec![("x".into(), -1.0)]);
        assert_eq!(drop_positions(&others, 3, ("x", 0.0)), vec![("x".into(), 3.0)]);
        // Already there.
        assert!(drop_positions(&others, 3, ("x", 7.0)).is_empty());
        // Neighbours without positions leave no room.
        let unplaced = [("a", f64::INFINITY), ("b", f64::INFINITY)];
        assert_eq!(
            drop_positions(&unplaced, 1, ("x", f64::INFINITY)),
            vec![("a".into(), 0.0), ("x".into(), 1.0), ("b".into(), 2.0)]
        );
    }
}
