//! The agents of a space, as the agent panel shows them and talks to them
//! (`docs/agents-design.md`). Their files are the docsync crate's
//! (`docsync::agent`); this is what the window needs of them.

use std::path::PathBuf;

use docsync::Workspace;
use serde::Serialize;
use tauri::State;

use crate::ai;
use crate::commands::{self, AppState, CmdResult};

/// An agent in the panel's picker.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AgentSummary {
    pub id: String,
    pub name: String,
    /// One line on what it does.
    pub description: String,
}

/// An agent as its page shows it: who it is, its skills and its notes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AgentDetails {
    pub id: String,
    pub name: String,
    /// One line on what it does.
    pub description: String,
    pub skills: Vec<SkillSummary>,
    /// What people told it about its work, as Markdown.
    pub notes: String,
}

/// One of an agent's skills, by its label and what it does.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkillSummary {
    pub id: String,
    pub title: String,
    pub description: String,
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
        .map(|agent| AgentSummary {
            name: name(&agent),
            id: agent.id,
            description: agent.description,
        })
        .collect();
    agents.sort_by_key(|agent| agent.name.to_lowercase());
    agents
}

/// The agent `id`, if the space has it. The id comes from the window, so it
/// must be one of the space's before it names a folder.
fn read(ws: &Workspace, id: &str) -> Option<docsync::agent::Agent> {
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
        .map(|skill| SkillSummary {
            id: skill.id,
            title: skill.title,
            description: skill.description,
        })
        .collect();
    Some(AgentDetails {
        name: name(&agent),
        id: agent.id,
        description: agent.description,
        skills,
        notes: ws.read_notes(id).unwrap_or_default().trim().to_string(),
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

/// Who the agent `id` is, as the AI gets it: its name and what it does,
/// its skills and its notes, with the rules every agent answers by and how
/// it changes itself. `None` when the space has no such agent.
pub fn instructions(ws: &Workspace, id: &str) -> Option<String> {
    let agent = read(ws, id)?;
    let mut text = format!(
        "You are “{}”, an agent in Sawmill, an app where a team keeps its pages and databases.",
        name(&agent)
    );
    if !agent.description.is_empty() {
        text.push_str(&format!(" What you do: {}", agent.description));
    }
    text.push_str(&format!("\n\n{}\n\n{IMPROVING}", ai::RULES));
    let skills = ws.list_skills(id).unwrap_or_default();
    if !skills.is_empty() {
        text.push_str(
            "\n\nYour skills, the jobs you do. When you're asked for one, or the request fits \
             one, follow its instructions.",
        );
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
            "\n\nWhat people told you about your work before. Keep to it:\n\n<notes>\n{}\n</notes>",
            notes.trim()
        ));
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

#[cfg(test)]
mod tests {
    use super::*;
    use docsync::agent::Skill;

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
        assert!(plain.contains(ai::RULES) && plain.contains(IMPROVING));
        assert!(!plain.contains("<skill") && !plain.contains("<notes>"));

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
        assert_eq!(agent.name, "Untitled agent");
        assert_eq!(agent.description, "Helps write video scripts.");
        assert_eq!(
            agent.skills,
            [SkillSummary {
                id: "check-hook".into(),
                title: "Check the hook".into(),
                description: "Checks a script's first lines.".into(),
            }]
        );
        assert_eq!(agent.notes, "- Keep it short.");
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
}
