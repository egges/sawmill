//! The tools an agent has for changing itself: its name and what it does,
//! its skills (to the Trash too) and its notes (`docs/agents-design.md`). Only a server started
//! for an agent has them, and only for that agent; one started to make a
//! new agent can make one, and then has them for it.

use docsync::agent::{MAX_SKILL_DESCRIPTION, Skill, is_skill_id};
use serde_json::{Value, json};

use super::{Tools, optional, required};
use crate::commands::{CmdResult, text};

/// Whom the server works for besides the person: nobody, an agent of the
/// workspace, or an agent still to be made.
#[derive(Debug, Clone, PartialEq)]
pub enum For {
    Anyone,
    Agent(String),
    NewAgent,
}

/// How `sawmill mcp <folder> --agent <id>` names an agent still to be made.
/// An agent's id is twelve letters and digits, so never this.
pub const NEW_AGENT: &str = "new";

impl For {
    /// From the `--agent` argument.
    pub fn from_arg(agent: Option<&str>) -> Self {
        match agent {
            None => Self::Anyone,
            Some(NEW_AGENT) => Self::NewAgent,
            Some(id) => Self::Agent(id.to_string()),
        }
    }
}

/// The tools for `who`, as `tools/list` gives them.
pub fn definitions(who: &For) -> Vec<Value> {
    let mut tools = Vec::new();
    if *who == For::Anyone {
        return tools;
    }
    if *who == For::NewAgent {
        tools.push(json!({
            "name": "create_agent",
            "description": "Make the new agent, once you know what it should do. Then give it its \
                            skills with write_skill. Can be done once.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "A short name, such as “Script coach”." },
                    "description": { "type": "string", "description": "One line on what it does." },
                },
                "required": ["name", "description"],
            },
        }));
    }
    tools.extend([
        json!({
            "name": "update_agent",
            "description": "Change the agent's name, the line on what it does, or both.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "description": { "type": "string" },
                },
            },
        }),
        json!({
            "name": "write_skill",
            "description": "Add a skill to the agent, or change one: a job it does, with the \
                            instructions it follows for it. Giving the id of a skill it has \
                            replaces that skill whole.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Lowercase letters, digits and hyphens, such as “check-hook”. Never changes once made." },
                    "title": { "type": "string", "description": "What the person sees, such as “Check the hook”." },
                    "description": { "type": "string", "description": "What it does and when to use it, in a sentence or two; at most 1,024 characters." },
                    "instructions": { "type": "string", "description": "The steps, as Markdown, written to the agent." },
                },
                "required": ["id", "title", "description", "instructions"],
            },
        }),
        json!({
            "name": "delete_skill",
            "description": "Move one of the agent's skills to the Trash, when the user asks for \
                            it. It can be restored with restore_from_trash.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string", "description": "The skill's id." } },
                "required": ["id"],
            },
        }),
        json!({
            "name": "update_notes",
            "description": "The agent's notes: feedback on how it works, which it reads before \
                            everything it does. Give “add” for one more note, or “text” for all \
                            of them again (to change or remove one).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "add": { "type": "string", "description": "A note, in a line." },
                    "text": { "type": "string", "description": "All the notes, as a Markdown list." },
                },
            },
        }),
    ]);
    tools
}

impl Tools {
    /// Run one of these tools; `None` when it's none of them.
    pub(super) fn call_itself(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        if self.who == For::Anyone {
            return None;
        }
        Some(match name {
            "create_agent" if self.who == For::NewAgent => self.create_agent(args),
            "create_agent" => Err("The agent is made already: change it with update_agent.".into()),
            "update_agent" => self.update_agent(args),
            "write_skill" => self.write_skill(args),
            "delete_skill" => self.delete_skill(args),
            "update_notes" => self.update_notes(args),
            _ => return None,
        })
    }

    /// The agent these tools are for, once there is one.
    pub(super) fn agent(&self) -> CmdResult<String> {
        match &self.who {
            For::Agent(id) => Ok(id.clone()),
            _ => Err("Make the agent first, with create_agent.".into()),
        }
    }

    fn create_agent(&mut self, args: &Value) -> CmdResult<Value> {
        let name = required(args, "name")?.trim();
        if name.is_empty() {
            return Err("Give the agent a name.".into());
        }
        let description = required(args, "description")?.trim();
        let id = self.edit(&format!("Create agent “{name}”"), |edit| {
            edit.workspace().create_agent(name, description).map_err(text)
        })?;
        self.who = For::Agent(id.clone());
        Ok(json!({ "id": id }))
    }

    fn update_agent(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let name = optional(args, "name").map(str::trim);
        let description = optional(args, "description").map(str::trim);
        if name.is_some_and(str::is_empty) {
            return Err("The agent needs a name.".into());
        }
        if name.is_none() && description.is_none() {
            return Err("Give a new “name”, “description” or both.".into());
        }
        self.edit("Change agent", |edit| {
            let ws = edit.workspace();
            for (key, value) in [("name", name), ("description", description)] {
                if let Some(value) = value {
                    ws.set_agent_field(&agent, key, Some(value.into()))
                        .map_err(text)?;
                }
            }
            Ok(())
        })?;
        Ok(json!({ "ok": true }))
    }

    fn write_skill(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let id = required(args, "id")?.trim();
        if !is_skill_id(id) {
            return Err(format!(
                "“{id}” can't be a skill's id: use lowercase letters, digits and single hyphens."
            ));
        }
        let description = required(args, "description")?.trim();
        if description.chars().count() > MAX_SKILL_DESCRIPTION {
            return Err(format!(
                "A skill's description is at most {MAX_SKILL_DESCRIPTION} characters: \
                 say what it does and when to use it, and put the rest in its instructions."
            ));
        }
        let skill = Skill {
            id: id.to_string(),
            title: required(args, "title")?.trim().to_string(),
            description: description.to_string(),
            instructions: format!("{}\n", required(args, "instructions")?.trim()),
        };
        let new = self.ws().read_skill(&agent, id).is_err();
        self.edit(&format!("Write skill “{}”", skill.title), |edit| {
            edit.workspace().write_skill(&agent, &skill).map_err(text)
        })?;
        Ok(json!({ "id": id, "new": new }))
    }

    fn delete_skill(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let id = required(args, "id")?.trim();
        let skill = self
            .ws()
            .read_skill(&agent, id)
            .map_err(|_| format!("The agent has no skill “{id}”."))?;
        self.edit(&format!("Move skill “{}” to the Trash", skill.title), |edit| {
            edit.workspace().delete_skill(&agent, id).map_err(text)
        })?;
        Ok(json!({ "id": id, "title": skill.title }))
    }

    fn update_notes(&mut self, args: &Value) -> CmdResult<Value> {
        let agent = self.agent()?;
        let (add, whole) = (optional(args, "add"), optional(args, "text"));
        if add.is_some() == whole.is_some() {
            return Err("Give one of “add” or “text”.".into());
        }
        self.edit("Change agent notes", |edit| {
            let ws = edit.workspace();
            match add {
                Some(note) => ws.add_note(&agent, note),
                None => ws.write_notes(&agent, whole.unwrap_or_default()),
            }
            .map_err(text)
        })?;
        Ok(json!({ "ok": true }))
    }
}
