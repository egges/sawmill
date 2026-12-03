//! Agents: teammates defined by files in a space
//! (`docs/agents-design.md`).
//!
//! ```text
//! agents/<agent>/agent.json                   {"id", "name", "description", "icon"?, "harness"?, ...}
//! agents/<agent>/skills/<skill>/SKILL.md      one job, in the open Agent Skills format
//! agents/<agent>/skills/<skill>/...           files the skill points to, as it likes
//! agents/<agent>/notes.md                     feedback, read at the start of every run
//! agents/<agent>/runs/<run>.json              what one run did
//! agents/<agent>/inbox/<item>.json            what it has for a person ([`crate::inbox`])
//! agents/<agent>/assets/                     its uploaded icon, and the agent's own files
//! agents/<agent>/scripts/, ui/                the agent's own, as it likes
//! databases/<db>/schema.json                  with "agent": "<agent>": its own tables
//! .docsync/agents/<agent>/                    this device's own: downloads, caches
//! ```
//!
//! An agent is an entity, like a page ([`crate::layout::dir_entity`]):
//! deleted on one device while changed on another, it comes back whole.
//! Its tables are ordinary databases, rows and all, so they read, merge and
//! show like any other; their `agent` field says whose they are.
//!
//! The manifest holds more than [`Agent`] reads (rules, connections,
//! schedules): those fields are still being designed and are kept as they
//! are. Reading is lenient, since an agent's files are edited by hand and by
//! the harness that runs it.

use std::fs;
use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::error::IoContext;
use crate::front_matter;
use crate::layout::{AGENTS_DIR, DATABASE_SCHEMA, DEVICE_DIR, PAGE_ASSETS};
use crate::workspace::{Workspace, list_ids, new_id, save_new_file};
use crate::{Error, Result};

pub const AGENT_MANIFEST: &str = "agent.json";
pub const AGENT_SKILLS: &str = "skills";
pub const SKILL_FILE: &str = "SKILL.md";
pub const AGENT_NOTES: &str = "notes.md";
pub const AGENT_RUNS: &str = "runs";
/// The field of agent.json that holds its icon, as a page's meta.json does.
pub const AGENT_ICON: &str = "icon";
/// The longest `description` the open format allows a skill, in characters.
pub const MAX_SKILL_DESCRIPTION: usize = 1024;
/// A skill's file longer than this isn't read for showing.
const SHOWN_FILE_LIMIT: u64 = 256 * 1024;

/// Who an agent is, from its `agent.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct Agent {
    pub id: String,
    pub name: String,
    /// One line on what it does.
    pub description: String,
    /// An emoji, `fluent:<name>`, or `assets/<file>` in the agent's folder.
    pub icon: Option<String>,
    /// The provider that runs it (`claude-code`, `codex`); the device's
    /// choice when there is none.
    pub harness: Option<String>,
}

impl Agent {
    /// `id` is the agent's folder name, which wins over an `id` field that
    /// disagrees.
    pub fn from_json(id: &str, value: &Value) -> Agent {
        let text = |key: &str| value[key].as_str().unwrap_or_default().trim().to_string();
        Agent {
            id: id.to_string(),
            name: text("name"),
            description: text("description"),
            icon: Some(text(AGENT_ICON)).filter(|i| !i.is_empty()),
            harness: Some(text("harness")).filter(|h| !h.is_empty()),
        }
    }
}

/// One job an agent can do: a `SKILL.md` to read, and a button.
#[derive(Debug, Clone, PartialEq)]
pub struct Skill {
    /// The folder's name, which never changes, so a schedule that names the
    /// skill keeps working.
    pub id: String,
    /// The label used everywhere: `metadata.title`, else the id made
    /// readable. The open format's `name` must equal the id, and has no
    /// field for a label, so the title goes in `metadata`.
    pub title: String,
    /// What it does and when to use it.
    pub description: String,
    /// The instructions: the file without its front matter.
    pub instructions: String,
}

impl Skill {
    pub(crate) fn from_markdown(id: &str, markdown: &str) -> Skill {
        let (properties, instructions) = match front_matter::parse(markdown) {
            Some(fm) => (fm.properties, fm.body),
            None => (Map::new(), markdown.to_string()),
        };
        let text = |value: Option<&Value>| {
            value
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
        };
        let title =
            text(properties.get("metadata").and_then(|m| m.get("title"))).unwrap_or_else(|| readable(id));
        // The title stands in for a description not written yet (`to_markdown`).
        let description = text(properties.get("description")).filter(|d| *d != title);
        Skill {
            id: id.to_string(),
            title,
            description: description.unwrap_or_default(),
            // As written: the blank line after the front matter isn't part of it.
            instructions: instructions.trim_start_matches(['\r', '\n']).to_string(),
        }
    }

    /// The file, with `kept`: the fields of the front matter on disk that
    /// this doesn't read (`license`, `allowed-tools`, other `metadata`), so
    /// a skill written for another harness keeps them.
    fn to_markdown(&self, mut kept: Map<String, Value>) -> String {
        // JSON is YAML (strings double-quoted, escapes and all; objects and
        // lists in flow style), so every value is written as JSON.
        let mut metadata = match kept.remove("metadata") {
            Some(Value::Object(map)) => map,
            _ => Map::new(),
        };
        metadata.remove("title");
        for field in ["name", "description", "title"] {
            kept.remove(field);
        }
        // The open format needs a description: the title until there is one.
        let description = [&self.description, &self.title, &self.id]
            .into_iter()
            .find(|s| !s.is_empty())
            .expect("a skill has an id");
        let mut text = format!(
            "---\nname: {}\ndescription: {}\n",
            self.id,
            Value::from(description.as_str())
        );
        for (key, value) in &kept {
            text.push_str(&format!("{}: {value}\n", yaml_key(key)));
        }
        // The title first, where people look for it.
        text.push_str(&format!(
            "metadata:\n  title: {}\n",
            Value::from(self.title.as_str())
        ));
        for (key, value) in &metadata {
            text.push_str(&format!("  {}: {value}\n", yaml_key(key)));
        }
        text.push_str("---\n\n");
        text.push_str(self.instructions.trim_start_matches('\n'));
        text
    }
}

/// A file in a skill's folder besides its `SKILL.md`: a longer reference,
/// a template, a script.
#[derive(Debug, Clone, PartialEq)]
pub struct SkillFile {
    /// Its path in the skill's folder, with `/` between folders.
    pub path: String,
    /// What's in it, when it's text of a size to show.
    pub text: Option<String>,
}

/// Whether `id` can name a skill: what the open format allows for `name`,
/// 1 to 64 lowercase letters, digits and single hyphens, not at either end.
pub fn is_skill_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
        && !id.ends_with('-')
        && !id.contains("--")
}

/// A key as YAML reads it: as it is when it's a plain word
/// (`allowed-tools`), else quoted.
fn yaml_key(key: &str) -> String {
    let plain = !key.is_empty()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && !key.starts_with('-');
    if plain {
        key.to_string()
    } else {
        Value::from(key).to_string()
    }
}

/// `check-hook` as "Check hook".
fn readable(id: &str) -> String {
    let words = id.replace('-', " ");
    let mut chars = words.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// Where a run stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunStatus {
    Working,
    /// Waiting for a person: a question, or something to approve.
    NeedsYou,
    Done,
    Failed,
    /// Stopped on the device it ran on.
    Stopped,
    /// Cancelled from any device, for when its device is gone or it's stuck.
    Cancelled,
}

impl RunStatus {
    const ALL: [RunStatus; 6] = [
        RunStatus::Working,
        RunStatus::NeedsYou,
        RunStatus::Done,
        RunStatus::Failed,
        RunStatus::Stopped,
        RunStatus::Cancelled,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            RunStatus::Working => "working",
            RunStatus::NeedsYou => "needs-you",
            RunStatus::Done => "done",
            RunStatus::Failed => "failed",
            RunStatus::Stopped => "stopped",
            RunStatus::Cancelled => "cancelled",
        }
    }

    pub fn parse(text: &str) -> Option<RunStatus> {
        Self::ALL.into_iter().find(|s| s.as_str() == text)
    }
}

/// The record of one run, which syncs, so every device shows what
/// happened. The device that runs it writes it when the run starts and when
/// it ends or waits for a person. What it left for a person is an Inbox
/// item ([`crate::inbox`]).
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub id: String,
    /// The id of the device it runs on, where its conversation stays.
    pub device: String,
    /// Seconds since the Unix epoch.
    pub started: i64,
    pub ended: Option<i64>,
    /// The person who started it, by id; `None` for a schedule.
    pub person: Option<String>,
    /// The skill it does, by id, or what it was asked in words.
    pub skill: Option<String>,
    pub asked: Option<String>,
    pub status: RunStatus,
    /// One line for lists: "23 new: 14 archived, 6 drafts, 3 for you".
    pub summary: String,
}

impl Run {
    /// A run starting now on `device`.
    pub fn start(device: &str, started: i64) -> Run {
        Run {
            id: new_id(),
            device: device.to_string(),
            started,
            ended: None,
            person: None,
            skill: None,
            asked: None,
            status: RunStatus::Working,
            summary: String::new(),
        }
    }

    /// Read a record. `None` when it's no record: no device, no start, or
    /// a status this version doesn't know.
    pub fn from_json(id: &str, value: &Value) -> Option<Run> {
        let text = |key: &str| value[key].as_str().map(String::from);
        Some(Run {
            id: id.to_string(),
            device: text("device")?,
            started: value["started"].as_i64()?,
            ended: value["ended"].as_i64(),
            person: text("person"),
            skill: text("skill"),
            asked: text("asked"),
            status: RunStatus::parse(value["status"].as_str()?)?,
            summary: text("summary").unwrap_or_default(),
        })
    }

    /// Its fields, with `null` for those it doesn't have, so writing them
    /// removes them from the file.
    fn fields(&self) -> Map<String, Value> {
        let json = json!({
            "id": self.id,
            "device": self.device,
            "started": self.started,
            "ended": self.ended,
            "person": self.person,
            "skill": self.skill,
            "asked": self.asked,
            "status": self.status.as_str(),
            "summary": self.summary,
        });
        match json {
            Value::Object(map) => map,
            _ => unreachable!("an object"),
        }
    }
}

impl Workspace {
    // ---- agents --------------------------------------------------------

    /// A new agent with nothing but its manifest. Returns its id.
    pub fn create_agent(&self, name: &str, description: &str) -> Result<String> {
        let id = new_id();
        let manifest = json!({ "id": id, "name": name, "description": description });
        self.write_json(&self.agent_dir(&id).join(AGENT_MANIFEST), &manifest)?;
        Ok(id)
    }

    pub fn agent_exists(&self, id: &str) -> bool {
        self.agent_dir(id).join(AGENT_MANIFEST).is_file()
    }

    pub fn list_agents(&self) -> Result<Vec<String>> {
        list_ids(&self.root().join(AGENTS_DIR), Some(AGENT_MANIFEST))
    }

    /// The agent's agent.json as written, fields still being designed and all.
    pub fn read_agent_json(&self, id: &str) -> Result<Value> {
        self.read_json(&self.agent_dir(id).join(AGENT_MANIFEST))
    }

    pub fn read_agent(&self, id: &str) -> Result<Agent> {
        Ok(Agent::from_json(id, &self.read_agent_json(id)?))
    }

    /// Set a field of the agent's manifest, or remove it with `None`. A new
    /// name renames the links to it that read the old one.
    pub fn set_agent_field(&self, id: &str, key: &str, value: Option<Value>) -> Result<()> {
        let name = || self.read_agent(id).map(|a| a.name).unwrap_or_default();
        let old = (key == "name").then(name);
        self.update_json(&self.agent_dir(id).join(AGENT_MANIFEST), |manifest| {
            match value {
                Some(value) => manifest.insert(key.into(), value),
                None => manifest.remove(key),
            };
        })?;
        if let Some(old) = old {
            crate::links::retitle_links(self, crate::links::Target::Agent(id), &old, &name())?;
        }
        Ok(())
    }

    /// Save an uploaded file (its icon) in the agent's `assets/`, under
    /// `name` or a free name like it. Returns the link to it from the
    /// agent's folder, `assets/<file>`.
    pub fn add_agent_asset(&self, id: &str, name: &str, bytes: &[u8]) -> Result<String> {
        save_new_file(&self.agent_dir(id).join(PAGE_ASSETS), name, bytes)
    }

    /// Where this device keeps the agent's own state: downloads, caches,
    /// scratch files. It never syncs.
    pub fn agent_device_dir(&self, id: &str) -> PathBuf {
        self.root().join(DEVICE_DIR).join(AGENTS_DIR).join(id)
    }

    // ---- skills --------------------------------------------------------

    /// The agent's skills, ordered by id. A folder without a `SKILL.md`,
    /// or whose name can't be a skill's, isn't one.
    pub fn list_skills(&self, agent: &str) -> Result<Vec<Skill>> {
        let mut skills = Vec::new();
        for id in list_ids(&self.agent_dir(agent).join(AGENT_SKILLS), Some(SKILL_FILE))? {
            if is_skill_id(&id) {
                skills.push(self.read_skill(agent, &id)?);
            }
        }
        Ok(skills)
    }

    pub fn read_skill(&self, agent: &str, id: &str) -> Result<Skill> {
        let path = self.checked_skill_path(agent, id)?;
        let markdown = fs::read_to_string(&path).at(&path)?;
        Ok(Skill::from_markdown(id, &markdown))
    }

    /// Write a skill, new or changed. Its id must be one the open format
    /// allows ([`is_skill_id`]). Front matter fields a [`Skill`] doesn't
    /// hold stay as the file on disk has them. A new title renames the links
    /// to it that read the old one.
    pub fn write_skill(&self, agent: &str, skill: &Skill) -> Result<()> {
        let path = self.checked_skill_path(agent, &skill.id)?;
        let before = fs::read_to_string(&path).ok();
        let kept = before
            .as_deref()
            .and_then(front_matter::parse)
            .map(|fm| fm.properties)
            .unwrap_or_default();
        self.write_file(&path, skill.to_markdown(kept).as_bytes())?;
        if let Some(before) = before {
            let old = Skill::from_markdown(&skill.id, &before).title;
            let new = self.read_skill(agent, &skill.id)?.title;
            let target = crate::links::Target::Skill(agent, &skill.id);
            crate::links::retitle_links(self, target, &old, &new)?;
        }
        Ok(())
    }

    /// Delete an agent, to the Trash (see [`crate::trash`]): its folder,
    /// with its skills, notes, runs and Inbox items, and the databases that
    /// are its own, with their rows. What it keeps on this device
    /// ([`Workspace::agent_device_dir`]) stays, for when it's restored.
    pub fn delete_agent(&self, id: &str) -> Result<()> {
        if !self.agent_exists(id) {
            return Err(Error::InvalidData {
                path: self.agent_dir(id).display().to_string(),
                message: format!("there's no agent {id:?}"),
            });
        }
        for db in self.agent_databases(id)? {
            self.delete_database(&db)?;
        }
        let dir = self.agent_dir(id);
        fs::remove_dir_all(&dir).at(&dir)
    }

    /// Delete a skill with its folder, to the Trash (see [`crate::trash`]).
    pub fn delete_skill(&self, agent: &str, id: &str) -> Result<()> {
        let path = self.checked_skill_path(agent, id)?;
        let dir = path.parent().expect("a skill's file is in its folder");
        fs::remove_dir_all(dir).at(dir)
    }

    /// The files in a skill's folder besides its `SKILL.md`, by path, with
    /// the text of those that are text. Hidden files and folders are left
    /// out, and so is anything a symlink leads to.
    pub fn skill_files(&self, agent: &str, id: &str) -> Result<Vec<SkillFile>> {
        let skill = self.checked_skill_path(agent, id)?;
        let dir = skill.parent().expect("a skill's file is in its folder");
        let mut files = Vec::new();
        collect_files(dir, "", &mut files)?;
        files.retain(|f| f.path != SKILL_FILE);
        files.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(files)
    }

    /// A skill's file, refusing an id that can't be a skill's (and so
    /// can't reach outside its folder).
    fn checked_skill_path(&self, agent: &str, id: &str) -> Result<PathBuf> {
        let path = self.skill_path(agent, id);
        if !is_skill_id(id) {
            return Err(Error::InvalidData {
                path: path.display().to_string(),
                message: format!("{id:?} can't be a skill's id"),
            });
        }
        Ok(path)
    }

    fn skill_path(&self, agent: &str, id: &str) -> PathBuf {
        self.agent_dir(agent).join(AGENT_SKILLS).join(id).join(SKILL_FILE)
    }

    // ---- notes ---------------------------------------------------------

    /// The agent's notes, empty when it has none.
    pub fn read_notes(&self, agent: &str) -> Result<String> {
        let path = self.agent_dir(agent).join(AGENT_NOTES);
        match fs::read_to_string(&path) {
            Ok(notes) => Ok(notes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(e) => Err(e).at(&path),
        }
    }

    /// Add a line of feedback to the agent's notes, as a list item at the
    /// end, where two devices' additions merge.
    pub fn add_note(&self, agent: &str, note: &str) -> Result<()> {
        let note = note.split_whitespace().collect::<Vec<_>>().join(" ");
        if note.is_empty() {
            return Ok(());
        }
        let mut notes = self.read_notes(agent)?;
        if !notes.is_empty() && !notes.ends_with('\n') {
            notes.push('\n');
        }
        notes.push_str(&format!("- {note}\n"));
        self.write_file(&self.agent_dir(agent).join(AGENT_NOTES), notes.as_bytes())
    }

    /// Write the agent's notes as they are, as the editor saved them.
    pub(crate) fn write_notes_as_is(&self, agent: &str, notes: &str) -> Result<()> {
        self.write_file(&self.agent_dir(agent).join(AGENT_NOTES), notes.as_bytes())
    }

    /// Write the agent's notes whole, as changed by the agent.
    pub fn write_notes(&self, agent: &str, notes: &str) -> Result<()> {
        let mut notes = notes.trim().to_string();
        if !notes.is_empty() {
            notes.push('\n');
        }
        self.write_file(&self.agent_dir(agent).join(AGENT_NOTES), notes.as_bytes())
    }

    // ---- runs ----------------------------------------------------------

    /// Write a run's record. Fields this version doesn't know stay as they
    /// are.
    pub fn write_run(&self, agent: &str, run: &Run) -> Result<()> {
        let path = self.run_path(agent, &run.id);
        let mut record = match self.read_json(&path) {
            Ok(Value::Object(record)) => record,
            _ => Map::new(),
        };
        for (key, value) in run.fields() {
            match value {
                Value::Null => record.remove(&key),
                value => record.insert(key, value),
            };
        }
        self.write_json(&path, &Value::Object(record))
    }

    pub fn read_run(&self, agent: &str, id: &str) -> Result<Run> {
        let path = self.run_path(agent, id);
        Run::from_json(id, &self.read_json(&path)?).ok_or_else(|| Error::InvalidData {
            path: path.display().to_string(),
            message: "not a run record".into(),
        })
    }

    /// The agent's runs, newest first. Records that can't be read are left
    /// out.
    pub fn list_runs(&self, agent: &str) -> Result<Vec<Run>> {
        let ids = list_ids(&self.agent_dir(agent).join(AGENT_RUNS), None)?;
        let mut runs: Vec<Run> = ids
            .iter()
            .filter_map(|id| self.read_run(agent, id).ok())
            .collect();
        runs.sort_by(|a, b| b.started.cmp(&a.started).then_with(|| a.id.cmp(&b.id)));
        Ok(runs)
    }

    fn run_path(&self, agent: &str, id: &str) -> PathBuf {
        self.agent_dir(agent).join(AGENT_RUNS).join(format!("{id}.json"))
    }

    // ---- the agent's tables --------------------------------------------

    /// Make a database the agent's own table, or nobody's with `None`.
    pub fn set_database_agent(&self, db: &str, agent: Option<&str>) -> Result<()> {
        self.update_json(&self.database_dir(db).join(DATABASE_SCHEMA), |schema| {
            match agent {
                Some(agent) => schema.insert("agent".into(), agent.into()),
                None => schema.remove("agent"),
            };
        })
    }

    /// The databases that are the agent's own tables.
    pub fn agent_databases(&self, agent: &str) -> Result<Vec<String>> {
        let mut databases = Vec::new();
        for db in self.list_databases()? {
            if self
                .read_schema(&db)
                .is_ok_and(|s| s.agent.as_deref() == Some(agent))
            {
                databases.push(db);
            }
        }
        Ok(databases)
    }

    pub(crate) fn agent_dir(&self, id: &str) -> PathBuf {
        self.root().join(AGENTS_DIR).join(id)
    }
}

/// The files under `dir`, their paths starting with `prefix`.
fn collect_files(dir: &std::path::Path, prefix: &str, files: &mut Vec<SkillFile>) -> Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e).at(dir),
    };
    for entry in entries {
        let entry = entry.at(dir)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = format!("{prefix}{name}");
        let kind = entry.file_type().at(entry.path())?;
        if kind.is_dir() {
            collect_files(&entry.path(), &format!("{path}/"), files)?;
        } else if kind.is_file() {
            let small = entry.metadata().is_ok_and(|m| m.len() <= SHOWN_FILE_LIMIT);
            let text = small
                .then(|| fs::read(entry.path()).ok())
                .flatten()
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .filter(|text| !text.contains('\0'));
            files.push(SkillFile { path, text });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        (dir, ws)
    }

    #[test]
    fn an_agent_reads_back_and_keeps_fields_it_does_not_know() {
        let (_dir, ws) = workspace();
        let id = ws.create_agent("Email", "Triages the inbox").unwrap();
        ws.set_agent_field(&id, "keep_runs", Some("90d".into())).unwrap();
        ws.set_agent_field(&id, "harness", Some("claude-code".into()))
            .unwrap();
        assert_eq!(ws.list_agents().unwrap(), vec![id.clone()]);
        let agent = ws.read_agent(&id).unwrap();
        assert_eq!(agent.name, "Email");
        assert_eq!(agent.description, "Triages the inbox");
        assert_eq!(agent.harness.as_deref(), Some("claude-code"));
        assert_eq!(agent.icon, None);
        ws.set_agent_field(&id, AGENT_ICON, Some("📬".into())).unwrap();
        assert_eq!(ws.read_agent(&id).unwrap().icon.as_deref(), Some("📬"));
        assert_eq!(ws.read_agent_json(&id).unwrap()["keep_runs"], "90d");
    }

    #[test]
    fn a_skill_keeps_its_title_in_metadata() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Script coach", "").unwrap();
        let skill = Skill {
            id: "check-hook".into(),
            title: "Check the hook".into(),
            description: "Checks a script's first lines: do they make someone keep watching?".into(),
            instructions: "Read the script.\n".into(),
        };
        ws.write_skill(&agent, &skill).unwrap();
        let text = fs::read_to_string(ws.skill_path(&agent, "check-hook")).unwrap();
        assert!(text.starts_with("---\nname: check-hook\n"), "{text}");
        assert_eq!(ws.read_skill(&agent, "check-hook").unwrap(), skill);
        assert_eq!(ws.list_skills(&agent).unwrap(), vec![skill]);
    }

    #[test]
    fn a_skill_without_a_description_is_still_a_valid_one() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let skill = Skill {
            id: "triage".into(),
            title: "Triage the inbox".into(),
            description: String::new(),
            instructions: String::new(),
        };
        ws.write_skill(&agent, &skill).unwrap();
        let text = fs::read_to_string(ws.skill_path(&agent, "triage")).unwrap();
        assert!(text.contains("\ndescription: \"Triage the inbox\"\n"), "{text}");
        assert_eq!(ws.read_skill(&agent, "triage").unwrap(), skill);
    }

    #[test]
    fn a_rewritten_skill_keeps_the_fields_it_does_not_know() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let path = ws.skill_path(&agent, "reply");
        ws.write_file(
            &path,
            b"---\nname: reply\ndescription: Drafts replies.\nlicense: MIT\n\
              \"odd key\": 1\nallowed-tools: Read Grep\nmetadata:\n  author: anna\n  version: \"1.0\"\n---\nSteps\n",
        )
        .unwrap();
        let mut skill = ws.read_skill(&agent, "reply").unwrap();
        skill.title = "Reply to mail".into();
        ws.write_skill(&agent, &skill).unwrap();
        assert_eq!(ws.read_skill(&agent, "reply").unwrap(), skill);
        let text = fs::read_to_string(&path).unwrap();
        let fm = front_matter::parse(&text).unwrap();
        assert_eq!(fm.title.as_deref(), Some("reply"));
        assert_eq!(fm.properties["license"], "MIT");
        assert_eq!(fm.properties["allowed-tools"], "Read Grep");
        assert_eq!(fm.properties["odd key"], 1);
        assert_eq!(
            fm.properties["metadata"],
            json!({ "author": "anna", "title": "Reply to mail", "version": "1.0" })
        );
        assert!(
            text.starts_with("---\nname: reply\ndescription: \"Drafts replies.\"\n"),
            "{text}"
        );
    }

    #[test]
    fn a_skill_written_elsewhere_reads_with_a_readable_title() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let path = ws.skill_path(&agent, "triage-inbox");
        ws.write_file(
            &path,
            b"---\nname: triage-inbox\ndescription: Sorts new mail.\n---\nSteps\n",
        )
        .unwrap();
        let untitled = ws.skill_path(&agent, "plain");
        ws.write_file(&untitled, b"Just instructions\n").unwrap();
        let skills = ws.list_skills(&agent).unwrap();
        assert_eq!(skills[0].title, "Plain");
        assert_eq!(skills[0].instructions, "Just instructions\n");
        assert_eq!(skills[1].title, "Triage inbox");
        assert_eq!(skills[1].description, "Sorts new mail.");
        assert_eq!(skills[1].instructions, "Steps\n");
    }

    #[test]
    fn skill_ids_follow_the_open_format() {
        for id in ["triage", "check-hook", "v2"] {
            assert!(is_skill_id(id), "{id}");
        }
        for id in ["", "Check", "-a", "a-", "a--b", "a b", "a_b", &"a".repeat(65)] {
            assert!(!is_skill_id(id), "{id}");
        }
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let skill = Skill {
            id: "Bad Id".into(),
            title: String::new(),
            description: String::new(),
            instructions: String::new(),
        };
        assert!(ws.write_skill(&agent, &skill).is_err());
        assert!(ws.read_skill(&agent, "../../x").is_err());
    }

    #[test]
    fn notes_are_added_as_list_items() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        assert_eq!(ws.read_notes(&agent).unwrap(), "");
        ws.add_note(&agent, "Don't draft replies to recruiters,\narchive them.")
            .unwrap();
        ws.add_note(&agent, "  ").unwrap();
        ws.add_note(&agent, "Sign as Anna").unwrap();
        assert_eq!(
            ws.read_notes(&agent).unwrap(),
            "- Don't draft replies to recruiters, archive them.\n- Sign as Anna\n"
        );
        ws.write_notes(&agent, "- Sign as Anna\n\n").unwrap();
        assert_eq!(ws.read_notes(&agent).unwrap(), "- Sign as Anna\n");
        ws.write_notes(&agent, " \n").unwrap();
        assert_eq!(ws.read_notes(&agent).unwrap(), "");
    }

    #[test]
    fn run_records_read_back_newest_first() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let mut first = Run::start("mac", 100);
        first.skill = Some("triage".into());
        ws.write_run(&agent, &first).unwrap();
        let mut second = Run::start("mini", 200);
        second.asked = Some("Anything from Anna?".into());
        second.person = Some("p1".into());
        ws.write_run(&agent, &second).unwrap();

        first.status = RunStatus::NeedsYou;
        first.ended = Some(160);
        first.summary = "23 new: 14 archived, 6 drafts, 3 for you".into();
        ws.write_run(&agent, &first).unwrap();

        assert_eq!(ws.list_runs(&agent).unwrap(), vec![second, first]);
    }

    #[test]
    fn writing_a_run_keeps_fields_it_does_not_know_and_drops_emptied_ones() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let mut run = Run::start("mac", 100);
        run.skill = Some("triage".into());
        ws.write_run(&agent, &run).unwrap();
        ws.update_json(&ws.run_path(&agent, &run.id), |record| {
            record.insert("steps".into(), json!(["Read 23 emails"]));
        })
        .unwrap();
        run.skill = None;
        ws.write_run(&agent, &run).unwrap();
        let record = ws.read_json(&ws.run_path(&agent, &run.id)).unwrap();
        assert_eq!(record["steps"], json!(["Read 23 emails"]));
        assert!(record.get("skill").is_none());
        assert!(record.get("ended").is_none());
    }

    #[test]
    fn a_record_that_is_no_run_is_left_out() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let path = ws.agent_dir(&agent).join(AGENT_RUNS).join("odd.json");
        ws.write_json(
            &path,
            &json!({ "device": "mac", "started": 1, "status": "dreaming" }),
        )
        .unwrap();
        assert!(ws.list_runs(&agent).unwrap().is_empty());
        assert!(ws.read_run(&agent, "odd").is_err());
    }

    #[test]
    fn an_agents_tables_are_databases_that_name_it() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let drafts = ws.create_database("Drafts", &["to"]).unwrap();
        ws.create_database("Contacts", &[]).unwrap();
        ws.set_database_agent(&drafts, Some(&agent)).unwrap();
        assert_eq!(ws.agent_databases(&agent).unwrap(), vec![drafts.clone()]);
        assert_eq!(
            ws.read_schema(&drafts).unwrap().agent.as_deref(),
            Some(agent.as_str())
        );
        ws.set_database_agent(&drafts, None).unwrap();
        assert!(ws.agent_databases(&agent).unwrap().is_empty());
    }

    #[test]
    fn device_state_is_in_the_folder_git_ignores() {
        let (_dir, ws) = workspace();
        let dir = ws.agent_device_dir("e1");
        assert!(dir.starts_with(ws.root().join(".docsync")));
        assert!(crate::layout::GITIGNORE.contains(".docsync/"));
    }

    #[test]
    fn a_skill_spread_over_several_files_shows_them_all() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        let skill = Skill {
            id: "reply".into(),
            title: "Reply".into(),
            description: "".into(),
            instructions: "See reference/tone.md.".into(),
        };
        ws.write_skill(&agent, &skill).unwrap();
        let dir = ws.agent_dir(&agent).join(AGENT_SKILLS).join("reply");
        fs::create_dir_all(dir.join("reference")).unwrap();
        fs::write(dir.join("reference/tone.md"), "Be kind.").unwrap();
        fs::write(dir.join("logo.png"), [0u8, 159, 146, 150]).unwrap();
        fs::write(dir.join(".DS_Store"), "x").unwrap();
        assert_eq!(
            ws.skill_files(&agent, "reply").unwrap(),
            [
                SkillFile {
                    path: "logo.png".into(),
                    text: None
                },
                SkillFile {
                    path: "reference/tone.md".into(),
                    text: Some("Be kind.".into())
                },
            ]
        );
        assert!(ws.skill_files(&agent, "../..").is_err());
    }

    #[test]
    fn an_uploaded_icon_goes_in_the_agents_assets() {
        let (_dir, ws) = workspace();
        let agent = ws.create_agent("Email", "").unwrap();
        assert_eq!(
            ws.add_agent_asset(&agent, "icon.png", b"x").unwrap(),
            "assets/icon.png"
        );
        assert_eq!(
            ws.add_agent_asset(&agent, "icon.png", b"y").unwrap(),
            "assets/icon-2.png"
        );
        assert!(ws.agent_dir(&agent).join("assets/icon-2.png").is_file());
    }
}
