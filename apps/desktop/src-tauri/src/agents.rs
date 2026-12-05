//! The agents of a space, as the agent panel shows them and talks to them
//! (`docs/agents-design.md`). Their files are the docsync crate's
//! (`docsync::agent`); this is what the window needs of them.

use std::path::PathBuf;

use docsync::Workspace;
use docsync::agent::{AGENT_ICON, Skill};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::commands::{self, AppState, CmdResult, Conflict, text};
use crate::{ai, devlog, inbox};

pub mod device;
pub mod summary;

/// An agent in the sidebar and the panel's picker.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AgentSummary {
    pub id: String,
    pub name: String,
    /// One line on what it does.
    pub description: String,
    /// An emoji, `fluent:<name>`, or `assets/<file>` in the agent's folder.
    pub icon: Option<String>,
    /// Its skills by title, as the sidebar lists them under it.
    pub skills: Vec<SkillSummary>,
}

/// A skill as the sidebar lists it under its agent.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkillSummary {
    pub id: String,
    pub title: String,
}

/// An agent as its page shows it: who it is, its skills and its notes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AgentDetails {
    #[serde(flatten)]
    pub summary: AgentSummary,
    pub skills: Vec<SkillDetails>,
    /// What people told it about its work, as Markdown.
    pub notes: String,
}

/// One of an agent's skills, whole: its label, what it does, its
/// instructions and the other files in its folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkillDetails {
    pub id: String,
    pub title: String,
    pub description: String,
    /// Its `SKILL.md` without the front matter, as Markdown, as written.
    pub instructions: String,
    pub files: Vec<SkillFile>,
}

/// A file beside a skill's `SKILL.md`; `text` is null when it isn't text,
/// or too long to show.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkillFile {
    pub path: String,
    pub text: Option<String>,
}

/// What a person changes on an agent's page. The line on what it does
/// isn't one: the AI writes it (`summary.rs`).
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Field {
    Name,
    Icon,
}

/// What saving a skill's instructions or the notes did, as `write_page`
/// says it for a page: written as given, merged with a change on disk
/// (`page` is what's there now), or not written, as they're gone.
#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum TextWrite {
    Written { conflicts: Vec<Conflict> },
    Merged { page: Text },
    Gone,
}

/// A text as it's on disk now, with the conflict blocks in it.
#[derive(Debug, Serialize)]
pub struct Text {
    pub body: String,
    pub conflicts: Vec<Conflict>,
}

impl TextWrite {
    fn from(write: docsync::PageWrite, body: &str) -> Self {
        match write {
            docsync::PageWrite::Written => Self::Written {
                conflicts: commands::conflicts_in(body),
            },
            docsync::PageWrite::Merged { body, .. } => Self::Merged {
                page: Text {
                    conflicts: commands::conflicts_in(&body),
                    body,
                },
            },
            docsync::PageWrite::PageGone => Self::Gone,
        }
    }
}

/// The name an agent goes by, also when its manifest has none.
fn name(agent: &docsync::agent::Agent) -> String {
    if agent.name.is_empty() {
        "Untitled agent".into()
    } else {
        agent.name.clone()
    }
}

/// The space's agents, by name. One whose manifest can't be read is left
/// out: there's nothing to say about it.
pub fn list(ws: &Workspace) -> Vec<AgentSummary> {
    let mut agents: Vec<AgentSummary> = ws
        .list_agents()
        .unwrap_or_default()
        .iter()
        .filter_map(|id| ws.read_agent(id).ok())
        .map(|agent| summary(ws, agent))
        .collect();
    agents.sort_by_key(|agent| agent.name.to_lowercase());
    agents
}

fn summary(ws: &Workspace, agent: docsync::agent::Agent) -> AgentSummary {
    let mut skills: Vec<SkillSummary> = ws
        .list_skills(&agent.id)
        .unwrap_or_default()
        .into_iter()
        .map(|skill| SkillSummary {
            id: skill.id,
            title: skill.title,
        })
        .collect();
    skills.sort_by_key(|skill| skill.title.to_lowercase());
    AgentSummary {
        skills,
        name: name(&agent),
        id: agent.id,
        description: agent.description,
        icon: agent.icon,
    }
}

/// The agent `id`, if the space has it. The id comes from the window, so it
/// must be one of the space's before it names a folder.
pub(crate) fn read(ws: &Workspace, id: &str) -> Option<docsync::agent::Agent> {
    if !ws.list_agents().ok()?.iter().any(|agent| agent == id) {
        return None;
    }
    ws.read_agent(id).ok()
}

/// The agent `id`, for its page; `None` when the space has no such agent.
pub fn details(ws: &Workspace, id: &str) -> Option<AgentDetails> {
    let agent = read(ws, id)?;
    let skills = ws
        .list_skills(id)
        .unwrap_or_default()
        .into_iter()
        .map(|skill| SkillDetails {
            files: ws
                .skill_files(id, &skill.id)
                .unwrap_or_default()
                .into_iter()
                .map(|file| SkillFile {
                    path: file.path,
                    text: file.text,
                })
                .collect(),
            instructions: skill.instructions,
            id: skill.id,
            title: skill.title,
            description: skill.description,
        })
        .collect();
    Some(AgentDetails {
        summary: summary(ws, agent),
        skills,
        notes: ws.read_notes(id).unwrap_or_default(),
    })
}

/// Who Sawyer is in a chat that makes a new agent ("New agent" in the
/// panel's picker). Once it's made, the chat is with the agent.
pub const MAKING: &str = concat!(
    "You are Sawyer, the built-in assistant in Sawmill, an app where a team keeps its pages and \
     databases. The person wants a new agent: a teammate that lives in this space and does a \
     kind of work for them, again and again, when they ask. You make it with them.\n\n\
     Find out what it should do. Ask only what you need, a question or two at a time, in plain \
     words; when they've said enough, don't ask. Then make it with create_agent: a short name \
     for what it is (“Script coach”, “Email”) and one line on what it does. Then write its \
     first skills with write_skill: each one job the person will ask for by name, such as \
     “Check the hook”, with instructions written to the agent, step by step: what to read, what \
     to do and what to give back. Start with the few skills they need, not every one they \
     might. What it should know about how the person likes things done goes in its notes, \
     with update_notes.\n\n\
     Agents can't connect to outside services (email, calendars) or run on a schedule yet. If \
     this one would need that, say it comes later, and make what works now.\n\n\
     When it's made, say in a few lines who it is and what each skill does, and that from now \
     on they talk to it here, also to change how it works.\n\n",
    ai::rules!()
);

/// How an agent changes itself, when asked (`mcp/tools/itself.rs`).
const IMPROVING: &str = "You can also change how you work, when the person asks: your name and the \
     line on what you do (update_agent), your skills (write_skill, for a new job or a change to \
     one) and your notes (update_notes). Feedback on how you work, such as “keep it shorter”, \
     goes in your notes, unless it's about a skill's steps: then change that skill. Change \
     yourself only when they ask for that or say something should be different from now on; a \
     request for a piece of work is just work. Say what you changed.";

/// Pages that the notes and skills link to (with "[[" in the app) are part
/// of them: a handbook page the agent follows.
const LINKED_PAGES: &str = "A link in them to a page (`…/<page id>/page.md`) is part of \
     what to follow: read that page (read_page) when it applies.";

/// Who the agent `id` is, as the AI gets it: its name and what it does,
/// its skills, its notes and its items in the Inbox, with the rules every
/// agent answers by, how it changes itself and how it reports. `None` when
/// the space has no such agent.
pub fn instructions(ws: &Workspace, id: &str) -> Option<String> {
    let agent = read(ws, id)?;
    let mut text = format!(
        "You are “{}”, an agent in Sawmill, an app where a team keeps its pages and databases.",
        name(&agent)
    );
    if !agent.description.is_empty() {
        text.push_str(&format!(" What you do: {}", agent.description));
    }
    text.push_str(&format!(
        "\n\n{}\n\n{IMPROVING}\n\n{}",
        ai::RULES,
        inbox::REPORTING
    ));
    text.push_str(&format!(
        "\n\n{}",
        ai::device::instructions(&device::on_device(ws, id))
    ));
    let skills = ws.list_skills(id).unwrap_or_default();
    if !skills.is_empty() {
        text.push_str(&format!(
            "\n\nYour skills, the jobs you do. When you're asked for one, or the request fits \
             one, follow its instructions. {LINKED_PAGES}"
        ));
        for skill in skills {
            text.push_str(&format!(
                "\n\n<skill id=\"{}\" title=\"{}\">\n",
                skill.id, skill.title
            ));
            if !skill.description.is_empty() {
                text.push_str(&format!("{}\n\n", skill.description));
            }
            text.push_str(&format!("{}\n</skill>", skill.instructions.trim()));
        }
    }
    let notes = ws.read_notes(id).unwrap_or_default();
    if !notes.trim().is_empty() {
        text.push_str(&format!(
            "\n\nWhat people told you about your work before. Keep to it. {LINKED_PAGES}\n\n<notes>\n{}\n</notes>",
            notes.trim()
        ));
    }
    if let Some(items) = inbox::open_items(ws, id) {
        text.push_str(&format!("\n\n{items}"));
    }
    Some(text)
}

/// The agents of the space, for the agent panel's picker.
#[tauri::command]
pub async fn agent_list(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<Vec<AgentSummary>> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    commands::blocking("agent_list", move || Ok(list(&Workspace::new(&root)))).await
}

/// The agent `id` of the space, for its page.
#[tauri::command]
pub async fn agent_read(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
) -> CmdResult<AgentDetails> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    commands::blocking("agent_read", move || {
        details(&Workspace::new(&root), &id)
            .ok_or_else(|| "This agent isn't in the workspace any more.".into())
    })
    .await
}

/// Change agent `id`'s name or icon by hand. A name can't be emptied; an
/// empty icon is removed.
pub fn set(ws: &Workspace, id: &str, field: Field, value: Option<&str>) -> CmdResult<()> {
    read(ws, id).ok_or("This agent isn't in the workspace any more.")?;
    let value = value.map(str::trim).filter(|v| !v.is_empty());
    let (key, value) = match field {
        Field::Name => ("name", Some(value.ok_or("The agent needs a name.")?)),
        Field::Icon => {
            if let Some(icon) = value {
                commands::check_icon(icon)?;
            }
            (AGENT_ICON, value)
        }
    };
    ws.set_agent_field(id, key, value.map(Value::from)).map_err(text)
}

/// Change the agent `id`'s name or icon; null removes the icon.
#[tauri::command]
pub async fn agent_set(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    field: Field,
    value: Option<String>,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_set", move || {
        set(&Workspace::new(engine.root()), &id, field, value.as_deref())?;
        devlog::debug("app", format!("Agent {id}: changed its {field:?}"));
        edited();
        Ok(())
    })
    .await
}

/// Save the instructions of skill `skill` of agent `id`, edited by hand
/// from `base`; merged with what changed on disk meanwhile, as a page is.
#[tauri::command]
pub async fn agent_write_skill(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    skill: String,
    base: String,
    body: String,
) -> CmdResult<TextWrite> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_write_skill", move || {
        let write = engine
            .write_skill_instructions(&id, &skill, &base, &body)
            .map_err(text)?;
        devlog::debug(
            "save",
            format!("Agent {id}: wrote skill {skill} ({} chars)", body.len()),
        );
        edited();
        Ok(TextWrite::from(write, &body))
    })
    .await
}

/// Save agent `id`'s notes, edited by hand from `base`.
#[tauri::command]
pub async fn agent_write_notes(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    base: String,
    body: String,
) -> CmdResult<TextWrite> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_write_notes", move || {
        let write = engine.write_agent_notes(&id, &base, &body).map_err(text)?;
        devlog::debug(
            "save",
            format!("Agent {id}: wrote its notes ({} chars)", body.len()),
        );
        edited();
        Ok(TextWrite::from(write, &body))
    })
    .await
}

/// Give skill `skill` of agent `id` a new title, as its button says it.
pub fn set_skill_title(ws: &Workspace, id: &str, skill: &str, title: &str) -> CmdResult<()> {
    read(ws, id).ok_or("This agent isn't in the workspace any more.")?;
    let title = title.trim();
    if title.is_empty() {
        return Err("The skill needs a title.".into());
    }
    let mut now = ws.read_skill(id, skill).map_err(text)?;
    now.title = title.to_string();
    ws.write_skill(id, &now).map_err(text)
}

#[tauri::command]
pub async fn agent_set_skill_title(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    skill: String,
    title: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_set_skill_title", move || {
        set_skill_title(&Workspace::new(engine.root()), &id, &skill, &title)?;
        edited();
        Ok(())
    })
    .await
}

/// The id a new skill titled `title` gets: its words in lowercase with
/// hyphens between, as the open format wants a `name`, and a number after
/// when the agent has one by that id. It never changes after.
fn new_skill_id(ws: &Workspace, agent: &str, title: &str) -> String {
    let words: Vec<String> = title
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    let mut base = words.join("-");
    // Room for a number after it, at a hyphen.
    if base.len() > 60 {
        base.truncate(60);
        base = base.trim_end_matches('-').to_string();
    }
    if base.is_empty() {
        base = "skill".into();
    }
    let taken = |id: &str| ws.read_skill(agent, id).is_ok();
    let mut id = base.clone();
    let mut n = 2;
    while taken(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    id
}

/// Make a skill for agent `id`, titled `title`, with no instructions yet;
/// returns its id.
pub fn new_skill(ws: &Workspace, id: &str, title: &str) -> CmdResult<String> {
    read(ws, id).ok_or("This agent isn't in the workspace any more.")?;
    let title = title.trim();
    if title.is_empty() {
        return Err("The skill needs a title.".into());
    }
    let skill = Skill {
        id: new_skill_id(ws, id, title),
        title: title.to_string(),
        description: String::new(),
        instructions: String::new(),
    };
    ws.write_skill(id, &skill).map_err(text)?;
    Ok(skill.id)
}

/// A new skill for agent `id` ("+" beside it in the sidebar).
#[tauri::command]
pub async fn agent_new_skill(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    title: String,
) -> CmdResult<String> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_new_skill", move || {
        let skill = new_skill(&Workspace::new(engine.root()), &id, &title)?;
        devlog::debug("app", format!("Agent {id}: made skill {skill}"));
        edited();
        Ok(skill)
    })
    .await
}

/// Delete agent `id`, to the Trash, with its skills, notes, runs, Inbox
/// items and its own databases.
#[tauri::command]
pub async fn agent_delete(state: State<'_, AppState>, workspace: PathBuf, id: String) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_delete", move || {
        crate::trash::move_to_trash(&engine, "Move an agent to the Trash", |ws| {
            ws.delete_agent(&id).map_err(text)
        })?;
        devlog::info("app", format!("Moved agent {id} to the Trash"));
        edited();
        Ok(())
    })
    .await
}

/// Delete skill `skill` of agent `id`, to the Trash.
#[tauri::command]
pub async fn agent_delete_skill(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
    skill: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("agent_delete_skill", move || {
        crate::trash::move_to_trash(&engine, "Move a skill to the Trash", |ws| {
            ws.delete_skill(&id, &skill).map_err(text)
        })?;
        devlog::info("app", format!("Agent {id}: moved skill {skill} to the Trash"));
        edited();
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use docsync::agent::is_skill_id;

    #[test]
    fn agents_are_listed_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        assert!(list(&ws).is_empty());
        let email = ws.create_agent("email", "Does the email").unwrap();
        let coach = ws.create_agent("Script coach", "").unwrap();
        let nameless = ws.create_agent("", "").unwrap();
        let agents = list(&ws);
        let found: Vec<(&str, &str)> = agents.iter().map(|a| (a.id.as_str(), a.name.as_str())).collect();
        assert_eq!(
            found,
            [
                (email.as_str(), "email"),
                (coach.as_str(), "Script coach"),
                (nameless.as_str(), "Untitled agent"),
            ]
        );
        assert_eq!(agents[0].description, "Does the email");
    }

    #[test]
    fn an_agent_answers_as_itself_with_its_skills_and_notes() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws
            .create_agent("Script coach", "Helps write video scripts.")
            .unwrap();
        let plain = instructions(&ws, &id).unwrap();
        assert!(plain.starts_with("You are “Script coach”, an agent in Sawmill"));
        assert!(plain.contains("What you do: Helps write video scripts."));
        assert!(plain.contains(ai::RULES) && plain.contains(IMPROVING) && plain.contains(inbox::REPORTING));
        assert!(!plain.contains("<skill") && !plain.contains("<notes>") && !plain.contains("<item"));

        ws.write_skill(
            &id,
            &Skill {
                id: "check-hook".into(),
                title: "Check the hook".into(),
                description: "Checks a script's first lines.".into(),
                instructions: "\nRead the first lines.\n".into(),
            },
        )
        .unwrap();
        ws.add_note(&id, "Keep it short.").unwrap();
        let full = instructions(&ws, &id).unwrap();
        assert!(full.contains(
            "<skill id=\"check-hook\" title=\"Check the hook\">\nChecks a script's first lines.\n\nRead the first lines.\n</skill>"
        ));
        assert!(full.contains("<notes>\n- Keep it short.\n</notes>"));

        let report = docsync::inbox::Report {
            name: "hook".into(),
            title: "Which hook?".into(),
            ..Default::default()
        };
        ws.report(&id, &report, 100).unwrap();
        assert!(instructions(&ws, &id).unwrap().contains("<item name=\"hook\">"));
    }

    #[test]
    fn an_agents_page_has_its_skills_and_notes() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws.create_agent("", "Helps write video scripts.").unwrap();
        ws.write_skill(
            &id,
            &Skill {
                id: "check-hook".into(),
                title: "Check the hook".into(),
                description: "Checks a script's first lines.".into(),
                instructions: "Read the first lines.".into(),
            },
        )
        .unwrap();
        ws.add_note(&id, "Keep it short.").unwrap();
        let agent = details(&ws, &id).unwrap();
        assert_eq!(agent.summary.name, "Untitled agent");
        assert_eq!(agent.summary.description, "Helps write video scripts.");
        assert_eq!(
            agent.skills,
            [SkillDetails {
                id: "check-hook".into(),
                title: "Check the hook".into(),
                description: "Checks a script's first lines.".into(),
                instructions: "Read the first lines.".into(),
                files: vec![],
            }]
        );
        assert_eq!(agent.notes, "- Keep it short.\n");
    }

    #[test]
    fn only_the_spaces_own_agents_answer() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        for id in ["nobody", "../..", ""] {
            assert_eq!(instructions(&ws, id), None, "{id}");
            assert_eq!(details(&ws, id), None, "{id}");
        }
    }

    #[test]
    fn an_agent_is_changed_by_hand() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws.create_agent("Email", "Does the email").unwrap();
        set(&ws, &id, Field::Name, Some(" Inbox ")).unwrap();
        set(&ws, &id, Field::Icon, Some("fluent:mail")).unwrap();
        let agent = &list(&ws)[0];
        assert_eq!(agent.name, "Inbox");
        assert_eq!(agent.icon.as_deref(), Some("fluent:mail"));
        assert_eq!(agent.description, "Does the email");

        assert!(set(&ws, &id, Field::Name, Some("  ")).is_err());
        assert!(set(&ws, &id, Field::Icon, Some("assets/../x.png")).is_err());
        assert!(set(&ws, "nobody", Field::Name, Some("X")).is_err());
        set(&ws, &id, Field::Icon, None).unwrap();
        assert_eq!(list(&ws)[0].icon, None);
        assert_eq!(list(&ws)[0].name, "Inbox");
    }

    #[test]
    fn a_skill_gets_a_new_title_by_hand() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws.create_agent("Email", "").unwrap();
        ws.write_skill(
            &id,
            &Skill {
                id: "reply".into(),
                title: "Reply".into(),
                description: "Answers.".into(),
                instructions: "Write back.\n".into(),
            },
        )
        .unwrap();
        set_skill_title(&ws, &id, "reply", " Answer an email ").unwrap();
        let skill = ws.read_skill(&id, "reply").unwrap();
        assert_eq!(skill.title, "Answer an email");
        assert_eq!(
            (skill.description.as_str(), skill.instructions.as_str()),
            ("Answers.", "Write back.\n")
        );
        assert!(set_skill_title(&ws, &id, "reply", " ").is_err());
        assert!(set_skill_title(&ws, &id, "gone", "X").is_err());
        assert!(set_skill_title(&ws, "nobody", "reply", "X").is_err());
    }

    #[test]
    fn the_sidebar_lists_an_agents_skills_by_title() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws.create_agent("Email", "").unwrap();
        for (skill, title) in [("triage", "Triage the inbox"), ("reply", "Answer an email")] {
            ws.write_skill(
                &id,
                &Skill {
                    id: skill.into(),
                    title: title.into(),
                    description: String::new(),
                    instructions: String::new(),
                },
            )
            .unwrap();
        }
        let titles: Vec<(String, String)> = list(&ws)[0]
            .skills
            .iter()
            .map(|s| (s.id.clone(), s.title.clone()))
            .collect();
        assert_eq!(
            titles,
            [
                ("reply".into(), "Answer an email".into()),
                ("triage".into(), "Triage the inbox".into())
            ]
        );
    }

    #[test]
    fn a_new_skill_takes_its_id_from_its_title() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let id = ws.create_agent("Coach", "").unwrap();
        assert_eq!(
            new_skill(&ws, &id, " Check the hook! ").unwrap(),
            "check-the-hook"
        );
        let skill = ws.read_skill(&id, "check-the-hook").unwrap();
        assert_eq!(
            (
                skill.title.as_str(),
                skill.description.as_str(),
                skill.instructions.as_str()
            ),
            ("Check the hook!", "", "")
        );
        assert_eq!(new_skill(&ws, &id, "Check the hook").unwrap(), "check-the-hook-2");
        assert_eq!(new_skill(&ws, &id, "Check the hook").unwrap(), "check-the-hook-3");
        assert_eq!(new_skill(&ws, &id, "Résumé review").unwrap(), "r-sum-review");
        assert_eq!(new_skill(&ws, &id, "日本語").unwrap(), "skill");
        let long = new_skill(&ws, &id, &"word ".repeat(30)).unwrap();
        assert!(is_skill_id(&long) && long.len() <= 60, "{long}");
        for made in ws.list_skills(&id).unwrap() {
            assert!(is_skill_id(&made.id), "{}", made.id);
        }
        assert!(new_skill(&ws, &id, "  ").is_err());
        assert!(new_skill(&ws, "nobody", "X").is_err());
    }
}
