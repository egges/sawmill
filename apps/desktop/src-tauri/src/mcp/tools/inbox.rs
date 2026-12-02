//! The tools an agent has for its Inbox items: what it has for a person,
//! written as a report the app draws (`docs/agents-design.md`, "Inbox
//! items"). Only a server started for an agent has them, and only for that
//! agent's own items.
//!
//! A report is checked here, so the agent hears what doesn't fit and what
//! lands in the file is something the window can draw.

use docsync::inbox::{Report, is_item_name};
use serde_json::{Value, json};

use super::{For, Tools, optional, page_kind, required};
use crate::commands::{CmdResult, text};
use crate::util::now_secs;

/// The most a report holds, as JSON: it refers to pages and rows, and
/// never copies them.
const MAX_REPORT_BYTES: usize = 8000;
/// The longest a line of a report is, in characters.
const MAX_LINE: usize = 200;
const MAX_FACTS: usize = 6;
const MAX_OPTIONS: usize = 5;
/// The longest an option's label is, in characters: what to pick, in a few words.
const MAX_LABEL: usize = 40;

/// The tools for `who`, as `tools/list` gives them.
pub fn definitions(who: &For) -> Vec<Value> {
    if *who == For::Anyone {
        return Vec::new();
    }
    let line = |description: &str| json!({ "type": "string", "description": description });
    vec![
        json!({
            "name": "report",
            "description": "Put something in the person's Inbox, for them to read or decide on \
                            later, or bring an item you put there up to date. An item is yours, \
                            under a name you choose: a report under the name of an item that is \
                            still open changes that item, so it shows how things stand now. Once \
                            the person has answered an item or marked it done, its name makes a \
                            new one.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": line("Your name for the item: lowercase letters, digits and hyphens, such as “reply-anna-de-vries” or “weekly-numbers”. A report that's only to read can be one standing item you keep up to date; what asks something gets an item of its own."),
                    "title": line("What it is, in a few words: “Reply to Anna de Vries”, “Weekly numbers”. With a decision it names the one thing to decide, never a batch such as “6 replies to approve”."),
                    "summary": line("One line for the list: “She asks whether the March slot is still open”."),
                    "needs": line("Why it waits for the person, in a line. Leave it out when the item is only to read."),
                    "about": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "The ids of the pages it is about.",
                    },
                    "blocks": {
                        "type": "array",
                        "items": { "type": "object" },
                        "description": "What the item shows, in order. A block is \
                                        {\"type\": \"text\", \"text\": Markdown, with links to pages as in a page} or \
                                        {\"type\": \"facts\", \"facts\": [{\"label\": \"Drafts\", \"value\": \"6\"}, …]} \
                                        for up to six numbers or short values to see at a glance. \
                                        Say why you did what you did where it isn't obvious. Refer \
                                        to pages, don't copy them in. With a decision, start the \
                                        first text with what is decided on (the reply to send, \
                                        the two openings): its first lines show on the item's \
                                        card in the list.",
                    },
                    "decision": {
                        "type": "object",
                        "description": "The one thing the item asks of the person, if anything. \
                                        They answer in the item itself, with a click, \
                                        and their answer comes to you as a message to carry on \
                                        from. It shows in the Inbox's list too, under the title \
                                        and summary alone, so word it to be understood there. An \
                                        item asks one thing, and all of it is about that one \
                                        thing: two questions are two items, and six replies to \
                                        approve are six items, each with its reply, never one \
                                        item with a list. \
                                        {\"question\": \"Which hook do you want?\", \"options\": \
                                        [{\"label\": \"Use A\", \"detail\": \"Keeps the title's promise\"}, …]} \
                                        is a choice of one between up to five options; with \
                                        \"multiple\": true they pick one or more of them. Put \
                                        \"recommended\": true on the option you would choose \
                                        (on each, with \"multiple\") whenever you have a view: \
                                        it shows as recommended and is chosen for them already, \
                                        to change or to send as it is. A single \
                                        option is something to agree to (“Agreed”, “Send it”). \
                                        The options are all they can answer with: when none \
                                        suits them, they start a conversation with you instead.",
                    },
                    "changed": line("When you change an item: what is different from before, in a line, such as “4 new since 8:00”."),
                },
                "required": ["name", "title"],
            },
        }),
        json!({
            "name": "list_reports",
            "description": "Your items in the Inbox, the last updated first: what each is called, \
                            its title and summary, whether it asks something, and when it was \
                            reported and updated (UTC). Look here before you report, to update an \
                            item rather than make another, and to withdraw what's settled.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "closed": { "type": "boolean", "description": "Also the items that left the Inbox: answered, marked done or withdrawn." },
                },
            },
        }),
        json!({
            "name": "withdraw",
            "description": "Take an item of yours out of the Inbox, when nothing in it needs the \
                            person any more: what it asked settled itself, or it no longer holds. \
                            Not for work the person dealt with: they mark that done themselves.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": line("The item's name, as you reported it."),
                    "why": line("Why it's withdrawn, in a line, for the person to read later."),
                },
                "required": ["name", "why"],
            },
        }),
    ]
}

/// Text on one line, at most [`MAX_LINE`] characters; `None` when there's
/// none.
fn line(args: &Value, key: &str) -> CmdResult<Option<String>> {
    let line = optional(args, key)
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if line.chars().count() > MAX_LINE {
        return Err(format!(
            "“{key}” is one line of at most {MAX_LINE} characters: put the rest in a text block."
        ));
    }
    Ok(Some(line).filter(|line| !line.is_empty()))
}

/// A block as it's kept, or why it can't be drawn.
fn block(block: &Value) -> CmdResult<Value> {
    match block["type"].as_str() {
        Some("text") => {
            let text = block["text"].as_str().map(str::trim).unwrap_or_default();
            if text.is_empty() {
                return Err("A text block needs its “text”, as Markdown.".into());
            }
            Ok(json!({ "type": "text", "text": text }))
        }
        Some("facts") => {
            let wrong =
                format!("A facts block needs “facts”: one to {MAX_FACTS} of {{\"label\": …, \"value\": …}}.");
            let mut facts = Vec::new();
            for fact in block["facts"].as_array().ok_or(&wrong)? {
                let label = fact["label"].as_str().map(str::trim).unwrap_or_default();
                // A number is a value too.
                let value = match &fact["value"] {
                    Value::String(value) => value.trim().to_string(),
                    Value::Number(value) => value.to_string(),
                    _ => String::new(),
                };
                if label.is_empty() || value.is_empty() {
                    return Err(wrong);
                }
                facts.push(json!({ "label": label, "value": value }));
            }
            if facts.is_empty() || facts.len() > MAX_FACTS {
                return Err(wrong);
            }
            Ok(json!({ "type": "facts", "facts": facts }))
        }
        other => Err(format!(
            "There's no block of type “{}”: use “text” or “facts”.",
            other.unwrap_or_default()
        )),
    }
}

/// A decision as it's kept, or why it can't be asked.
fn decision(decision: &Value) -> CmdResult<Value> {
    let question = line(decision, "question")?.ok_or("A decision needs its “question”.")?;
    let mut options: Vec<Value> = Vec::new();
    for option in decision["options"].as_array().into_iter().flatten() {
        let label = line(option, "label")?.ok_or("Each option needs a “label”.")?;
        if label.chars().count() > MAX_LABEL {
            return Err(format!(
                "An option's label is at most {MAX_LABEL} characters: put the rest in its “detail”."
            ));
        }
        if options.iter().any(|other| other["label"] == label.as_str()) {
            return Err(format!("Two options are labelled “{label}”: each needs its own."));
        }
        let mut kept = json!({ "label": label });
        if let Some(detail) = line(option, "detail")? {
            kept["detail"] = detail.into();
        }
        if option["recommended"] == true {
            kept["recommended"] = true.into();
        }
        options.push(kept);
    }
    if options.len() > MAX_OPTIONS {
        return Err(format!("A decision has at most {MAX_OPTIONS} options."));
    }
    let recommended = options
        .iter()
        .filter(|option| option["recommended"] == true)
        .count();
    if recommended > 0 && options.len() < 2 {
        return Err(
            "A single option is what you propose already: “recommended” is for a choice between several."
                .into(),
        );
    }
    if options.is_empty() {
        return Err("A decision needs “options” to choose from.".into());
    }
    let multiple = decision["multiple"] == true;
    if multiple && options.len() < 2 {
        return Err("“multiple” needs at least two options to pick from.".into());
    }
    if recommended > 1 && !multiple {
        return Err("Recommend one option: the person chooses one of them.".into());
    }
    let mut kept = json!({ "question": question, "options": options });
    if multiple {
        kept["multiple"] = true.into();
    }
    Ok(kept)
}

impl Tools {
    /// Run one of these tools; `None` when it's none of them.
    pub(super) fn call_inbox(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        if *self.who() == For::Anyone {
            return None;
        }
        Some(match name {
            "report" => self.report(args),
            "list_reports" => self.list_reports(args),
            "withdraw" => self.withdraw(args),
            _ => return None,
        })
    }

    fn report(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let name = item_name(args)?;
        let title = line(args, "title")?.ok_or("Give the item a “title”.")?;
        let ws = self.ws();
        let mut about = Vec::new();
        for page in args["about"].as_array().into_iter().flatten() {
            let id = page.as_str().ok_or("“about” is a list of page ids.")?;
            page_kind(&ws, id)?;
            about.push(id.to_string());
        }
        let blocks = args["blocks"]
            .as_array()
            .into_iter()
            .flatten()
            .map(block)
            .collect::<CmdResult<Vec<Value>>>()?;
        let size = Value::from(blocks.clone()).to_string().len();
        if size > MAX_REPORT_BYTES {
            return Err(format!(
                "The blocks are {size} characters, and an item holds at most {MAX_REPORT_BYTES}. \
                 Say what matters and link to the pages that hold the rest; what's long belongs \
                 in a page."
            ));
        }
        let decision = match args.get("decision").filter(|d| !d.is_null()) {
            Some(asked) => Some(decision(asked)?),
            None => None,
        };
        let report = Report {
            name: name.to_string(),
            summary: line(args, "summary")?.unwrap_or_default(),
            needs: line(args, "needs")?,
            changed: line(args, "changed")?,
            about,
            blocks,
            decision,
            title,
        };
        let reported = self.edit(&format!("Report “{}”", report.title), |edit| {
            edit.workspace().report(&agent, &report, now_secs()).map_err(text)
        })?;
        let did = match (reported.new, reported.written) {
            (true, _) => "made",
            (false, true) => "updated",
            (false, false) => "unchanged: the item says this already",
        };
        Ok(json!({ "id": reported.id, "did": did }))
    }

    fn list_reports(&self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let closed_too = args["closed"].as_bool().unwrap_or(false);
        let items = self.ws().list_items(&agent).map_err(text)?;
        Ok(items
            .iter()
            .filter(|item| closed_too || item.is_open())
            .map(|item| {
                let mut entry = json!({
                    "name": item.name,
                    "title": item.title,
                    "asks": item.decision.is_some(),
                    "made": utc(item.made),
                    "updated": utc(item.updated),
                });
                for (key, line) in [("summary", Some(&item.summary)), ("needs", item.needs.as_ref())] {
                    if let Some(line) = line.filter(|l| !l.is_empty()) {
                        entry[key] = line.as_str().into();
                    }
                }
                if let Some(answer) = &item.answer {
                    entry["answer"] = answer.clone();
                }
                if let Some(closed) = item.closed.as_ref().filter(|_| !item.is_open()) {
                    entry["closed"] = utc(closed.at).into();
                    entry["closed_by"] = if closed.by_agent { "you" } else { "the person" }.into();
                    if let Some(why) = &closed.why {
                        entry["why"] = why.as_str().into();
                    }
                }
                entry
            })
            .collect())
    }

    fn withdraw(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let name = item_name(args)?;
        let why = line(args, "why")?.ok_or("Say “why” it's withdrawn, in a line.")?;
        let withdrawn = self.edit(&format!("Withdraw “{name}” from the Inbox"), |edit| {
            edit.workspace()
                .withdraw_item(&agent, name, &why, now_secs())
                .map_err(text)
        })?;
        if !withdrawn {
            return Err(format!("You have no open item named “{name}”."));
        }
        Ok(json!({ "ok": true }))
    }
}

/// Seconds since the Unix epoch as "2026-12-02 14:05" (UTC).
fn utc(secs: i64) -> String {
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's days-to-civil: the date of a day count.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}",
        rest / 3600,
        rest % 3600 / 60
    )
}

/// The item's name, which names it for good.
fn item_name(args: &Value) -> CmdResult<&str> {
    let name = required(args, "name")?.trim();
    if !is_item_name(name) {
        return Err(format!(
            "“{name}” can't be an item's name: use lowercase letters, digits and single hyphens."
        ));
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::utc;

    #[test]
    fn times_are_written_as_dates_in_utc() {
        assert_eq!(utc(0), "1970-01-01 00:00");
        assert_eq!(utc(951_782_400), "2000-02-29 00:00");
        assert_eq!(utc(1_796_220_300), "2026-12-02 14:05");
    }
}
