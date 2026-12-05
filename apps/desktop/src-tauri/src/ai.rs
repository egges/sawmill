//! The AI the app works with. The app ships none of its own: it uses what
//! the person already has, on this device and with their own account.
//!
//! Each one is a [`Provider`]: Claude for now (`claude_code.rs`), through
//! the user's own Claude Code. To add one (Codex for ChatGPT, a local
//! open-weight model, an image model): implement [`Provider`] in a file of
//! its own here and add it to [`PROVIDERS`]. Settings › AI lists whatever
//! is there. A provider for something other than text gets a new [`Use`],
//! and a method on the trait for it beside [`Provider::ask`].
//!
//! Finding a provider on this device isn't enough for the app to use it:
//! the person connects it in Settings, which is kept per device in the
//! app's `settings.json`. A provider's own sign-in stays its own; the app
//! never sees or stores it.

mod claude_code;
pub mod device;
mod process;
pub mod writing;

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

pub use process::Stop;

use crate::commands::{self, AppState, CmdResult, blocking};
use crate::devlog;
use crate::workspaces::AppSettings;

/// Every provider the app knows, in the order Settings shows them.
static PROVIDERS: [&dyn Provider; 1] = [&claude_code::CLAUDE];

/// What a provider can be used for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Use {
    /// Answering and writing, with the workspace's tools: the chat, the
    /// writing commands and agents.
    Text,
}

/// What the app says about a provider, whatever its state.
pub struct About {
    /// Kept in `settings.json`, so it never changes.
    pub id: &'static str,
    pub name: &'static str,
    /// One sentence for Settings: what it is and whose account it uses.
    pub description: &'static str,
    pub uses: &'static [Use],
    /// Where to get it when it isn't on this device.
    pub get_url: &'static str,
}

/// Whether a provider can work on this device right now.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Status {
    /// It isn't on this device.
    Missing,
    /// It's here, but not signed in.
    #[serde(rename_all = "camelCase")]
    SignedOut { version: String },
    #[serde(rename_all = "camelCase")]
    Ready {
        version: String,
        /// Whose account it uses, as the provider names it.
        account: Option<String>,
        /// "Claude Pro", when the account has a plan.
        plan: Option<String>,
    },
    /// It's here, but something is wrong with it.
    #[serde(rename_all = "camelCase")]
    Broken { problem: String },
}

/// Something to ask a provider.
pub struct Request {
    pub prompt: String,
    /// Who it is and how it answers: [`INSTRUCTIONS`] for Sawyer.
    pub instructions: Cow<'static, str>,
    /// Whether it gets the workspace's tools (the app's MCP server,
    /// `mcp.rs`). Without them it can only answer.
    pub tools: bool,
    /// With the tools: the agent asked, which may change itself too, by
    /// id, or [`crate::mcp::NEW_AGENT`] for one still to be made.
    pub agent: Option<String>,
    /// The workspace it works in.
    pub workspace: PathBuf,
    /// What it may use on this device besides the workspace's tools, as
    /// set for Sawyer or an agent. Without it, nothing.
    pub device: Option<device::OnDevice>,
    pub conversation: Conversation,
    /// A file to keep everything the provider says in, as it says it, for
    /// whoever looks into a run that went wrong. It holds page text, so it
    /// belongs on this device only.
    pub record: Option<PathBuf>,
}

/// Whether the question stands alone or belongs to a conversation, which
/// the provider keeps, under a name of its own.
#[derive(Debug, Clone, PartialEq)]
pub enum Conversation {
    /// One question, forgotten afterwards.
    Once,
    /// The first question of a conversation: [`Event::Conversation`] says
    /// what the provider calls it.
    New,
    /// The next question of the conversation with this name. One the
    /// provider no longer has starts again as a new one.
    Continue(String),
}

/// What happens while a provider answers, as it happens.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// What the provider calls the conversation, to continue it later.
    Conversation { id: String },
    /// The next piece of the answer.
    Text { text: String },
    /// It called one of the workspace's tools, such as `list_pages`, with
    /// `input`.
    Tool { id: String, name: String, input: Value },
    /// The tool call `id` gave `result`, or failed with it.
    ToolDone {
        id: String,
        failed: bool,
        result: String,
    },
    /// It wants to use the tool `tool` with `input` on this device, and
    /// waits for the person's answer to `id` ([`Stop::answer`]). Only with
    /// [`Request::device`].
    Permission {
        id: String,
        tool: String,
        input: Value,
        /// What it says it's for.
        description: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Answer {
    /// The whole answer, as Markdown.
    pub text: String,
}

/// How every agent answers, Sawyer included, for every provider.
/// The rules for a page's text come with the MCP server
/// (`mcp::instructions`).
macro_rules! rules {
    () => {
        "You're talking with someone who is using the app and who may not be technical. Read \
         and change the workspace only with the sawmill tools; what you change shows in the app \
         right away. Answer briefly and in plain words, as Markdown, without mentioning tools, \
         ids or file names. When you name a page, make it a link the person can click: \
         [Title](../<page id>/page.md). When you created or changed a page, say which one."
    };
}

pub(crate) use rules;

pub const RULES: &str = rules!();

/// Who Sawyer is: the built-in assistant, which belongs to no
/// space.
pub const INSTRUCTIONS: &str = concat!(
    "You are Sawyer, the built-in AI assistant in Sawmill, an app where a team keeps its pages and databases. ",
    rules!()
);

pub trait Provider: Send + Sync {
    fn about(&self) -> About;

    /// Look at this device. Quick enough to do whenever Settings opens.
    fn status(&self) -> Status;

    /// Sign in to the provider's own account, in the browser. Returns when
    /// that's done or `stop` ended it.
    fn sign_in(&self, _stop: &Stop) -> Result<(), String> {
        Err(format!(
            "{} has no sign-in to start from here.",
            self.about().name
        ))
    }

    /// Answer `request`, sending `on_event` what happens along the way.
    fn ask(
        &self,
        _request: &Request,
        _stop: &Stop,
        _on_event: &mut dyn FnMut(Event),
    ) -> Result<Answer, String> {
        Err(format!("{} can't answer questions.", self.about().name))
    }
}

fn provider(id: &str) -> CmdResult<&'static dyn Provider> {
    PROVIDERS
        .iter()
        .copied()
        .find(|provider| provider.about().id == id)
        .ok_or_else(|| format!("There's no AI provider “{id}”."))
}

/// The provider to use for `wanted`: the first one connected that can.
pub(crate) fn connected(settings: &AppSettings, wanted: Use) -> Option<&'static dyn Provider> {
    settings
        .ai
        .iter()
        .filter_map(|id| provider(id).ok())
        .find(|provider| provider.about().uses.contains(&wanted))
}

/// A provider as Settings shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderState {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    get_url: &'static str,
    status: Status,
    /// The person said the app may use it.
    connected: bool,
}

fn state(provider: &dyn Provider, settings: &AppSettings) -> ProviderState {
    let about = provider.about();
    ProviderState {
        id: about.id,
        name: about.name,
        description: about.description,
        get_url: about.get_url,
        status: provider.status(),
        connected: settings.ai.iter().any(|id| id == about.id),
    }
}

/// What's running that the window may want to stop.
#[derive(Default)]
pub struct AiState {
    signing_in: Mutex<Option<Arc<Stop>>>,
    /// The answers in the making, by what they're for: [`ONCE`], or a chat.
    /// Several go on at once, one for each.
    answering: Arc<Mutex<HashMap<String, Arc<Stop>>>>,
}

/// The place for an answer outside the chats: a writing command, or "Try
/// it" in Settings. One at a time.
pub(crate) const ONCE: &str = "once";

impl AiState {
    /// Take the place `what` for an answer in the making, until the
    /// [`Answering`] is dropped. Each place holds one answer at a time.
    pub(crate) fn begin(&self, what: &str) -> CmdResult<Answering> {
        let mut answering = self.answering.lock().unwrap();
        if answering.contains_key(what) {
            return Err("The AI is still answering. Wait for it, or stop it first.".into());
        }
        let stop = Arc::new(Stop::default());
        answering.insert(what.to_string(), stop.clone());
        Ok(Answering {
            places: self.answering.clone(),
            what: what.to_string(),
            stop,
        })
    }

    /// Stop the answer in the making for `what`, if there is one.
    pub(crate) fn stop(&self, what: &str) {
        if let Some(stop) = self.answering.lock().unwrap().get(what) {
            stop.stop();
        }
    }

    /// Pass the person's answer to the request `id` of the answer in the
    /// making for `what`, if it's still going.
    pub(crate) fn answer(&self, what: &str, id: &str, yes: bool) {
        if let Some(stop) = self.answering.lock().unwrap().get(what) {
            stop.answer(id, yes);
        }
    }
}

/// An answer in the making.
pub(crate) struct Answering {
    places: Arc<Mutex<HashMap<String, Arc<Stop>>>>,
    what: String,
    pub stop: Arc<Stop>,
}

impl Drop for Answering {
    fn drop(&mut self) {
        self.places.lock().unwrap().remove(&self.what);
    }
}

/// How an answer ended.
#[derive(Debug, PartialEq)]
pub(crate) enum Ended {
    Answered(Answer),
    /// The person stopped it.
    Stopped,
    Failed(String),
}

/// Ask `provider`, with the developer log saying how it went. The log
/// never holds what was asked or answered.
pub(crate) fn ask(
    provider: &dyn Provider,
    request: &Request,
    stop: &Stop,
    on_event: &mut dyn FnMut(Event),
) -> Ended {
    let name = provider.about().name;
    devlog::info(
        "ai",
        format!("Asked {name} ({} characters)", request.prompt.chars().count()),
    );
    let started = Instant::now();
    let result = provider.ask(request, stop, &mut |event| {
        if let Event::Tool { name, .. } = &event {
            devlog::debug("ai", format!("Tool: {name}"));
        }
        on_event(event);
    });
    let ms = started.elapsed().as_millis();
    match result {
        Ok(answer) => {
            let length = answer.text.chars().count();
            devlog::info("ai", format!("{name} answered ({length} characters, {ms} ms)"));
            Ended::Answered(answer)
        }
        Err(_) if stop.asked() => {
            devlog::info("ai", format!("{name} was stopped ({ms} ms)"));
            Ended::Stopped
        }
        Err(e) => {
            devlog::error("ai", format!("{name} couldn't answer ({ms} ms): {e}"));
            Ended::Failed(e)
        }
    }
}

/// Every provider, with whether it can work on this device right now.
#[tauri::command]
pub async fn ai_providers(app: AppHandle) -> CmdResult<Vec<ProviderState>> {
    blocking("ai_providers", move || {
        let settings = commands::load_settings(&app);
        Ok(PROVIDERS
            .iter()
            .map(|provider| state(*provider, &settings))
            .collect())
    })
    .await
}

/// Let the app use a provider. It has to be ready: there's nothing to
/// connect to otherwise.
#[tauri::command]
pub async fn ai_connect(app: AppHandle, id: String) -> CmdResult<ProviderState> {
    blocking("ai_connect", move || {
        let provider = provider(&id)?;
        let about = provider.about();
        if !matches!(provider.status(), Status::Ready { .. }) {
            return Err(format!("{} isn't ready to connect yet.", about.name));
        }
        commands::update_settings(&app, |settings| {
            if !settings.ai.iter().any(|id| id == about.id) {
                settings.ai.push(about.id.to_string());
            }
        });
        devlog::info("ai", format!("Connected {}", about.name));
        Ok(state(provider, &commands::load_settings(&app)))
    })
    .await
}

/// Stop the app from using a provider. Its own sign-in stays as it is.
#[tauri::command]
pub async fn ai_disconnect(app: AppHandle, id: String) -> CmdResult<ProviderState> {
    blocking("ai_disconnect", move || {
        let provider = provider(&id)?;
        let about = provider.about();
        commands::update_settings(&app, |settings| settings.ai.retain(|id| id != about.id));
        devlog::info("ai", format!("Disconnected {}", about.name));
        Ok(state(provider, &commands::load_settings(&app)))
    })
    .await
}

/// Start the provider's own sign-in and wait for it: the answer is the
/// provider's state afterwards, signed in or not (cancelled).
#[tauri::command]
pub async fn ai_sign_in(app: AppHandle, ai: State<'_, AiState>, id: String) -> CmdResult<ProviderState> {
    let provider = provider(&id)?;
    let stop = Arc::new(Stop::default());
    // A sign-in still waiting from before gives way to this one.
    if let Some(earlier) = ai.signing_in.lock().unwrap().replace(stop.clone()) {
        earlier.stop();
    }
    let mine = stop.clone();
    let result = blocking("ai_sign_in", move || {
        devlog::info("ai", format!("Signing in to {}", provider.about().name));
        provider.sign_in(&stop)?;
        Ok(state(provider, &commands::load_settings(&app)))
    })
    .await;
    let mut signing_in = ai.signing_in.lock().unwrap();
    if signing_in.as_ref().is_some_and(|now| Arc::ptr_eq(now, &mine)) {
        *signing_in = None;
    }
    result
}

#[tauri::command]
pub async fn ai_sign_in_cancel(ai: State<'_, AiState>) -> CmdResult<()> {
    if let Some(stop) = ai.signing_in.lock().unwrap().take() {
        stop.stop();
    }
    Ok(())
}

/// What Settings shows of an answer while it's written.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Progress {
    Text {
        text: String,
    },
    /// It's using one of the workspace's tools.
    Tool {
        name: String,
    },
}

pub(crate) const NOT_CONNECTED: &str = "No AI is connected yet. Connect one in Settings › AI.";

/// One question about the open workspace, outside the chat: "Try it" in
/// Settings. `on_event` gets the answer as it's written; the whole answer
/// comes back at the end.
#[tauri::command]
pub async fn ai_ask(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    prompt: String,
    on_event: Channel<Progress>,
) -> CmdResult<Answer> {
    let workspace = state.engine(&workspace)?.0.root().to_path_buf();
    let provider = connected(&commands::load_settings(&app), Use::Text).ok_or(NOT_CONNECTED)?;
    let answering = ai.begin(ONCE)?;
    let request = Request {
        prompt,
        instructions: INSTRUCTIONS.into(),
        tools: true,
        agent: None,
        workspace,
        device: None,
        conversation: Conversation::Once,
        record: None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let ended = ask(provider, &request, &answering.stop, &mut |event| {
            let progress = match event {
                Event::Text { text } => Progress::Text { text },
                Event::Tool { name, .. } => Progress::Tool { name },
                _ => return,
            };
            // The window may have gone; the answer still finishes.
            let _ = on_event.send(progress);
        });
        match ended {
            Ended::Answered(answer) => Ok(answer),
            Ended::Stopped => Err("Stopped.".to_string()),
            Ended::Failed(problem) => Err(problem),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop the answer being written outside the chats, if there is one: in
/// Settings or for a writing command. A chat's has `chat_stop`.
#[tauri::command]
pub async fn ai_stop(ai: State<'_, AiState>) -> CmdResult<()> {
    ai.stop(ONCE);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn providers_have_ids_of_their_own() {
        let mut ids: Vec<&str> = PROVIDERS.iter().map(|p| p.about().id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), PROVIDERS.len());
    }

    #[test]
    fn only_a_connected_provider_is_used() {
        let mut settings = AppSettings::default();
        assert!(connected(&settings, Use::Text).is_none());
        // One this build doesn't know, from a newer version of the app.
        settings.ai = vec!["something-new".into()];
        assert!(connected(&settings, Use::Text).is_none());
        settings.ai.push("claude".into());
        assert_eq!(connected(&settings, Use::Text).unwrap().about().id, "claude");
    }

    #[test]
    fn the_window_gets_a_status_by_its_state() {
        assert_eq!(
            serde_json::to_value(Status::Missing).unwrap(),
            json!({"state": "missing"})
        );
        assert_eq!(
            serde_json::to_value(Status::SignedOut {
                version: "2.1".into()
            })
            .unwrap(),
            json!({"state": "signedOut", "version": "2.1"})
        );
        assert_eq!(
            serde_json::to_value(Status::Ready {
                version: "2.1".into(),
                account: Some("ada@example.com".into()),
                plan: None,
            })
            .unwrap(),
            json!({"state": "ready", "version": "2.1", "account": "ada@example.com", "plan": null})
        );
        assert_eq!(
            serde_json::to_value(Progress::Tool {
                name: "list_pages".into()
            })
            .unwrap(),
            json!({"type": "tool", "name": "list_pages"})
        );
    }
}
