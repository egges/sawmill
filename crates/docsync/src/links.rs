//! Links between the texts of a space: its pages, and its agents' notes
//! and skills. A link is a relative address to the other's file:
//! `[Title](../<id>/page.md)` between pages, `…/agents/<id>/notes.md` to an
//! agent, `…/agents/<id>/skills/<skill>/SKILL.md` to a skill; what
//! `links.ts` opens in the window.
//!
//! A plain scan of every text, like the search, until the local index on
//! the roadmap replaces it.

use std::ops::Range;

use crate::Result;
use crate::agent::Skill;
use crate::workspace::Workspace;

/// What a link goes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target<'a> {
    Page(&'a str),
    /// An agent, by its notes.
    Agent(&'a str),
    /// An agent's skill.
    Skill(&'a str, &'a str),
}

impl Target<'_> {
    /// Whether `path`, a link address without its `?query` or `#part`, goes
    /// here: a page's has the page's id as one of its parts; an agent's and
    /// a skill's end in their file.
    fn is(&self, path: &str) -> bool {
        let parts: Vec<&str> = path.split('/').collect();
        match *self {
            Target::Page(id) => parts.contains(&id),
            Target::Agent(agent) => parts.ends_with(&["agents", agent, "notes.md"]),
            Target::Skill(agent, skill) => parts.ends_with(&["agents", agent, "skills", skill, "SKILL.md"]),
        }
    }

    /// What a link to it reads when it has no name: as the window shows it.
    fn unnamed(&self) -> &'static str {
        match self {
            Target::Agent(_) => "Untitled agent",
            _ => "Untitled",
        }
    }
}

/// A text of the space, as `Target` names one but owned: where a link is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Page(String),
    /// An agent's notes.
    Agent(String),
    Skill(String, String),
}

impl Place {
    fn is(&self, target: Target) -> bool {
        match (self, target) {
            (Place::Page(a), Target::Page(b)) | (Place::Agent(a), Target::Agent(b)) => a == b,
            (Place::Skill(a, s), Target::Skill(b, t)) => a == b && s == t,
            _ => false,
        }
    }
}

/// A text that links to another, with the first line that does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backlink {
    pub from: Place,
    pub line: String,
    /// Where the link is in `line`: "[text](address)".
    pub link: Range<usize>,
}

/// The texts that link to `target`: pages in page-id order, then each
/// agent's notes and its skills.
pub fn backlinks(ws: &Workspace, target: Target) -> Result<Vec<Backlink>> {
    let mut texts = Vec::new();
    for page in ws.list_pages()? {
        if let Ok(body) = ws.read_body(&page) {
            texts.push((Place::Page(page), body));
        }
    }
    for agent in ws.list_agents()? {
        let skills = ws.list_skills(&agent)?;
        texts.push((Place::Agent(agent.clone()), ws.read_notes(&agent)?));
        for skill in skills {
            texts.push((Place::Skill(agent.clone(), skill.id), skill.instructions));
        }
    }
    Ok(texts
        .into_iter()
        .filter(|(from, _)| !from.is(target))
        .filter_map(|(from, text)| {
            text.lines().map(str::trim).find_map(|line| {
                let link = link_in(line, target)?;
                Some(Backlink {
                    from: from.clone(),
                    line: line.to_string(),
                    link,
                })
            })
        })
        .collect())
}

/// Where the first link to `target` is in a line of Markdown:
/// "[text](address)". Images and escaped brackets aren't links.
fn link_in(line: &str, target: Target) -> Option<Range<usize>> {
    line.match_indices("](").find_map(|(at, _)| {
        let rest = &line[at + 2..];
        let open = line[..at].rfind('[')?;
        let is_link = !line[..open].ends_with(['!', '\\']) && address_is(rest, target);
        is_link.then(|| open..at + 2 + rest.find(')').map_or(rest.len(), |end| end + 1))
    })
}

/// Whether the link address at the start of `rest` (what follows "](")
/// goes to `target`.
fn address_is(rest: &str, target: Target) -> bool {
    let address = rest.split(')').next().unwrap_or(rest).trim();
    // "<address>" and "address "title"" are addresses too.
    let address = address.trim_start_matches('<');
    let address = address.split(['>', ' ']).next().unwrap_or(address);
    let path = address.split(['?', '#']).next().unwrap_or(address);
    !has_scheme(path) && target.is(path)
}

/// After `target` was renamed from `old` to `new`: the links to it that
/// still read its old name (or what one reads with none) read the new one,
/// in every page, agent's notes and skill but its own. A link whose text
/// was changed by hand keeps it, and so do they all when the name is
/// emptied. Returns how many texts changed.
pub(crate) fn retitle_links(ws: &Workspace, target: Target, old: &str, new: &str) -> Result<usize> {
    let old = if old.is_empty() { target.unnamed() } else { old };
    if old == new || new.is_empty() {
        return Ok(0);
    }
    let mut changed = 0;
    for page in ws.list_pages()? {
        if target == Target::Page(&page) {
            continue;
        }
        let Ok(body) = ws.read_body(&page) else { continue };
        if let Some(body) = retitle(&body, target, old, new) {
            ws.write_body(&page, &body)?;
            changed += 1;
        }
    }
    for agent in ws.list_agents()? {
        if target != Target::Agent(&agent)
            && let Some(notes) = retitle(&ws.read_notes(&agent)?, target, old, new)
        {
            ws.write_notes_as_is(&agent, &notes)?;
            changed += 1;
        }
        for skill in ws.list_skills(&agent)? {
            if target == Target::Skill(&agent, &skill.id) {
                continue;
            }
            if let Some(instructions) = retitle(&skill.instructions, target, old, new) {
                ws.write_skill(
                    &agent,
                    &Skill {
                        instructions,
                        ..skill
                    },
                )?;
                changed += 1;
            }
        }
    }
    Ok(changed)
}

/// `body` with the links to `target` that read `old` reading `new`
/// instead; `None` when it has none. Code blocks are left as they are.
fn retitle(body: &str, target: Target, old: &str, new: &str) -> Option<String> {
    let mut changed = false;
    let mut fence: Option<&str> = None;
    let mut out = String::with_capacity(body.len());
    for line in body.split_inclusive('\n') {
        let marker = line.trim_start().get(..3).filter(|m| *m == "```" || *m == "~~~");
        match (fence, marker) {
            (None, Some(m)) => fence = Some(m),
            (Some(f), Some(m)) if f == m => fence = None,
            _ => {}
        }
        match (fence.is_none() && marker.is_none())
            .then(|| retitle_line(line, target, old, new))
            .flatten()
        {
            Some(line) => {
                out.push_str(&line);
                changed = true;
            }
            None => out.push_str(line),
        }
    }
    changed.then_some(out)
}

fn retitle_line(line: &str, target: Target, old: &str, new: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = line;
    let mut changed = false;
    while let Some(at) = rest.find("](") {
        let (before, after) = (&rest[..at], &rest[at + 2..]);
        let open = before.rfind('[');
        let is_link = open.is_some_and(|open| {
            // Not an image, nor an escaped "\[".
            !before[..open].ends_with(['!', '\\']) && unescape(&before[open + 1..]) == old
        });
        if let (Some(open), true) = (open, is_link && address_is(after, target)) {
            out.push_str(&before[..=open]);
            out.push_str(&escape(new));
            changed = true;
        } else {
            out.push_str(before);
        }
        out.push_str("](");
        rest = after;
    }
    out.push_str(rest);
    changed.then_some(out)
}

/// Link text as it reads: without the backslashes before punctuation.
fn unescape(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match chars.peek() {
            Some(next) if c == '\\' && next.is_ascii_punctuation() => {}
            _ => out.push(c),
        }
    }
    out
}

/// A title as link text: what Markdown would read otherwise escaped.
fn escape(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if matches!(c, '\\' | '[' | ']' | '*' | '_' | '`' | '<' | '>') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// "https:", "mailto:", …: an address somewhere else, not a page here.
fn has_scheme(address: &str) -> bool {
    let name = address.split(':').next().unwrap_or_default();
    name.len() < address.len()
        && name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_links_to_a_page_by_its_id() {
        for line in [
            "See [the plan](../abc123/page.md) for more.",
            "- [x] done in [Plan](../abc123/page.md#goals) and [Other](../zzz/page.md)",
            "[Plan](<../abc123/page.md>)",
            "[Plan](../abc123/page.md \"The plan\")",
            "[Plan](pages/abc123/page.md)",
        ] {
            assert!(link_in(line, Target::Page("abc123")).is_some(), "{line}");
        }
        for line in [
            "Just the id abc123 in the text.",
            "[Elsewhere](https://example.com/abc123/page.md)",
            "[Other](../abc1234/page.md)",
            "[abc123](../zzz/page.md)",
            "![Plan](../abc123/page.md)",
            "\\[Plan](../abc123/page.md)",
        ] {
            assert_eq!(link_in(line, Target::Page("abc123")), None, "{line}");
        }
    }

    #[test]
    fn a_rename_changes_the_links_that_read_the_old_title() {
        let body = "See [Plan](../p1/page.md) and [our plan](../p1/page.md), [Plan](../p2/page.md).\n\
                    ![Plan](../p1/page.md) \\[Plan](../p1/page.md)\n\
                    ```\n[Plan](../p1/page.md)\n```\n\
                    - [Plan](../p1/page.md#goals) [Plan](https://example.com/p1/page.md)\n";
        assert_eq!(
            retitle(body, Target::Page("p1"), "Plan", "Q1 [draft] plan").unwrap(),
            "See [Q1 \\[draft\\] plan](../p1/page.md) and [our plan](../p1/page.md), [Plan](../p2/page.md).\n\
             ![Plan](../p1/page.md) \\[Plan](../p1/page.md)\n\
             ```\n[Plan](../p1/page.md)\n```\n\
             - [Q1 \\[draft\\] plan](../p1/page.md#goals) [Plan](https://example.com/p1/page.md)\n"
        );
        assert_eq!(retitle(body, Target::Page("p3"), "Plan", "New"), None);
        // Escaped as the editor writes it.
        assert_eq!(
            retitle("[A\\*B](../p1/page.md)", Target::Page("p1"), "A*B", "C").unwrap(),
            "[C](../p1/page.md)"
        );
    }

    #[test]
    fn links_to_agents_and_skills_end_in_their_file() {
        let line =
            "[Mail](../../agents/mail/notes.md) [Reply](../../../../agents/mail/skills/reply/SKILL.md)";
        assert_eq!(link_in(line, Target::Agent("mail")), Some(0..34));
        assert_eq!(
            link_in(line, Target::Skill("mail", "reply")),
            Some(35..line.len())
        );
        assert_eq!(link_in(line, Target::Agent("reply")), None);
        assert_eq!(link_in(line, Target::Skill("mail", "sort")), None);
        assert_eq!(
            link_in("[Mail](../../agents/mail/assets/a.png)", Target::Agent("mail")),
            None
        );
    }

    fn skill(id: &str, title: &str, instructions: &str) -> Skill {
        Skill {
            id: id.into(),
            title: title.into(),
            description: String::new(),
            instructions: instructions.into(),
        }
    }

    #[test]
    fn naming_a_page_names_the_links_to_it_in_pages_notes_and_skills() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let new = ws.create_page("", None).unwrap();
        let parent = ws.create_page("Parent", None).unwrap();
        let agent = ws.create_agent("Mail", "").unwrap();
        ws.write_body(&parent, &format!("[Untitled](../{new}/page.md)\n"))
            .unwrap();
        ws.write_notes(&agent, &format!("Follow [Untitled](../../pages/{new}/page.md)."))
            .unwrap();
        let link = format!("[Untitled](../../../../pages/{new}/page.md)");
        ws.write_skill(&agent, &skill("reply", "Reply", &format!("Read {link}.\n")))
            .unwrap();

        ws.set_title(&new, "Ideas").unwrap();
        assert_eq!(
            ws.read_body(&parent).unwrap(),
            format!("[Ideas](../{new}/page.md)\n")
        );
        assert_eq!(
            ws.read_notes(&agent).unwrap(),
            format!("Follow [Ideas](../../pages/{new}/page.md).\n")
        );
        assert_eq!(
            ws.read_skill(&agent, "reply").unwrap().instructions,
            format!("Read [Ideas](../../../../pages/{new}/page.md).\n")
        );

        // Emptied: the links keep the last title.
        ws.set_title(&new, "").unwrap();
        assert!(ws.read_body(&parent).unwrap().contains("[Ideas]"));
    }

    #[test]
    fn renaming_an_agent_or_a_skill_renames_the_links_to_it() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let page = ws.create_page("Handbook", None).unwrap();
        let agent = ws.create_agent("Mail", "").unwrap();
        ws.write_skill(&agent, &skill("reply", "Reply", "Write back.\n"))
            .unwrap();
        ws.write_body(
            &page,
            &format!(
                "[Mail](../../agents/{agent}/notes.md) does [Reply](../../agents/{agent}/skills/reply/SKILL.md).\n"
            ),
        )
        .unwrap();

        ws.set_agent_field(&agent, "name", Some("Inbox".into())).unwrap();
        ws.write_skill(&agent, &skill("reply", "Answer", "Write back.\n"))
            .unwrap();
        assert_eq!(
            ws.read_body(&page).unwrap(),
            format!(
                "[Inbox](../../agents/{agent}/notes.md) does [Answer](../../agents/{agent}/skills/reply/SKILL.md).\n"
            )
        );
    }

    #[test]
    fn lists_the_texts_that_link_to_a_page_or_an_agent() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let plan = ws.create_page("Plan", None).unwrap();
        let notes = ws.create_page("Notes", None).unwrap();
        ws.create_page("Unrelated", None).unwrap();
        ws.write_body(&plan, &format!("Itself: [Plan](../{plan}/page.md)\n"))
            .unwrap();
        ws.write_body(
            &notes,
            &format!("Intro\n\n  As agreed in [Plan](../{plan}/page.md).\n"),
        )
        .unwrap();

        let agent = ws.create_agent("Mail", "").unwrap();
        ws.write_notes(&agent, &format!("Follow [Plan](../../pages/{plan}/page.md)."))
            .unwrap();
        ws.write_skill(
            &agent,
            &skill(
                "reply",
                "Reply",
                &format!("Ask [Mail](../../../../agents/{agent}/notes.md).\n"),
            ),
        )
        .unwrap();

        let found = backlinks(&ws, Target::Page(&plan)).unwrap();
        let line = format!("As agreed in [Plan](../{plan}/page.md).");
        assert_eq!(found.len(), 2);
        assert_eq!(
            found[0],
            Backlink {
                from: Place::Page(notes),
                link: 13..line.len() - 1,
                line,
            }
        );
        assert_eq!(found[1].from, Place::Agent(agent.clone()));

        // An agent's own skill linking to its notes is a backlink of the agent.
        let found = backlinks(&ws, Target::Agent(&agent)).unwrap();
        assert_eq!(
            found.iter().map(|b| &b.from).collect::<Vec<_>>(),
            [&Place::Skill(agent.clone(), "reply".into())]
        );
        assert_eq!(backlinks(&ws, Target::Skill(&agent, "reply")).unwrap(), []);
    }
}
