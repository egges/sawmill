//! The Inbox: what a space's agents have for a person
//! (`docs/agents-design.md`, "Inbox items"). The items are files in each
//! agent's folder (`docsync::inbox`), written by the agent through its
//! tools (`mcp/tools/inbox.rs`); this is what the window needs of them,
//! what an agent is told about its own, and how a person's answer to an
//! item's decision reaches its agent.

use std::path::{Path, PathBuf};

use docsync::Workspace;
use docsync::inbox::Item;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::ai::{self, AiState, Provider, Stop, Use};
use crate::chat::{self, Progress, Turn, With};
use crate::commands::{self, AppState, CmdResult};
use crate::util::now_secs;
use crate::{agents, devlog};

/// An open item, as the Inbox lists and shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct InboxItem {
    pub id: String,
    /// The agent it belongs to, by id.
    pub agent: String,
    pub title: String,
    /// One line for the list.
    pub summary: String,
    /// Why it waits for a person; null when it's only to read.
    pub needs: Option<String>,
    /// The pages it is about, by id.
    pub about: Vec<String>,
    /// What it shows, as the agent reported it.
    pub blocks: Vec<Value>,
    /// The one thing it asks, to answer in the item; null when it asks
    /// nothing.
    pub decision: Option<Value>,
    /// What the last update changed; null when it hasn't been updated.
    pub changed: Option<String>,
    /// Seconds since the Unix epoch.
    pub made: i64,
    pub updated: i64,
}

/// The space's open items, the last updated first.
pub fn list(ws: &Workspace) -> Vec<InboxItem> {
    let mut items: Vec<InboxItem> = ws
        .list_agents()
        .unwrap_or_default()
        .iter()
        .flat_map(|agent| open(ws, agent).into_iter().map(move |item| (agent, item)))
        .map(|(agent, item)| InboxItem {
            id: item.id,
            agent: agent.clone(),
            title: item.title,
            summary: item.summary,
            needs: item.needs,
            about: item.about,
            blocks: item.blocks,
            decision: item.decision,
            changed: item.changed,
            made: item.made,
            updated: item.updated,
        })
        .collect();
    items.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    items
}

/// The agent's items that are in the Inbox, the last updated first.
fn open(ws: &Workspace, agent: &str) -> Vec<Item> {
    let mut items = ws.list_items(agent).unwrap_or_default();
    items.retain(Item::is_open);
    items
}

/// How an agent uses the Inbox (`mcp/tools/inbox.rs`).
pub const REPORTING: &str = "You have a place to leave things for the person: their Inbox. Put \
     something there with report when a skill says to, when they ask you to, or when your work \
     leaves something they should read or decide on later. What you answer here, in the \
     conversation, needs no item. When an item needs something from them, give it a decision: \
     they answer in the item, by choosing from the options you give (recommend the one you \
     would choose, where you have a view), and the answer comes to you as a message, so say all \
     they need to decide in the item itself. An item that asks something is about that one \
     thing and nothing else: six replies to approve are six items, each showing its reply, \
     never one item that lists them. When none of the options suits them, they start a \
     conversation with you about it. An item is yours to keep right: \
     when things have changed, report again under the same name, so it shows how they stand \
     now, and say what changed; when nothing in it needs them any more, withdraw it.";

/// The agent's open items, as the AI gets them with each question, so it
/// updates one rather than making it again. `None` when it has none.
pub fn open_items(ws: &Workspace, agent: &str) -> Option<String> {
    let items = open(ws, agent);
    if items.is_empty() {
        return None;
    }
    let mut text = String::from(
        "Your items in the Inbox now, which the person hasn't answered or marked done. Report \
         under an item's name to change it:",
    );
    for item in items {
        text.push_str(&format!(
            "\n\n<item name=\"{}\">\n{}\n</item>",
            item.name,
            shown(&item)
        ));
    }
    Some(text)
}

/// What an item says, as its agent is told it.
fn shown(item: &Item) -> Value {
    json!({
        "title": item.title,
        "summary": item.summary,
        "needs": item.needs,
        "about": item.about,
        "blocks": item.blocks,
        "decision": item.decision,
    })
}

/// The open items of the space, for the Inbox.
#[tauri::command]
pub async fn inbox_list(state: State<'_, AppState>, workspace: PathBuf) -> CmdResult<Vec<InboxItem>> {
    let root = state.engine(&workspace)?.0.root().to_path_buf();
    commands::blocking("inbox_list", move || Ok(list(&Workspace::new(&root)))).await
}

/// A person marks item `id` of `agent` done: it leaves the Inbox, here and
/// on their other devices.
pub fn done(ws: &Workspace, agent: &str, id: &str) -> CmdResult<()> {
    agents::read(ws, agent).ok_or("This agent isn't in the workspace any more.")?;
    ws.close_item(agent, id, now_secs())
        .map_err(|_| "This item isn't in the Inbox any more.".into())
}

#[tauri::command]
pub async fn inbox_done(
    state: State<'_, AppState>,
    workspace: PathBuf,
    agent: String,
    id: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    commands::blocking("inbox_done", move || {
        done(&Workspace::new(engine.root()), &agent, &id)?;
        devlog::debug("app", format!("Inbox: marked {id} of agent {agent} done"));
        edited();
        Ok(())
    })
    .await
}

/// What a person answers an item with: its id, and the options they chose,
/// by their labels.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Given {
    pub id: String,
    pub options: Vec<String>,
}

/// Answer the decision of item `id` of `agent`: the answer goes on the
/// item, which leaves the Inbox, and what its agent is told of it comes
/// back, as a part of what it's asked with ([`answer_all`]). Refused when
/// the item is gone or doesn't offer what was chosen.
pub fn answer(ws: &Workspace, agent: &str, id: &str, options: &[String]) -> CmdResult<String> {
    agents::read(ws, agent).ok_or("This agent isn't in the workspace any more.")?;
    let item = ws
        .read_item(agent, id)
        .ok()
        .filter(Item::is_open)
        .ok_or("This item isn't in the Inbox any more.")?;
    let decision = item.decision.as_ref().ok_or("This item asks nothing.")?;
    let asked: Vec<&str> = decision["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|option| option["label"].as_str())
        .collect();
    if options.iter().any(|label| !asked.contains(&label.as_str())) {
        return Err("That isn't one of the item's options any more.".into());
    }
    // In the item's order, each once.
    let chosen: Vec<&str> = asked
        .into_iter()
        .filter(|label| options.iter().any(|chosen| chosen == label))
        .collect();
    if chosen.len() > 1 && decision["multiple"] != true {
        return Err("This item asks for one of its options.".into());
    }
    let said = match chosen[..] {
        [] => return Err("Choose one of the item's options first.".into()),
        [one] => format!("They chose: {one}"),
        _ => format!("They chose:\n- {}", chosen.join("\n- ")),
    };
    let told = format!(
        "Your item “{}” (name “{}”):\n<item>\n{}\n</item>\nYou asked: {}\n{}",
        item.title,
        item.name,
        shown(&item),
        decision["question"].as_str().unwrap_or_default(),
        said,
    );
    ws.answer_item(agent, id, json!({ "options": chosen }), now_secs())
        .map_err(|e| e.to_string())?;
    Ok(told)
}

/// Answer several items of `agent` at once, all or none of them: what the
/// agent is asked with comes back, one message for all its answers.
pub fn answer_all(ws: &Workspace, agent: &str, given: &[Given]) -> CmdResult<String> {
    let mut told = Vec::new();
    for (n, one) in given.iter().enumerate() {
        match answer(ws, agent, &one.id, &one.options) {
            Ok(part) => told.push(part),
            Err(e) => {
                unanswer(ws, agent, &given[..n]);
                return Err(e);
            }
        }
    }
    let (what, closed, carry) = match told.len() {
        0 => return Err("There's nothing to answer.".into()),
        1 => (
            "one of your Inbox items".to_string(),
            "The item they answered is closed, so its name makes a new one",
            "their answer",
        ),
        n => (
            format!("{n} of your Inbox items"),
            "The items they answered are closed, so their names make new ones",
            "their answers",
        ),
    };
    Ok(format!(
        "[The person answered {what}, in their Inbox. They aren't reading this conversation: \
         what they should read or decide next goes in the Inbox, with report. {closed}.]\n\n\
         {}\n\nCarry on from {carry}.",
        told.join("\n\n"),
    ))
}

/// Put answered items back in the Inbox, unanswered.
fn unanswer(ws: &Workspace, agent: &str, given: &[Given]) {
    for one in given {
        if let Err(e) = ws.unanswer_item(agent, &one.id) {
            devlog::warn("app", format!("Inbox: couldn't put {} back: {e}", one.id));
        }
    }
}

/// Answer items of `agent` and hand the answers to the agent, in a
/// conversation of its own (`chat`) which shows `said` as what was asked.
/// An answer that doesn't reach the agent isn't one: the items are then
/// back in the Inbox, unanswered. `edited` tells the space's worker of
/// each change to the items.
// Each is something else the answer needs.
#[allow(clippy::too_many_arguments)]
fn relay(
    provider: &dyn Provider,
    root: &Path,
    chat: &str,
    agent: &str,
    given: &[Given],
    said: String,
    stop: &Stop,
    edited: &dyn Fn(),
    on_progress: &mut dyn FnMut(Progress),
) -> CmdResult<Turn> {
    let ws = Workspace::new(root);
    let prompt = answer_all(&ws, agent, given)?;
    edited();
    let turn = chat::ask(
        provider,
        root,
        chat,
        Some(agent),
        None,
        said,
        With::Prompt(prompt),
        stop,
        on_progress,
    );
    if turn.as_ref().map_or(true, |turn| turn.problem.is_some()) {
        unanswer(&ws, agent, given);
        edited();
    }
    turn
}

/// Answer the decisions of items of `agent` from the Inbox: one, or
/// several at once. The agent carries on from them in the new chat `chat`,
/// on this device; what it does comes through `on_progress`, as a chat's
/// answer does.
// Each is something else the answer needs.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn inbox_answer(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace: PathBuf,
    ai: State<'_, AiState>,
    chat: String,
    agent: String,
    answers: Vec<Given>,
    said: String,
    on_progress: Channel<Progress>,
) -> CmdResult<Turn> {
    let (engine, edited) = state.engine(&workspace)?;
    let root = engine.root().to_path_buf();
    chat::check_id(&chat)?;
    let provider = ai::connected(&commands::load_settings(&app), Use::Text).ok_or(ai::NOT_CONNECTED)?;
    let answering = ai.begin(&chat::answering(&root, &chat))?;
    tauri::async_runtime::spawn_blocking(move || {
        devlog::debug(
            "app",
            format!("Inbox: answered {} of agent {agent}", answers.len()),
        );
        relay(
            provider,
            &root,
            &chat,
            &agent,
            &answers,
            said,
            &answering.stop,
            &edited,
            // The window may have gone; the agent still carries on.
            &mut |progress| drop(on_progress.send(progress)),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use docsync::inbox::Report;

    fn report(name: &str, title: &str) -> Report {
        Report {
            name: name.into(),
            title: title.into(),
            ..Report::default()
        }
    }

    #[test]
    fn the_inbox_lists_every_agents_open_items_the_last_updated_first() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        assert!(list(&ws).is_empty());
        let email = ws.create_agent("Email", "").unwrap();
        let coach = ws.create_agent("Script coach", "").unwrap();
        let replies = ws
            .report(&email, &report("replies", "6 replies"), 100)
            .unwrap()
            .id;
        let hook = ws.report(&coach, &report("hook", "Which hook?"), 200).unwrap().id;
        let old = ws
            .report(&email, &report("weekly", "Weekly numbers"), 50)
            .unwrap()
            .id;
        let shown: Vec<(String, String)> = list(&ws).into_iter().map(|i| (i.agent, i.id)).collect();
        assert_eq!(
            shown,
            [
                (coach.clone(), hook.clone()),
                (email.clone(), replies),
                (email.clone(), old.clone())
            ]
        );

        done(&ws, &coach, &hook).unwrap();
        ws.withdraw_item(&email, "weekly", "Next week's is out", 300)
            .unwrap();
        let titles: Vec<String> = list(&ws).into_iter().map(|i| i.title).collect();
        assert_eq!(titles, ["6 replies"]);
    }

    #[test]
    fn only_an_item_of_the_spaces_own_agents_is_marked_done() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let email = ws.create_agent("Email", "").unwrap();
        for (agent, id) in [
            ("nobody", "x"),
            ("../..", "x"),
            (email.as_str(), "../agent"),
            (email.as_str(), "gone"),
        ] {
            assert!(done(&ws, agent, id).is_err(), "{agent} {id}");
        }
    }

    fn chose(labels: &[&str]) -> Vec<String> {
        labels.iter().map(|label| label.to_string()).collect()
    }

    /// An item of a new agent that asks which hook.
    fn asking(ws: &Workspace) -> (String, String) {
        let coach = ws.create_agent("Script coach", "").unwrap();
        let mut asks = report("hook", "Hook for Ep. 42");
        asks.decision = Some(
            json!({ "question": "Which hook?", "options": [{ "label": "Use A" }, { "label": "Use B" }] }),
        );
        let id = ws.report(&coach, &asks, 100).unwrap().id;
        (coach, id)
    }

    #[test]
    fn an_answer_goes_on_the_item_and_to_its_agent() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let (coach, id) = asking(&ws);
        assert_eq!(list(&ws)[0].decision.as_ref().unwrap()["question"], "Which hook?");

        // Only what the item asks for.
        let wrong = [
            chose(&["Use C"]),
            // One of them, where it doesn't say several.
            chose(&["Use A", "Use B"]),
            chose(&[]),
        ];
        for wrong in wrong {
            assert!(answer(&ws, &coach, &id, &wrong).is_err(), "{wrong:?}");
        }
        assert!(answer(&ws, "nobody", &id, &chose(&["Use A"])).is_err());
        assert_eq!(list(&ws).len(), 1);

        let prompt = answer(&ws, &coach, &id, &chose(&["Use B"])).unwrap();
        assert!(prompt.contains("“Hook for Ep. 42” (name “hook”)"), "{prompt}");
        assert!(
            prompt.contains("You asked: Which hook?\nThey chose: Use B"),
            "{prompt}"
        );
        assert!(list(&ws).is_empty());
        assert_eq!(
            ws.read_item(&coach, &id).unwrap().answer,
            Some(json!({ "options": ["Use B"] }))
        );
        // Answered once.
        assert!(answer(&ws, &coach, &id, &chose(&["Use A"])).is_err());

        // Several, where the item says so, in its order.
        let mut asks = report("extras", "Extras for Ep. 42");
        asks.decision = Some(json!({
            "question": "Which extras?",
            "options": [{ "label": "Chapters" }, { "label": "Captions" }, { "label": "Thumbnail" }],
            "multiple": true,
        }));
        let id = ws.report(&coach, &asks, 100).unwrap().id;
        let prompt = answer(&ws, &coach, &id, &chose(&["Thumbnail", "Chapters", "Thumbnail"])).unwrap();
        assert!(
            prompt.contains("They chose:\n- Chapters\n- Thumbnail"),
            "{prompt}"
        );
        assert_eq!(
            ws.read_item(&coach, &id).unwrap().answer,
            Some(json!({ "options": ["Chapters", "Thumbnail"] }))
        );
    }

    /// A provider that answers, or fails, and remembers what it was asked.
    struct Says(Result<&'static str, &'static str>, std::sync::Mutex<Vec<String>>);

    impl Provider for Says {
        fn about(&self) -> ai::About {
            ai::About {
                id: "says",
                name: "Says",
                description: "",
                uses: &[Use::Text],
                get_url: "",
            }
        }

        fn status(&self) -> ai::Status {
            ai::Status::Missing
        }

        fn ask(
            &self,
            request: &ai::Request,
            _: &Stop,
            _: &mut dyn FnMut(ai::Event),
        ) -> Result<ai::Answer, String> {
            self.1.lock().unwrap().push(request.prompt.clone());
            self.0
                .map(|text| ai::Answer { text: text.into() })
                .map_err(String::from)
        }
    }

    #[test]
    fn an_answer_that_does_not_reach_the_agent_puts_the_item_back() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let (coach, id) = asking(&ws);
        let given = [Given {
            id: id.clone(),
            options: chose(&["Use A"]),
        }];
        let edits = std::cell::Cell::new(0);
        let send = |provider: &Says, chat: &str| {
            relay(
                provider,
                dir.path(),
                chat,
                &coach,
                &given,
                "Which hook? Use A".into(),
                &Stop::default(),
                &|| edits.set(edits.get() + 1),
                &mut |_| {},
            )
        };

        let down = Says(Err("No connection."), Default::default());
        let turn = send(&down, "100").unwrap();
        assert_eq!(turn.problem.as_deref(), Some("No connection."));
        let back = ws.read_item(&coach, &id).unwrap();
        assert!(back.is_open() && back.answer.is_none());
        assert_eq!(edits.get(), 2);

        let up = Says(Ok("On it."), Default::default());
        let turn = send(&up, "200").unwrap();
        assert_eq!(
            (turn.question.as_str(), turn.answer.as_str()),
            ("Which hook? Use A", "On it.")
        );
        assert!(up.1.lock().unwrap()[0].contains("They chose: Use A"));
        assert!(list(&ws).is_empty());
        assert_eq!(edits.get(), 3);

        // It's answered: a second click, from a window that hadn't heard, asks nobody.
        assert!(send(&up, "300").is_err());
        assert_eq!(up.1.lock().unwrap().len(), 1);
    }

    #[test]
    fn several_answers_go_to_the_agent_as_one_message_all_or_none() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let (coach, hook) = asking(&ws);
        let mut asks = report("title", "Title for Ep. 42");
        asks.decision = Some(
            json!({ "question": "Which title?", "options": [{ "label": "Short" }, { "label": "Long" }] }),
        );
        let title = ws.report(&coach, &asks, 100).unwrap().id;
        let given = |title_is: &str| {
            [(&hook, "Use A"), (&title, title_is)].map(|(id, label)| Given {
                id: id.clone(),
                options: chose(&[label]),
            })
        };

        // One that can't be answered leaves the other as it was.
        assert!(answer_all(&ws, &coach, &given("Medium")).is_err());
        assert!(answer_all(&ws, &coach, &[]).is_err());
        assert_eq!(list(&ws).len(), 2);

        let prompt = answer_all(&ws, &coach, &given("Short")).unwrap();
        assert!(
            prompt.starts_with("[The person answered 2 of your Inbox items"),
            "{prompt}"
        );
        for told in [
            "You asked: Which hook?\nThey chose: Use A",
            "You asked: Which title?\nThey chose: Short",
        ] {
            assert!(prompt.contains(told), "{prompt}");
        }
        assert!(list(&ws).is_empty());
    }

    #[test]
    fn an_agent_is_told_its_open_items() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let email = ws.create_agent("Email", "").unwrap();
        assert_eq!(open_items(&ws, &email), None);
        let mut replies = report("replies", "6 replies to approve");
        replies.blocks = vec![json!({ "type": "text", "text": "Three need you." })];
        let id = ws.report(&email, &replies, 100).unwrap().id;
        let told = open_items(&ws, &email).unwrap();
        assert!(told.contains("<item name=\"replies\">"), "{told}");
        assert!(told.contains("\"title\":\"6 replies to approve\""), "{told}");
        assert!(told.contains("Three need you."), "{told}");
        done(&ws, &email, &id).unwrap();
        assert_eq!(open_items(&ws, &email), None);
    }
}
