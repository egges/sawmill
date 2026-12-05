//! Claude, through the user's own Claude Code: the `claude` program on this
//! device, with their sign-in and their plan. The app starts it for each
//! question and reads its answer from stdout as JSON lines, the way the
//! Agent SDK does, so no Node runtime is needed.
//!
//! Claude reaches the workspace only through the app's own MCP server
//! (`mcp.rs`). Its built-in tools (files, shell, web) are off, but for a
//! chat, with what was allowed on this device ([`OnDevice`]): what it
//! does with those may need the person's yes, which Claude Code asks for
//! on stdout and the app answers on stdin, as the Agent SDK does. The user's
//! own Claude Code settings, plugins and MCP servers are off too, so an
//! answer here doesn't depend on how they set Claude Code up for coding.
//! Checked against Claude Code 2.1.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Deserialize;
use serde_json::{Value, json};

use super::device::{Allow, OnDevice};
use super::process::{self, Finished};
use super::{About, Answer, Conversation, Event, Provider, Request, Status, Stop, Use};

pub struct ClaudeCode {
    /// The program to use, instead of looking for it (tests).
    program: Option<PathBuf>,
}

pub static CLAUDE: ClaudeCode = ClaudeCode { program: None };

const NAME: &str = if cfg!(windows) { "claude.exe" } else { "claude" };

/// What the app's MCP server is called in a session, and so the start of
/// its tools' names: `mcp__sawmill__list_pages`.
const SERVER: &str = "sawmill";

const NOT_FOUND: &str = "Claude Code isn't on this device any more.";
const SIGNED_OUT: &str = "Claude Code isn't signed in any more. Sign in again in Settings › AI.";

/// Where Claude Code may be. An app started from the Finder or the Start
/// menu doesn't get the shell's `PATH`, so the usual places are listed too:
/// Anthropic's installer, older installs, Homebrew and npm's defaults.
fn places() -> Vec<PathBuf> {
    let mut places = vec![PathBuf::from(NAME)];
    if let Some(home) = dirs::home_dir() {
        places.push(home.join(".local").join("bin").join(NAME));
        places.push(home.join(".claude").join("local").join(NAME));
    }
    if cfg!(target_os = "macos") {
        places.extend(["/opt/homebrew/bin/claude", "/usr/local/bin/claude"].map(PathBuf::from));
    } else if !cfg!(windows) {
        places.extend(["/usr/local/bin/claude", "/usr/bin/claude"].map(PathBuf::from));
    }
    places
}

/// Set by a Claude Code session for the programs it starts. In development
/// the app is often started from one, and a Claude Code started by the app
/// must not take itself for a part of that session.
const SESSION_VARIABLES: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_CHILD_NOTES_DIR",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_PID",
    "CLAUDE_EFFORT",
];

fn command(program: &Path) -> Command {
    let mut command = Command::new(program);
    for name in SESSION_VARIABLES {
        command.env_remove(name);
    }
    command
}

struct Found {
    program: PathBuf,
    version: String,
}

/// What `claude auth status --json` says, as far as the app shows it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Auth {
    logged_in: bool,
    email: Option<String>,
    /// "pro", "max", "team", ...; none for an API key.
    subscription_type: Option<String>,
}

fn status_from(version: String, auth_status: &str) -> Status {
    match serde_json::from_str::<Auth>(auth_status) {
        Ok(auth) if auth.logged_in => Status::Ready {
            version,
            account: auth.email.filter(|email| !email.is_empty()),
            plan: auth
                .subscription_type
                .as_deref()
                .and_then(capitalized)
                .map(|plan| format!("Claude {plan}")),
        },
        Ok(_) => Status::SignedOut { version },
        Err(_) => Status::Broken {
            problem: format!(
                "Claude Code {version} doesn't say whether it's signed in. Update Claude Code, then check again."
            ),
        },
    }
}

fn capitalized(word: &str) -> Option<String> {
    let mut letters = word.chars();
    let first = letters.next()?;
    Some(first.to_uppercase().chain(letters).collect())
}

impl ClaudeCode {
    fn find(&self) -> Option<Found> {
        let places = match &self.program {
            Some(program) => vec![program.clone()],
            None => places(),
        };
        places.into_iter().find_map(|program| {
            // "2.1.332 (Claude Code)"
            let output = command(&program).arg("--version").output().ok()?;
            let text = String::from_utf8_lossy(&output.stdout);
            (output.status.success() && text.contains("Claude Code")).then(|| Found {
                version: text.split_whitespace().next().unwrap_or_default().to_string(),
                program,
            })
        })
    }
}

impl Provider for ClaudeCode {
    fn about(&self) -> About {
        About {
            id: "claude",
            name: "Claude",
            description: "Anthropic's Claude, through Claude Code on this device, with your own Claude account.",
            uses: &[Use::Text],
            get_url: "https://claude.com/claude-code",
        }
    }

    fn status(&self) -> Status {
        let Some(found) = self.find() else {
            return Status::Missing;
        };
        // Signed out, it says so and fails: the answer is in what it prints.
        match command(&found.program)
            .args(["auth", "status", "--json"])
            .output()
        {
            Ok(output) => status_from(found.version, &String::from_utf8_lossy(&output.stdout)),
            Err(e) => Status::Broken {
                problem: format!("Couldn't start Claude Code: {e}"),
            },
        }
    }

    /// Claude Code opens the browser on its sign-in page and waits there
    /// for it to come back.
    fn sign_in(&self, stop: &Stop) -> Result<(), String> {
        let found = self.find().ok_or(NOT_FOUND)?;
        let mut command = command(&found.program);
        command.args(["auth", "login"]);
        let finished = process::run(command, None, stop, |_, _| {})?;
        if finished.success || stop.asked() {
            return Ok(());
        }
        Err(match last_line(&finished.stderr) {
            Some(reason) => format!("Signing in to Claude didn't work: {reason}"),
            None => "Signing in to Claude didn't work. Try again.".to_string(),
        })
    }

    fn ask(&self, request: &Request, stop: &Stop, on_event: &mut dyn FnMut(Event)) -> Result<Answer, String> {
        let found = self.find().ok_or(NOT_FOUND)?;
        let mut run = self.run(&found, request, &request.conversation, stop, on_event)?;
        // A conversation Claude Code no longer has (its own files were
        // cleared, say) starts again, rather than failing every question
        // from now on.
        if run.stream.lost && !stop.asked() {
            run = self.run(&found, request, &Conversation::New, stop, on_event)?;
        }
        if stop.asked() {
            return Err("Stopped.".to_string());
        }
        run.stream.finish(&run.finished)
    }
}

struct Run {
    finished: Finished,
    stream: Stream,
}

impl ClaudeCode {
    /// Start Claude Code for one question and read what it prints.
    fn run(
        &self,
        found: &Found,
        request: &Request,
        conversation: &Conversation,
        stop: &Stop,
        on_event: &mut dyn FnMut(Event),
    ) -> Result<Run, String> {
        let mut command = command(&found.program);
        command.args([
            // The question comes on stdin and the answer leaves on stdout,
            // both as JSON lines, with the text in pieces as it's written.
            "--print",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            // No servers but the ones given here.
            "--strict-mcp-config",
            // Nothing of the user's own Claude Code setup.
            "--setting-sources",
            "",
            "--disable-slash-commands",
            "--system-prompt",
            &request.instructions,
        ]);
        // What it may do without asking, as Claude Code's permission rules.
        let mut allowed = Vec::new();
        match &request.device {
            Some(device) => allowed = on_device(&mut command, device)?,
            // None of its own tools, and nothing that would ask.
            None => {
                command
                    .current_dir(&request.workspace)
                    .args(["--tools", "", "--permission-mode", "dontAsk"]);
            }
        }
        // The workspace's tools, and those without asking.
        if request.tools {
            let server = std::env::current_exe().map_err(|e| e.to_string())?;
            let mut args = vec![json!("mcp"), json!(request.workspace)];
            if let Some(agent) = &request.agent {
                args.extend([json!("--agent"), json!(agent)]);
            }
            let servers = json!({ "mcpServers": { SERVER: { "command": server, "args": args } } });
            command.args(["--mcp-config", &servers.to_string()]);
            allowed.push(format!("mcp__{SERVER}"));
        }
        // One rule an argument: a folder's name may hold a space.
        if !allowed.is_empty() {
            command.arg("--allowedTools").args(&allowed);
        }
        // Claude Code keeps a conversation itself, as a session.
        match conversation {
            Conversation::Once => command.arg("--no-session-persistence"),
            Conversation::New => &mut command,
            Conversation::Continue(session) => command.args(["--resume", session]),
        };
        let mut record = request.record.as_deref().and_then(open_record);
        let mut stream = Stream::default();
        let question = json!({ "type": "user", "message": { "role": "user", "content": request.prompt } });
        let finished = process::run(command, Some(&format!("{question}\n")), stop, |line, input| {
            if let Some(record) = &mut record {
                let _ = writeln!(record, "{line}");
            }
            match stream.line(line, on_event) {
                Some(Said::Asks { id, request }) => input.send(&reply(&id, &request, stop, on_event)),
                // It waits for another question until there's none.
                Some(Said::Done) => input.close(),
                None => {}
            }
        })?;
        stream.lost |= finished.stderr.contains(LOST);
        Ok(Run { finished, stream })
    }
}

/// Claude Code's own tools for files, which a chat always has: where it
/// may change files without asking is its own folder and the folders
/// allowed always.
const FILE_TOOLS: [&str; 5] = ["Read", "Write", "Edit", "Glob", "Grep"];
const COMMAND_TOOLS: [&str; 1] = ["Bash"];
const WEB_TOOLS: [&str; 2] = ["WebFetch", "WebSearch"];

/// What may be used on this device: it works in its own folder, with the
/// folders it was given, and reads in those without asking. What it may
/// do without asking besides comes back as permission rules; for the rest
/// Claude Code asks, and that comes to the app ([`reply`]).
fn on_device(command: &mut Command, device: &OnDevice) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(&device.home).map_err(|e| format!("Couldn't make the AI's own folder: {e}"))?;
    // The rules match where a file really is.
    let home = std::fs::canonicalize(&device.home).map_err(|e| e.to_string())?;
    let access = &device.access;
    let mut tools = FILE_TOOLS.to_vec();
    let mut allowed = vec![changing_files_in(&home)];
    for (allow, kind) in [
        (access.commands, &COMMAND_TOOLS[..]),
        (access.web, &WEB_TOOLS[..]),
    ] {
        if allow != Allow::Off {
            tools.extend(kind);
        }
        if allow == Allow::Always {
            allowed.extend(kind.iter().map(|tool| tool.to_string()));
        }
    }
    command.current_dir(&home).args([
        "--tools",
        &tools.join(","),
        "--permission-mode",
        "default",
        "--permission-prompt-tool",
        "stdio",
    ]);
    for folder in &access.folders {
        command.arg(format!("--add-dir={}", folder.path.display()));
        if folder.always {
            allowed.push(changing_files_in(&folder.path));
        }
    }
    Ok(allowed)
}

/// The rule that lets Claude Code change files in `folder` without asking:
/// `//` starts an absolute path in its rules.
fn changing_files_in(folder: &Path) -> String {
    let path = folder.display().to_string().replace('\\', "/");
    format!("Edit(//{}/**)", path.trim_start_matches('/'))
}

/// The answer to Claude Code's request `id`: for its permission to use a
/// tool, the person's (no, when it's stopped meanwhile). Nothing else is
/// asked of the app.
fn reply(id: &str, request: &Value, stop: &Stop, on_event: &mut dyn FnMut(Event)) -> String {
    let response = if request["subtype"] == "can_use_tool" {
        on_event(Event::Permission {
            id: id.to_string(),
            tool: request["tool_name"].as_str().unwrap_or_default().to_string(),
            input: request["input"].clone(),
            description: request["description"].as_str().map(str::to_string),
        });
        let answer = match stop.wait_for(id) {
            Some(true) => json!({ "behavior": "allow", "updatedInput": request["input"] }),
            _ => json!({ "behavior": "deny", "message": "The person didn't allow it." }),
        };
        json!({ "subtype": "success", "request_id": id, "response": answer })
    } else {
        json!({ "subtype": "error", "request_id": id, "error": "The app doesn't answer this." })
    };
    format!(
        "{}\n",
        json!({ "type": "control_response", "response": response })
    )
}

/// What Claude Code says of a session it's asked to resume and doesn't have.
const LOST: &str = "No conversation found";

/// The file a run is kept in. Not being able to keep it stops nothing.
fn open_record(path: &Path) -> Option<File> {
    std::fs::create_dir_all(path.parent()?).ok()?;
    OpenOptions::new().create(true).append(true).open(path).ok()
}

fn last_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).rfind(|line| !line.is_empty())
}

/// A line that needs something done about it besides reading it.
enum Said {
    /// It asks the app something (`request`), and waits for the reply.
    Asks { id: String, request: Value },
    /// The answer is complete.
    Done,
}

/// Claude Code's output for one question, read line by line.
#[derive(Default)]
struct Stream {
    /// Some of the answer went out already.
    wrote: bool,
    signed_out: bool,
    /// The conversation to continue wasn't there.
    lost: bool,
    /// The last line: the whole answer, or why there is none.
    result: Option<Result<String, String>>,
}

impl Stream {
    fn line(&mut self, line: &str, on_event: &mut dyn FnMut(Event)) -> Option<Said> {
        // Anything that isn't a message (a warning, say) is skipped.
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            self.lost |= line.contains(LOST);
            return None;
        };
        let blocks = || message["message"]["content"].as_array().into_iter().flatten();
        match message["type"].as_str() {
            Some("system") if message["subtype"] == "init" => {
                if let Some(session) = message["session_id"].as_str() {
                    on_event(Event::Conversation {
                        id: session.to_string(),
                    });
                }
            }
            Some("stream_event") => self.piece(&message["event"], on_event),
            Some("assistant") if message["error"] == "authentication_failed" => self.signed_out = true,
            // A whole message: the tool calls in it are complete now.
            Some("assistant") => {
                for block in blocks().filter(|block| block["type"] == "tool_use") {
                    let name = block["name"].as_str().unwrap_or_default();
                    let name = name.strip_prefix(&format!("mcp__{SERVER}__")).unwrap_or(name);
                    on_event(Event::Tool {
                        id: block["id"].as_str().unwrap_or_default().to_string(),
                        name: name.to_string(),
                        input: block["input"].clone(),
                    });
                }
            }
            // What the tools answered.
            Some("user") => {
                for block in blocks().filter(|block| block["type"] == "tool_result") {
                    on_event(Event::ToolDone {
                        id: block["tool_use_id"].as_str().unwrap_or_default().to_string(),
                        failed: block["is_error"] == true,
                        result: result_text(&block["content"]),
                    });
                }
            }
            Some("control_request") => {
                return Some(Said::Asks {
                    id: message["request_id"].as_str().unwrap_or_default().to_string(),
                    request: message["request"].clone(),
                });
            }
            Some("result") => {
                let text = message["result"].as_str().unwrap_or_default().to_string();
                self.result = Some(if message["is_error"] == true {
                    Err(text)
                } else {
                    Ok(text)
                });
                return Some(Said::Done);
            }
            _ => {}
        }
        None
    }

    /// A piece of a message while Claude writes it.
    fn piece(&mut self, event: &Value, on_event: &mut dyn FnMut(Event)) {
        match event["type"].as_str() {
            // What it says before using a tool and what it says after are
            // messages of their own: keep them apart as paragraphs.
            Some("message_start") if self.wrote => on_event(Event::Text { text: "\n\n".into() }),
            Some("content_block_delta") if event["delta"]["type"] == "text_delta" => {
                if let Some(text) = event["delta"]["text"].as_str().filter(|text| !text.is_empty()) {
                    self.wrote = true;
                    on_event(Event::Text {
                        text: text.to_string(),
                    });
                }
            }
            _ => {}
        }
    }

    fn finish(self, finished: &Finished) -> Result<Answer, String> {
        if self.signed_out {
            return Err(SIGNED_OUT.to_string());
        }
        match self.result {
            Some(Ok(text)) => Ok(Answer { text }),
            Some(Err(problem)) if !problem.is_empty() => Err(problem),
            _ => Err(match last_line(&finished.stderr) {
                Some(reason) => format!("Claude Code stopped without an answer: {reason}"),
                None => "Claude Code stopped without an answer.".to_string(),
            }),
        }
    }
}

/// A tool's result as text: it's given as text, or as blocks of it.
fn result_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::INSTRUCTIONS;

    fn read(lines: &[&str]) -> (Vec<Event>, Stream) {
        let mut events = Vec::new();
        let mut stream = Stream::default();
        for line in lines {
            stream.line(line, &mut |event| events.push(event));
        }
        (events, stream)
    }

    fn text(text: &str) -> Event {
        Event::Text { text: text.into() }
    }

    const DONE: Finished = Finished {
        success: true,
        stderr: String::new(),
    };

    #[test]
    fn a_signed_in_account_is_ready() {
        let status = status_from(
            "2.1.332".into(),
            r#"{"loggedIn": true, "authMethod": "claude.ai", "email": "ada@example.com", "subscriptionType": "pro"}"#,
        );
        assert_eq!(
            status,
            Status::Ready {
                version: "2.1.332".into(),
                account: Some("ada@example.com".into()),
                plan: Some("Claude Pro".into()),
            }
        );
        // An API key has no plan and no name.
        let status = status_from("2.1.332".into(), r#"{"loggedIn": true, "authMethod": "apiKey"}"#);
        assert_eq!(
            status,
            Status::Ready {
                version: "2.1.332".into(),
                account: None,
                plan: None,
            }
        );
    }

    #[test]
    fn signed_out_or_too_old_to_say() {
        assert_eq!(
            status_from("2.1.332".into(), r#"{"loggedIn": false, "authMethod": "none"}"#),
            Status::SignedOut {
                version: "2.1.332".into()
            }
        );
        let status = status_from("1.0.0".into(), "error: unknown command 'auth'");
        assert!(matches!(status, Status::Broken { problem } if problem.contains("1.0.0")));
    }

    /// The lines Claude Code 2.1 printed for a question that took a tool,
    /// shortened.
    #[test]
    fn an_answer_arrives_in_pieces_with_its_tools() {
        let (events, stream) = read(&[
            r#"{"type":"system","subtype":"init","session_id":"session-1","tools":["mcp__sawmill__list_pages"],"mcp_servers":[{"name":"sawmill","status":"connected"}]}"#,
            r#"{"type":"stream_event","event":{"type":"message_start","message":{"role":"assistant","content":[]}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Let me look."}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"mcp__sawmill__list_pages","input":{}}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":""}}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look."}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"mcp__sawmill__read_page","input":{"id":"abc"}}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_1","type":"tool_result","content":[{"type":"text","text":"{\"id\":\"abc\"}"},{"type":"text","text":"Its text."}]}]}}"#,
            r#"{"type":"stream_event","event":{"type":"message_start","message":{"role":"assistant","content":[]}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"It has "}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"3 pages."}}}"#,
            r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"It has 3 pages.","num_turns":2}"#,
        ]);
        assert_eq!(
            events,
            [
                Event::Conversation {
                    id: "session-1".into()
                },
                text("Let me look."),
                Event::Tool {
                    id: "toolu_1".into(),
                    name: "read_page".into(),
                    input: json!({"id": "abc"}),
                },
                Event::ToolDone {
                    id: "toolu_1".into(),
                    failed: false,
                    result: "{\"id\":\"abc\"}\nIts text.".into(),
                },
                text("\n\n"),
                text("It has "),
                text("3 pages."),
            ]
        );
        assert_eq!(stream.finish(&DONE).unwrap().text, "It has 3 pages.");
    }

    #[test]
    fn a_signed_out_claude_says_where_to_sign_in() {
        let (events, stream) = read(&[
            r#"{"type":"assistant","message":{"model":"<synthetic>","content":[{"type":"text","text":"Not logged in · Please run /login"}]},"error":"authentication_failed"}"#,
            r#"{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}"#,
        ]);
        assert!(events.is_empty());
        assert_eq!(stream.finish(&DONE).unwrap_err(), SIGNED_OUT);
    }

    #[test]
    fn a_tool_that_failed_says_so() {
        let (events, _) = read(&[
            r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_2","type":"tool_result","is_error":true,"content":"No page has the id “x”."}]}}"#,
        ]);
        assert_eq!(
            events,
            [Event::ToolDone {
                id: "toolu_2".into(),
                failed: true,
                result: "No page has the id “x”.".into(),
            }]
        );
    }

    #[test]
    fn a_failure_gives_claudes_own_reason() {
        let (_, stream) = read(&[
            r#"{"type":"result","subtype":"success","is_error":true,"result":"Usage limit reached"}"#,
        ]);
        assert_eq!(stream.finish(&DONE).unwrap_err(), "Usage limit reached");
    }

    #[test]
    fn ending_without_a_result_gives_what_it_printed_last() {
        let (_, stream) = read(&["Warning: something", "not json at all"]);
        let ended = Finished {
            success: false,
            stderr: "first\nerror: unknown option '--tools'\n\n".into(),
        };
        assert_eq!(
            stream.finish(&ended).unwrap_err(),
            "Claude Code stopped without an answer: error: unknown option '--tools'"
        );
    }

    /// A stand-in for `claude` that answers like the real one, to check
    /// what the app starts it with.
    #[cfg(unix)]
    mod with_a_program {
        use super::*;
        use crate::ai::device::{Access, Folder};
        use std::fs;
        use std::os::unix::fs::PermissionsExt;

        const SCRIPT: &str = r#"#!/bin/sh
here=$(dirname "$0")
case "$1 $2" in
  "--version ") echo "9.9.9 (Claude Code)" ;;
  "auth status") cat "$here/auth.json"; [ -f "$here/signed-in" ] ;;
  "auth login") touch "$here/signed-in"; echo '{"loggedIn": true, "email": "ada@example.com", "subscriptionType": "max"}' > "$here/auth.json" ;;
  *)
    printf '%s\n' "$@" > "$here/arguments"
    echo run >> "$here/runs"
    pwd > "$here/folder"
    read -r question
    printf '%s' "$question" > "$here/question"
    case " $* " in *" --resume gone "*)
      echo "No conversation found with session ID: gone" >&2
      echo '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"gone"}'
      exit 1 ;;
    esac
    echo '{"type":"system","subtype":"init","session_id":"session-1"}'
    case " $* " in *" --permission-prompt-tool "*)
      echo '{"type":"control_request","request_id":"req-1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"},"description":"List the files"}}'
      read -r reply
      printf '%s' "$reply" > "$here/reply" ;;
    esac
    echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello!"}}}'
    echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello!"}'
    # Like Claude Code, it waits for another question until stdin closes.
    read -r more || true
    ;;
esac
"#;

        struct Installed {
            dir: tempfile::TempDir,
            claude: ClaudeCode,
        }

        fn install() -> Installed {
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("claude");
            fs::write(&program, SCRIPT).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
            fs::write(dir.path().join("auth.json"), r#"{"loggedIn": false}"#).unwrap();
            Installed {
                claude: ClaudeCode {
                    program: Some(program),
                },
                dir,
            }
        }

        #[test]
        fn missing_when_the_program_is_not_there() {
            let claude = ClaudeCode {
                program: Some("/no/such/claude".into()),
            };
            assert_eq!(claude.status(), Status::Missing);
            assert_eq!(claude.sign_in(&Stop::default()).unwrap_err(), NOT_FOUND);
        }

        #[test]
        fn signing_in_makes_it_ready() {
            let installed = install();
            assert_eq!(
                installed.claude.status(),
                Status::SignedOut {
                    version: "9.9.9".into()
                }
            );
            installed.claude.sign_in(&Stop::default()).unwrap();
            assert_eq!(
                installed.claude.status(),
                Status::Ready {
                    version: "9.9.9".into(),
                    account: Some("ada@example.com".into()),
                    plan: Some("Claude Max".into()),
                }
            );
        }

        impl Installed {
            fn saved(&self, name: &str) -> String {
                fs::read_to_string(self.dir.path().join(name)).unwrap()
            }

            /// What the program was last started with.
            fn arguments(&self) -> Vec<String> {
                self.saved("arguments").lines().map(str::to_string).collect()
            }

            fn ask(&self, request: &Request) -> (Answer, Vec<Event>) {
                let mut events = Vec::new();
                let answer = self
                    .claude
                    .ask(request, &Stop::default(), &mut |event| events.push(event))
                    .unwrap();
                (answer, events)
            }
        }

        fn request(workspace: &Path, conversation: Conversation) -> Request {
            Request {
                prompt: "How many pages are there?".into(),
                instructions: INSTRUCTIONS.into(),
                tools: true,
                agent: None,
                workspace: workspace.to_path_buf(),
                device: None,
                conversation,
                record: None,
            }
        }

        fn after<'a>(arguments: &'a [String], flag: &str) -> &'a str {
            &arguments[arguments.iter().position(|a| a == flag).unwrap() + 1]
        }

        #[test]
        fn a_question_goes_in_with_only_the_workspaces_tools() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            let (answer, events) = installed.ask(&request(workspace.path(), Conversation::Once));
            assert_eq!(answer.text, "Hello!");
            assert_eq!(
                events,
                [
                    Event::Conversation {
                        id: "session-1".into()
                    },
                    text("Hello!")
                ]
            );

            let question: Value = serde_json::from_str(&installed.saved("question")).unwrap();
            assert_eq!(
                question,
                json!({"type": "user", "message": {"role": "user", "content": "How many pages are there?"}})
            );
            assert_eq!(
                fs::canonicalize(installed.saved("folder").trim()).unwrap(),
                fs::canonicalize(workspace.path()).unwrap()
            );

            let arguments = installed.arguments();
            // No built-in tools, and no servers but the app's own.
            assert_eq!(after(&arguments, "--tools"), "");
            assert_eq!(after(&arguments, "--permission-mode"), "dontAsk");
            assert!(!arguments.iter().any(|a| a == "--permission-prompt-tool"));
            assert!(arguments.iter().any(|a| a == "--strict-mcp-config"));
            assert_eq!(after(&arguments, "--allowedTools"), "mcp__sawmill");
            let servers: Value = serde_json::from_str(after(&arguments, "--mcp-config")).unwrap();
            let server = &servers["mcpServers"]["sawmill"];
            assert_eq!(
                server["command"],
                std::env::current_exe().unwrap().to_str().unwrap()
            );
            assert_eq!(server["args"], json!(["mcp", workspace.path()]));
            assert_eq!(after(&arguments, "--system-prompt"), INSTRUCTIONS);
            // A question on its own leaves no session behind.
            assert!(arguments.iter().any(|a| a == "--no-session-persistence"));

            // An agent's server, which has its own tools too.
            let mut request = request(workspace.path(), Conversation::Once);
            request.agent = Some("abc".into());
            installed.ask(&request);
            let arguments = installed.arguments();
            let servers: Value = serde_json::from_str(after(&arguments, "--mcp-config")).unwrap();
            assert_eq!(
                servers["mcpServers"]["sawmill"]["args"],
                json!(["mcp", workspace.path(), "--agent", "abc"])
            );
        }

        #[test]
        fn without_tools_it_gets_no_server_and_its_own_instructions() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            let mut request = request(workspace.path(), Conversation::Once);
            request.tools = false;
            request.instructions = "Rewrite the text.".into();
            let (answer, _) = installed.ask(&request);
            assert_eq!(answer.text, "Hello!");

            let arguments = installed.arguments();
            assert_eq!(after(&arguments, "--tools"), "");
            assert!(arguments.iter().any(|a| a == "--strict-mcp-config"));
            assert!(!arguments.iter().any(|a| a == "--mcp-config"));
            assert!(!arguments.iter().any(|a| a == "--allowedTools"));
            assert_eq!(after(&arguments, "--system-prompt"), "Rewrite the text.");
        }

        #[test]
        fn a_conversation_is_kept_and_continued() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            installed.ask(&request(workspace.path(), Conversation::New));
            let arguments = installed.arguments();
            assert!(!arguments.iter().any(|a| a == "--no-session-persistence"));
            assert!(!arguments.iter().any(|a| a == "--resume"));

            installed.ask(&request(
                workspace.path(),
                Conversation::Continue("session-1".into()),
            ));
            let arguments = installed.arguments();
            assert_eq!(after(&arguments, "--resume"), "session-1");
            assert!(!arguments.iter().any(|a| a == "--no-session-persistence"));
        }

        #[test]
        fn a_conversation_that_is_gone_starts_again() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            let (answer, events) =
                installed.ask(&request(workspace.path(), Conversation::Continue("gone".into())));
            assert_eq!(answer.text, "Hello!");
            assert_eq!(
                events[0],
                Event::Conversation {
                    id: "session-1".into()
                }
            );
            assert_eq!(installed.saved("runs").lines().count(), 2);
            assert!(!installed.arguments().iter().any(|a| a == "--resume"));
        }

        #[test]
        fn an_agent_uses_the_device_and_asks_the_person_first() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            let videos = tempfile::tempdir().unwrap();
            let sounds = tempfile::tempdir().unwrap();
            let home = workspace
                .path()
                .join(".docsync")
                .join("agents")
                .join("abc")
                .join("work");
            let mut request = request(workspace.path(), Conversation::New);
            let folder = |path: &Path, always| Folder {
                path: fs::canonicalize(path).unwrap(),
                always,
            };
            request.device = Some(OnDevice {
                access: Access {
                    commands: Allow::Ask,
                    web: Allow::Always,
                    folders: vec![folder(videos.path(), true), folder(sounds.path(), false)],
                },
                home: home.clone(),
            });
            for yes in [true, false] {
                let stop = Stop::default();
                let mut events = Vec::new();
                let answer = installed
                    .claude
                    .ask(&request, &stop, &mut |event| {
                        if let Event::Permission { id, .. } = &event {
                            stop.answer(id, yes);
                        }
                        events.push(event);
                    })
                    .unwrap();
                assert_eq!(answer.text, "Hello!");
                assert!(events.contains(&Event::Permission {
                    id: "req-1".into(),
                    tool: "Bash".into(),
                    input: json!({"command": "ls"}),
                    description: Some("List the files".into()),
                }));
                let reply: Value = serde_json::from_str(&installed.saved("reply")).unwrap();
                assert_eq!(reply["type"], "control_response");
                assert_eq!(reply["response"]["request_id"], "req-1");
                let response = &reply["response"]["response"];
                if yes {
                    assert_eq!(
                        *response,
                        json!({"behavior": "allow", "updatedInput": {"command": "ls"}})
                    );
                } else {
                    assert_eq!(response["behavior"], "deny");
                }
            }

            // Its own folder, made for it, and only the tools it was given.
            let home = fs::canonicalize(&home).unwrap();
            assert_eq!(fs::canonicalize(installed.saved("folder").trim()).unwrap(), home);
            let arguments = installed.arguments();
            assert_eq!(
                after(&arguments, "--tools"),
                "Read,Write,Edit,Glob,Grep,Bash,WebFetch,WebSearch"
            );
            assert_eq!(after(&arguments, "--permission-mode"), "default");
            assert_eq!(after(&arguments, "--permission-prompt-tool"), "stdio");
            for given in [videos.path(), sounds.path()] {
                let given = fs::canonicalize(given).unwrap();
                assert!(arguments.contains(&format!("--add-dir={}", given.display())));
            }
            // Without asking: changing files in its own folder and the one
            // allowed always, the web, and the workspace's tools.
            let at = arguments.iter().position(|a| a == "--allowedTools").unwrap();
            let rules: Vec<&str> = arguments[at + 1..]
                .iter()
                .take_while(|a| !a.starts_with("--"))
                .map(String::as_str)
                .collect();
            let videos = fs::canonicalize(videos.path()).unwrap();
            assert_eq!(
                rules,
                [
                    changing_files_in(&home).as_str(),
                    "WebFetch",
                    "WebSearch",
                    changing_files_in(&videos).as_str(),
                    "mcp__sawmill",
                ]
            );
        }

        #[test]
        fn a_rule_for_a_folder_names_it_whole() {
            assert_eq!(
                changing_files_in(Path::new("/Users/ada/Raw footage")),
                "Edit(//Users/ada/Raw footage/**)"
            );
        }

        #[test]
        fn a_run_is_kept_when_asked() {
            let installed = install();
            let workspace = tempfile::tempdir().unwrap();
            let record = workspace.path().join("kept").join("run.jsonl");
            let mut request = request(workspace.path(), Conversation::New);
            request.record = Some(record.clone());
            installed.ask(&request);
            let kept = fs::read_to_string(record).unwrap();
            assert_eq!(kept.lines().count(), 3);
            assert!(
                kept.lines()
                    .all(|line| serde_json::from_str::<Value>(line).is_ok())
            );
        }
    }
}
