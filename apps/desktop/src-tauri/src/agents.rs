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

/// Who the agent `id` is, as the AI gets it: its name and what it does,
/// its skills and its notes, with the rules every agent answers by. `None`
/// when the space has no such agent; the id comes from the window, so it
/// must be one of the space's before it names a folder.
pub fn instructions(ws: &Workspace, id: &str) -> Option<String> {
    if !ws.list_agents().ok()?.iter().any(|agent| agent == id) {
        return None;
    }
    let agent = ws.read_agent(id).ok()?;
    let mut text = format!(
        "You are “{}”, an agent in Sawmill, an app where a team keeps its pages and databases.",
        name(&agent)
    );
    if !agent.description.is_empty() {
        text.push_str(&format!(" What you do: {}", agent.description));
    }
    text.push_str(&format!("\n\n{}", ai::RULES));
    let skills = ws.list_skills(id).unwrap_or_default();
    if !skills.is_empty() {
        text.push_str(
            "\n\nYour skills, the jobs you do. When you're asked for one, or the request fits \
             one, follow its instructions.",
        );
        for skill in skills {
            text.push_str(&format!("\n\n<skill title=\"{}\">\n", skill.title));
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
        assert!(plain.contains(ai::RULES));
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
            "<skill title=\"Check the hook\">\nChecks a script's first lines.\n\nRead the first lines.\n</skill>"
        ));
        assert!(full.contains("<notes>\n- Keep it short.\n</notes>"));
    }

    #[test]
    fn only_the_spaces_own_agents_answer() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        for id in ["nobody", "../..", ""] {
            assert_eq!(instructions(&ws, id), None, "{id}");
        }
    }
}
