//! Chats with the AI about the open workspace: ask about what's in it, or
//! have pages, databases and rows made or changed.
//!
//! Each chat is a file on this device, `.docsync/chats/<id>.json`, which
//! never syncs: the questions, the answers and what the AI did for each
//! (`steps.rs`). The window shows one at a time and lists the earlier ones.
//! A chat is with Sawyer or with one of the space's agents
//! (`agents.rs`), and several can be answering at once. A chat with an
//! agent can also change the agent, and one that starts as "New agent"
//! makes an agent and is with it from then on.
//! The provider keeps each conversation itself, so a question continues
//! its chat's, also after a restart. What the AI changes goes straight into
//! the pages, through the app's MCP server, like an edit from another
//! device.
//!
//! Everything a provider printed for a question is kept beside them, in
//! `.docsync/ai-runs/`, the last few only: for whoever looks into an answer
//! that went wrong. Like the chats, it holds page text and stays here.

mod steps;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use docsync::Workspace;
use docsync::layout::DEVICE_DIR;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::agents;
use crate::ai::device::{self, OnDevice};
use crate::ai::{self, AiState, Conversation, Ended, Event, Provider, Request, Stop, Use};
use crate::commands::{self, AppState, CmdResult};
use crate::mcp::NEW_AGENT;
use crate::tree;
use crate::util::now_ms;

pub use steps::{Asking, Step};

const CHATS_DIR: &str = "chats";
const RUNS_DIR: &str = "ai-runs";
/// How many questions' output is kept.
const RUNS_KEPT: usize = 20;

/// A chat as it's kept. Its id, which is also its file's name, is when it
/// started.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Chat {
    /// The agent it's with, by id; Sawyer without one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    agent: Option<String>,
    /// The provider it's with, and what that calls the conversation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    conversation: Option<String>,
    #[serde(default)]
    turns: Vec<Turn>,
}

/// A question and what came of it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub question: String,
    /// Milliseconds since the Unix epoch.
    pub asked: u64,
    /// As Markdown; as far as it got, when it was stopped or failed.
    #[serde(default)]
    pub answer: String,
    #[serde(default)]
    pub steps: Vec<Step>,
    /// Why there's no whole answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
    /// The person stopped it.
    #[serde(default)]
    pub stopped: bool,
}

impl Chat {
    fn dir(root: &Path) -> PathBuf {
        root.join(DEVICE_DIR).join(CHATS_DIR)
    }

    fn path(root: &Path, id: &str) -> PathBuf {
        Self::dir(root).join(format!("{id}.json"))
    }

    /// A file that isn't there or can't be read is a chat that hasn't
    /// started.
    fn load(root: &Path, id: &str) -> Self {
        fs::read(Self::path(root, id))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save(&self, root: &Path, id: &str) -> std::io::Result<()> {
        fs::create_dir_all(Self::dir(root))?;
        fs::write(
            Self::path(root, id),
            serde_json::to_vec_pretty(self).expect("serializable"),
        )
    }
}

/// Ids come from the window, which names a new chat by when it started,
/// and name files: digits only.
pub(crate) fn check_id(id: &str) -> CmdResult<()> {
    if !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err("There's no such chat.".into())
    }
}

/// A chat in the list of earlier ones.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    id: String,
    /// What it's about: its first question, shortened.
    title: String,
    /// The agent it's with; Sawyer without one.
    agent: Option<String>,
    /// When its last question was asked, in milliseconds since the Unix
    /// epoch.
    asked: u64,
}

/// How much of a chat's first question names it.
const TITLE_LENGTH: usize = 80;

fn title(question: &str) -> String {
    let line = question.lines().next().unwrap_or_default().trim();
    match line.char_indices().nth(TITLE_LENGTH) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line.to_string(),
    }
}

/// Every chat, the one asked in last first.
fn list(root: &Path) -> Vec<ChatSummary> {
    let mut chats: Vec<ChatSummary> = fs::read_dir(Chat::dir(root))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let id = name.strip_suffix(".json")?;
            check_id(id).ok()?;
            let chat = Chat::load(root, id);
            Some(ChatSummary {
                id: id.to_string(),
                title: title(&chat.turns.first()?.question),
                asked: chat.turns.last()?.asked,
                agent: chat.agent,
            })
        })
        .collect();
    chats.sort_by(|a, b| b.asked.cmp(&a.asked).then_with(|| b.id.cmp(&a.id)));
    chats
}

/// What the window shows of an answer while it's written.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Progress {
    Text {
        text: String,
    },
    /// Something it did in the workspace, once that's done.
    Step {
        step: Step,
    },
    /// It asks to do something on this device, and waits for the person's
    /// answer (`chat_answer`).
    Asking {
        asking: Asking,
    },
}

/// What a question is asked with, besides its words.
pub(crate) enum With<'a> {
    /// The page the person has open, by id.
    Page(Option<&'a str>),
    /// The whole prompt, made elsewhere (an answer given in the Inbox): the
    /// question is then only what the chat shows.
    Prompt(String),
}

/// The question as the AI gets it: with the page the person has open, so
/// "this page" means something.
fn prompt(question: &str, open: Option<&tree::PageSummary>) -> String {
    match open {
        Some(page) => {
            let title = if page.title.is_empty() {
                "Untitled"
            } else {
                &page.title
            };
            format!(
                "[The person has the page “{title}” open (id {}). “This page” means that one.]\n\n{question}",
                page.id
            )
        }
        None => question.to_string(),
    }
}

/// Where the output for the question asked at `asked` is kept, after
/// removing the oldest ones.
fn record_for(root: &Path, asked: u64) -> PathBuf {
    let dir = root.join(DEVICE_DIR).join(RUNS_DIR);
    let mut kept: Vec<PathBuf> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "jsonl"))
        .collect();
    // Named by when they were asked, so by age.
    kept.sort();
    let too_many = (kept.len() + 1).saturating_sub(RUNS_KEPT);
    for old in kept.iter().take(too_many) {
        let _ = fs::remove_file(old);
    }
    dir.join(format!("{asked:013}.jsonl"))
}

/// Ask `provider` the next question of `chat`, or the first of a new one
/// with `agent` (`None`: Sawyer), and keep what came of it. A chat
/// stays with the agent it started with; one that's gone from the space
/// isn't asked. `sawyer` is what Sawyer may use on this device, for a chat
/// with Sawyer; an agent's is beside it in the space.
// Each is something else the question needs.
#[allow(clippy::too_many_arguments)]
pub(crate) fn ask(
    provider: &dyn Provider,
    root: &Path,
    chat_id: &str,
    agent: Option<&str>,
    sawyer: Option<OnDevice>,
    question: String,
    with: With,
    stop: &Stop,
    on_progress: &mut dyn FnMut(Progress),
) -> CmdResult<Turn> {
    let ws = Workspace::new(root);
    let id = provider.about().id;
    let asked = now_ms();
    let chat = Chat::load(root, chat_id);
    let agent = if chat.turns.is_empty() {
        agent.map(str::to_string)
    } else {
        chat.agent
    };
    let device = match agent.as_deref() {
        None => sawyer,
        Some(NEW_AGENT) => None,
        Some(agent) => Some(agents::device::on_device(&ws, agent)),
    };
    let instructions = match agent.as_deref() {
        None => match &device {
            Some(device) => format!("{}\n\n{}", ai::INSTRUCTIONS, device::instructions(device)).into(),
            None => ai::INSTRUCTIONS.into(),
        },
        Some(NEW_AGENT) => agents::MAKING.into(),
        Some(agent) => agents::instructions(&ws, agent)
            .ok_or("This agent isn't in the space any more.")?
            .into(),
    };
    let mut turn = Turn {
        question,
        asked,
        ..Turn::default()
    };
    let prompt = match with {
        With::Page(page) => {
            let open = page.and_then(|id| {
                tree::list_pages(&ws)
                    .unwrap_or_default()
                    .into_iter()
                    .find(|page| page.id == id)
            });
            prompt(&turn.question, open.as_ref())
        }
        With::Prompt(prompt) => prompt,
    };
    let request = Request {
        prompt,
        instructions,
        tools: true,
        agent: agent.clone(),
        workspace: root.to_path_buf(),
        device,
        // Another provider knows nothing of what was said to this one.
        conversation: match chat.conversation {
            Some(conversation) if chat.provider.as_deref() == Some(id) => {
                Conversation::Continue(conversation)
            }
            _ => Conversation::New,
        },
        record: Some(record_for(root, asked)),
    };
    let mut conversation = None;
    // The agent this chat made, if it made one.
    let mut made = None;
    // Tool calls that haven't answered yet, by id.
    let mut calls = HashMap::new();
    let ended = ai::ask(provider, &request, stop, &mut |event| match event {
        Event::Conversation { id } => conversation = Some(id),
        Event::Text { text } => {
            turn.answer.push_str(&text);
            on_progress(Progress::Text { text });
        }
        Event::Tool { id, name, input } => {
            calls.insert(id, (name, input));
        }
        Event::ToolDone { id, failed, result } => {
            if let Some((name, input)) = calls.remove(&id) {
                if name == "create_agent" && !failed {
                    made = made_agent(&result);
                }
                let step = steps::step(&ws, &name, &input, &result, failed);
                turn.steps.push(step.clone());
                on_progress(Progress::Step { step });
            }
        }
        Event::Permission {
            id,
            tool,
            input,
            description,
        } => on_progress(Progress::Asking {
            asking: steps::asking(id, &tool, &input, description),
        }),
    });
    match ended {
        // A provider that didn't write its answer in pieces.
        Ended::Answered(answer) if turn.answer.trim().is_empty() => turn.answer = answer.text,
        Ended::Answered(_) => {}
        Ended::Stopped => turn.stopped = true,
        Ended::Failed(problem) => turn.problem = Some(problem),
    }
    // Read again: only this adds to it, but be sure nothing is lost.
    let mut chat = Chat::load(root, chat_id);
    chat.agent = made.or(agent);
    if conversation.is_some() {
        chat.conversation = conversation;
        chat.provider = Some(id.to_string());
    }
    chat.turns.push(turn.clone());
    if let Err(e) = chat.save(root, chat_id) {
        crate::devlog::warn("ai", format!("Couldn't keep the chat: {e}"));
    }
    Ok(turn)
}

/// The new agent's id, from what `create_agent` answered.
fn made_agent(result: &str) -> Option<String> {
    let result: serde_json::Value = serde_json::from_str(result).ok()?;
    result["id"].as_str().map(str::to_string)
}

/// The place in [`AiState`] for an answer in `chat` of the space at `root`.
pub(crate) fn answering(root: &Path, chat: &str) -> String {
    format!("chat {chat} in {}", root.display())
}

/// The chats on this device, for the window.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatList {
    chats: Vec<ChatSummary>,
    /// The connected AI's name; without one there's nobody to ask.
    ai: Option<&'static str>,
}

#[tauri::command]
pub async fn chat_list(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
) -> CmdResult<ChatList> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    commands::blocking("chat_list", move || {
        Ok(ChatList {
            chats: list(&root),
            ai: ai::connected(&commands::load_settings(&app), Use::Text)
                .map(|provider| provider.about().name),
        })
    })
    .await
}

/// A chat's questions and answers.
#[tauri::command]
pub async fn chat_read(state: State<'_, AppState>, workspace: PathBuf, chat: String) -> CmdResult<Vec<Turn>> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    check_id(&chat)?;
    commands::blocking("chat_read", move || Ok(Chat::load(&root, &chat).turns)).await
}

/// Ask the next question of `chat`, or the first of a new chat with
/// `agent` (`None`: Sawyer). `on_progress` gets the answer as it's
/// written; the turn comes back at the end, also when the answer failed or
/// was stopped (`chat_stop`): it says so itself. Other chats can be asked
/// meanwhile.
// A command takes its arguments one by one, as the window sends them.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn chat_ask(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    chat: String,
    agent: Option<String>,
    question: String,
    page: Option<String>,
    on_progress: Channel<Progress>,
) -> CmdResult<Turn> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    check_id(&chat)?;
    let question = question.trim().to_string();
    if question.is_empty() {
        return Err("Type a question first.".into());
    }
    let provider = ai::connected(&commands::load_settings(&app), Use::Text).ok_or(ai::NOT_CONNECTED)?;
    let answering = ai.begin(&answering(&root, &chat))?;
    tauri::async_runtime::spawn_blocking(move || {
        ask(
            provider,
            &root,
            &chat,
            agent.as_deref(),
            device::sawyer(&app),
            question,
            With::Page(page.as_deref()),
            &answering.stop,
            // The window may have gone; the answer still finishes.
            &mut |progress| drop(on_progress.send(progress)),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop the answer being written in `chat`, if there is one.
#[tauri::command]
pub async fn chat_stop(
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    chat: String,
) -> CmdResult<()> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    ai.stop(&answering(&root, &chat));
    Ok(())
}

/// The person's answer to what the answer being written in `chat` asked
/// (`Progress::Asking`): whether it may.
#[tauri::command]
pub async fn chat_answer(
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    chat: String,
    asking: String,
    yes: bool,
) -> CmdResult<()> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    ai.answer(&answering(&root, &chat), &asking, yes);
    Ok(())
}

/// Forget a chat on this device. What it changed in the pages stays.
#[tauri::command]
pub async fn chat_delete(
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    chat: String,
) -> CmdResult<()> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    check_id(&chat)?;
    // Held while the file goes, so no answer is added to it meanwhile.
    let _answering = ai.begin(&answering(&root, &chat))?;
    match fs::remove_file(Chat::path(&root, &chat)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{About, Answer, Status};
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    /// What a provider was asked: the prompt, the conversation, the file
    /// for its output and the instructions.
    type Question = (String, Conversation, Option<PathBuf>, String);

    /// A provider that says what it's told to, and remembers what it was asked.
    #[derive(Default)]
    struct Scripted {
        events: Vec<Event>,
        result: Option<Result<Answer, String>>,
        asked: Mutex<Vec<Question>>,
    }

    impl Provider for Scripted {
        fn about(&self) -> About {
            About {
                id: "scripted",
                name: "Scripted",
                description: "",
                uses: &[Use::Text],
                get_url: "",
            }
        }

        fn status(&self) -> Status {
            Status::Missing
        }

        fn ask(
            &self,
            request: &Request,
            _: &Stop,
            on_event: &mut dyn FnMut(Event),
        ) -> Result<Answer, String> {
            self.asked.lock().unwrap().push((
                request.prompt.clone(),
                request.conversation.clone(),
                request.record.clone(),
                request.instructions.to_string(),
            ));
            self.events.iter().cloned().for_each(on_event);
            self.result.clone().unwrap_or(Ok(Answer { text: String::new() }))
        }
    }

    fn workspace() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let git = Arc::new(crate::git::find_git().unwrap());
        docsync::SyncEngine::init(
            git,
            dir.path(),
            docsync::SyncConfig::new("laptop"),
            Arc::new(docsync::SystemClock),
        )
        .unwrap();
        dir
    }

    fn text(text: &str) -> Event {
        Event::Text { text: text.into() }
    }

    /// Ask in `chat`, new or not, with Sawyer.
    fn run_in(
        provider: &Scripted,
        root: &Path,
        chat: &str,
        question: &str,
        page: Option<&str>,
    ) -> (Turn, Vec<Progress>) {
        let mut progress = Vec::new();
        let turn = ask(
            provider,
            root,
            chat,
            None,
            None,
            question.to_string(),
            With::Page(page),
            &Stop::default(),
            &mut |p| progress.push(p),
        )
        .unwrap();
        (turn, progress)
    }

    /// Ask the first question of a new chat.
    fn run(provider: &Scripted, root: &Path, question: &str, page: Option<&str>) -> (Turn, Vec<Progress>) {
        run_in(provider, root, "900", question, page)
    }

    /// The only chat there is.
    fn only_chat(root: &Path) -> Chat {
        let chats = list(root);
        assert_eq!(chats.len(), 1);
        Chat::load(root, &chats[0].id)
    }

    #[test]
    fn a_question_is_answered_kept_and_continued() {
        let dir = workspace();
        let root = dir.path();
        let ws = Workspace::new(root);
        ws.create_page_with("roadmap00001", "Roadmap", None, Default::default(), "Soon.\n")
            .unwrap();
        let provider = Scripted {
            events: vec![
                Event::Conversation { id: "c1".into() },
                text("Let me look."),
                Event::Tool {
                    id: "t1".into(),
                    name: "read_page".into(),
                    input: json!({"id": "roadmap00001"}),
                },
                Event::ToolDone {
                    id: "t1".into(),
                    failed: false,
                    result: "{}".into(),
                },
                text("\n\n"),
                text("It says soon."),
            ],
            result: Some(Ok(Answer {
                text: "It says soon.".into(),
            })),
            ..Scripted::default()
        };

        let (turn, progress) = run_in(
            &provider,
            root,
            "100",
            "What does this page say?",
            Some("roadmap00001"),
        );
        let read = Step {
            did: "Read".into(),
            what: Some("Roadmap".into()),
            page: Some("roadmap00001".into()),
            ..Step::default()
        };
        // Everything it wrote, in the order it wrote it.
        assert_eq!(turn.answer, "Let me look.\n\nIt says soon.");
        assert_eq!(turn.steps, std::slice::from_ref(&read));
        assert_eq!((turn.problem.as_ref(), turn.stopped), (None, false));
        assert_eq!(
            progress,
            [
                Progress::Text {
                    text: "Let me look.".into()
                },
                Progress::Step { step: read },
                Progress::Text { text: "\n\n".into() },
                Progress::Text {
                    text: "It says soon.".into()
                },
            ]
        );

        run_in(&provider, root, "100", "And then?", None);
        let asked = provider.asked.lock().unwrap();
        // The open page goes along; the first question starts the conversation.
        assert_eq!(
            asked[0].0,
            "[The person has the page “Roadmap” open (id roadmap00001). “This page” means that one.]\n\nWhat does this page say?"
        );
        assert_eq!(asked[0].1, Conversation::New);
        // The next one continues it.
        assert_eq!(asked[1].0, "And then?");
        assert_eq!(asked[1].1, Conversation::Continue("c1".into()));
        // Each question's output has a file of its own, on this device.
        let record = asked[0].2.as_ref().unwrap();
        assert!(record.starts_with(root.join(".docsync").join("ai-runs")));

        let kept = only_chat(root);
        assert_eq!(kept.turns.len(), 2);
        assert_eq!(kept.turns[0], turn);
        assert_eq!(kept.provider.as_deref(), Some("scripted"));
        assert_eq!(kept.conversation.as_deref(), Some("c1"));
    }

    #[test]
    fn earlier_chats_are_listed_with_the_last_one_asked_in_first() {
        let dir = workspace();
        let root = dir.path();
        assert!(list(root).is_empty());
        let chat = |turns: &[(&str, u64)]| Chat {
            turns: turns
                .iter()
                .map(|(question, asked)| Turn {
                    question: question.to_string(),
                    asked: *asked,
                    ..Turn::default()
                })
                .collect(),
            ..Chat::default()
        };
        let long = format!("  {}\nand a second line", "word ".repeat(40));
        chat(&[("About the roadmap", 100), ("And then?", 400)])
            .save(root, "100")
            .unwrap();
        chat(&[(&long, 200)]).save(root, "200").unwrap();
        // Not chats: nothing asked, not by an id, not readable.
        chat(&[]).save(root, "300").unwrap();
        fs::write(Chat::dir(root).join("notes.json"), "{}").unwrap();
        fs::write(Chat::dir(root).join("500.json"), "{ not json").unwrap();

        let chats = list(root);
        assert_eq!(
            chats
                .iter()
                .map(|chat| (chat.id.as_str(), chat.asked))
                .collect::<Vec<_>>(),
            [("100", 400), ("200", 200)]
        );
        assert_eq!(chats[0].title, "About the roadmap");
        // One line of the first question, cut at a word.
        assert_eq!(chats[1].title, format!("{}…", "word ".repeat(16).trim_end()));

        // A new chat is one more; asking in an earlier one adds to that.
        let provider = Scripted::default();
        run_in(&provider, root, "150", "Something else", None);
        run_in(&provider, root, "200", "More on this", None);
        let chats = list(root);
        assert_eq!(chats.len(), 3);
        assert_eq!(chats[0].id, "200");
        assert_eq!(
            (chats[1].id.as_str(), chats[1].title.as_str()),
            ("150", "Something else")
        );
        assert_eq!(Chat::load(root, "200").turns.len(), 2);
    }

    #[test]
    fn a_chat_with_an_agent_stays_with_it() {
        let dir = workspace();
        let root = dir.path();
        let ws = Workspace::new(root);
        let coach = ws.create_agent("Script coach", "Helps write scripts.").unwrap();
        let provider = Scripted::default();
        let ask_in = |chat: &str, agent: Option<&str>| {
            ask(
                &provider,
                root,
                chat,
                agent,
                None,
                "Hi".into(),
                With::Page(None),
                &Stop::default(),
                &mut |_| {},
            )
        };
        ask_in("100", Some(&coach)).unwrap();
        // Asked again without an agent, it's still the agent's chat.
        ask_in("100", None).unwrap();
        ask_in("200", None).unwrap();
        let asked = provider.asked.lock().unwrap();
        let instructions = asked.iter().map(|a| a.3.as_str()).collect::<Vec<_>>();
        assert_eq!(instructions[0], agents::instructions(&ws, &coach).unwrap());
        assert_eq!(instructions[1], instructions[0]);
        assert_eq!(instructions[2], ai::INSTRUCTIONS);
        let listed = list(root);
        let agent_of = |id: &str| listed.iter().find(|c| c.id == id).unwrap().agent.clone();
        assert_eq!(agent_of("100"), Some(coach.clone()));
        assert_eq!(agent_of("200"), None);
        drop(asked);

        // An agent that's gone answers no more, and nothing is asked.
        fs::remove_dir_all(root.join("agents").join(&coach)).unwrap();
        assert_eq!(
            ask_in("100", None).unwrap_err(),
            "This agent isn't in the space any more."
        );
        assert_eq!(provider.asked.lock().unwrap().len(), 3);
        assert_eq!(Chat::load(root, "100").turns.len(), 2);
    }

    #[test]
    fn a_new_agent_chat_goes_on_with_the_agent_it_made() {
        let dir = workspace();
        let root = dir.path();
        let ws = Workspace::new(root);
        // What create_agent would have made.
        let coach = ws.create_agent("Script coach", "").unwrap();
        let made = |failed: bool| Scripted {
            events: vec![
                Event::Tool {
                    id: "t1".into(),
                    name: "create_agent".into(),
                    input: json!({"name": "Script coach"}),
                },
                Event::ToolDone {
                    id: "t1".into(),
                    failed,
                    result: json!({ "id": coach }).to_string(),
                },
            ],
            ..Scripted::default()
        };
        let ask_in = |provider: &Scripted, chat: &str, agent: Option<&str>| {
            ask(
                provider,
                root,
                chat,
                agent,
                None,
                "Hi".into(),
                With::Page(None),
                &Stop::default(),
                &mut |_| {},
            )
            .unwrap()
        };

        // Until it's made, the chat is for making one.
        let refused = made(true);
        ask_in(&refused, "100", Some(NEW_AGENT));
        assert_eq!(refused.asked.lock().unwrap()[0].3, agents::MAKING);
        assert_eq!(Chat::load(root, "100").agent.as_deref(), Some(NEW_AGENT));

        let provider = made(false);
        let turn = ask_in(&provider, "100", None);
        assert_eq!(turn.steps[0].did, "Made the agent");
        assert_eq!(Chat::load(root, "100").agent.as_deref(), Some(coach.as_str()));
        ask_in(&provider, "100", None);
        let asked = provider.asked.lock().unwrap();
        assert_eq!(asked[1].3, agents::instructions(&ws, &coach).unwrap());
    }

    #[test]
    fn sawyer_is_told_what_it_has_on_this_device() {
        let dir = workspace();
        let provider = Scripted::default();
        let sawyer = device::Access::default().on_device("/sawyer-work".into());
        ask(
            &provider,
            dir.path(),
            "100",
            None,
            Some(sawyer),
            "Hi".into(),
            With::Page(None),
            &Stop::default(),
            &mut |_| {},
        )
        .unwrap();
        let instructions = &provider.asked.lock().unwrap()[0].3;
        assert!(instructions.starts_with(ai::INSTRUCTIONS));
        assert!(instructions.contains("/sawyer-work"), "{instructions}");
    }

    #[test]
    fn a_chat_goes_by_digits_only() {
        assert!(check_id("1795966109563").is_ok());
        for id in ["", "../settings", "12a", "1/2", "123456789012345678901"] {
            assert!(check_id(id).is_err(), "{id}");
        }
    }

    #[test]
    fn a_conversation_with_another_provider_is_not_continued() {
        let dir = workspace();
        let chat = Chat {
            provider: Some("another".into()),
            conversation: Some("theirs".into()),
            ..Chat::default()
        };
        chat.save(dir.path(), "100").unwrap();
        let provider = Scripted {
            events: vec![Event::Conversation { id: "mine".into() }],
            ..Scripted::default()
        };
        run_in(&provider, dir.path(), "100", "Hello?", None);
        assert_eq!(provider.asked.lock().unwrap()[0].1, Conversation::New);
        let kept = Chat::load(dir.path(), "100");
        assert_eq!(
            (kept.provider.as_deref(), kept.conversation.as_deref()),
            (Some("scripted"), Some("mine"))
        );
    }

    #[test]
    fn a_failure_is_kept_with_what_was_written() {
        let dir = workspace();
        let provider = Scripted {
            events: vec![text("I was about to")],
            result: Some(Err("Usage limit reached".into())),
            ..Scripted::default()
        };
        let (turn, _) = run(&provider, dir.path(), "Go on", None);
        assert_eq!(turn.answer, "I was about to");
        assert_eq!(turn.problem.as_deref(), Some("Usage limit reached"));
        assert_eq!(only_chat(dir.path()).turns, [turn]);
    }

    #[test]
    fn a_stopped_answer_is_kept_as_far_as_it_got() {
        let dir = workspace();
        let provider = Scripted {
            events: vec![text("Half an")],
            result: Some(Err("Stopped.".into())),
            ..Scripted::default()
        };
        let stop = Stop::default();
        stop.stop();
        let turn = ask(
            &provider,
            dir.path(),
            "100",
            None,
            None,
            "Go on".into(),
            With::Page(None),
            &stop,
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(turn.answer, "Half an");
        assert!(turn.stopped);
        assert_eq!(turn.problem, None);
    }

    #[test]
    fn an_answer_that_was_not_written_in_pieces_is_shown_whole() {
        let dir = workspace();
        let provider = Scripted {
            result: Some(Ok(Answer {
                text: "All at once.".into(),
            })),
            ..Scripted::default()
        };
        assert_eq!(run(&provider, dir.path(), "Hi", None).0.answer, "All at once.");
    }

    #[test]
    fn only_the_last_runs_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let runs = dir.path().join(".docsync").join("ai-runs");
        fs::create_dir_all(&runs).unwrap();
        for asked in 1..=25u64 {
            fs::write(runs.join(format!("{asked:013}.jsonl")), "").unwrap();
        }
        fs::write(runs.join("notes.txt"), "").unwrap();
        let next = record_for(dir.path(), 26);
        assert_eq!(next, runs.join("0000000000026.jsonl"));
        let mut left: Vec<String> = fs::read_dir(&runs)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        // With the one about to be written, twenty.
        assert_eq!(left.len(), 19 + 1);
        assert_eq!(left[0], "0000000000007.jsonl");
        assert_eq!(left[19], "notes.txt");
    }

    #[test]
    fn a_chat_file_that_cannot_be_read_is_a_new_chat() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(Chat::dir(dir.path())).unwrap();
        fs::write(Chat::path(dir.path(), "100"), "{ not json").unwrap();
        assert!(Chat::load(dir.path(), "100").turns.is_empty());
    }
}
