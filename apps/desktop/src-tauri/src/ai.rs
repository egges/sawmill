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
//! Finding a provider on this computer isn't enough for the app to use it:
//! the person connects it in Settings, which is kept per device in the
//! app's `settings.json`. A provider's own sign-in stays its own; the app
//! never sees or stores it.

mod claude_code;
mod process;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::Serialize;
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
    /// Where to get it when it isn't on this computer.
    pub get_url: &'static str,
}

/// Whether a provider can work on this computer right now.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Status {
    /// It isn't on this computer.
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
pub struct Request<'a> {
    pub prompt: &'a str,
    /// The workspace it works in, through the app's MCP server (`mcp.rs`).
    pub workspace: &'a Path,
}

/// What happens while a provider answers, as it happens.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    /// The next piece of the answer.
    Text { text: String },
    /// It started using one of the workspace's tools, such as `list_pages`.
    Tool { name: String },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Answer {
    /// The whole answer, as Markdown.
    pub text: String,
}

/// Who the assistant is, for every provider. The rules for a page's text
/// come with the MCP server (`mcp::instructions`).
pub const INSTRUCTIONS: &str = "You are the AI assistant in Sawmill, an app where a team keeps its \
    pages and databases. You're talking with someone who is using the app and who may not be \
    technical. Read and change the workspace only with the sawmill tools; what you change shows \
    in the app right away. Answer briefly and in plain words, without mentioning tools, ids or \
    file names. When you created or changed a page, say which one.";

pub trait Provider: Send + Sync {
    fn about(&self) -> About;

    /// Look at this computer. Quick enough to do whenever Settings opens.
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
fn connected(settings: &AppSettings, wanted: Use) -> Option<&'static dyn Provider> {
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
    answering: Mutex<Option<Arc<Stop>>>,
}

/// Every provider, with whether it can work on this computer right now.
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

/// Ask the connected AI something about the open workspace. `on_event`
/// gets the answer as it's written; the whole answer comes back at the end.
/// One at a time.
#[tauri::command]
pub async fn ai_ask(
    app: AppHandle,
    state: State<'_, AppState>,
    ai: State<'_, AiState>,
    prompt: String,
    on_event: Channel<Event>,
) -> CmdResult<Answer> {
    let workspace: PathBuf = state.engine()?.0.root().to_path_buf();
    let provider = connected(&commands::load_settings(&app), Use::Text)
        .ok_or("No AI is connected yet. Connect one in Settings › AI.")?;
    let name = provider.about().name;
    let stop = Arc::new(Stop::default());
    {
        let mut answering = ai.answering.lock().unwrap();
        if answering.is_some() {
            return Err("The AI is still answering. Wait for it, or stop it first.".into());
        }
        *answering = Some(stop.clone());
    }
    // The log never holds what was asked or answered, only how it went.
    devlog::info(
        "ai",
        format!("Asked {name} ({} characters)", prompt.chars().count()),
    );
    let started = Instant::now();
    let stopper = stop.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let request = Request {
            prompt: &prompt,
            workspace: &workspace,
        };
        provider.ask(&request, &stop, &mut |event| {
            if let Event::Tool { name } = &event {
                devlog::debug("ai", format!("Tool: {name}"));
            }
            // The window may have gone; the answer still finishes.
            let _ = on_event.send(event);
        })
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|result| result);
    *ai.answering.lock().unwrap() = None;
    let ms = started.elapsed().as_millis();
    match &result {
        Ok(answer) => devlog::info(
            "ai",
            format!(
                "{name} answered ({} characters, {ms} ms)",
                answer.text.chars().count()
            ),
        ),
        Err(_) if stopper.asked() => devlog::info("ai", format!("{name} was stopped ({ms} ms)")),
        Err(e) => devlog::error("ai", format!("{name} couldn't answer ({ms} ms): {e}")),
    }
    result
}

/// Stop the answer being written, if there is one.
#[tauri::command]
pub async fn ai_stop(ai: State<'_, AiState>) -> CmdResult<()> {
    if let Some(stop) = ai.answering.lock().unwrap().as_ref() {
        stop.stop();
    }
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
            serde_json::to_value(Event::Tool {
                name: "list_pages".into()
            })
            .unwrap(),
            json!({"type": "tool", "name": "list_pages"})
        );
    }
}
