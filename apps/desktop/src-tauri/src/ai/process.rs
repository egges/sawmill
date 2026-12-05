//! Running a provider's program (Claude Code for now) and reading what it
//! prints, line by line, in a way another thread can stop: a sign-in the
//! user cancels, an answer they no longer want. While it runs, it can be
//! told more on its stdin, such as the person's answer to something it
//! asked.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};

/// Stops one run of a program, and brings it the person's answers to what
/// it asks meanwhile (Claude Code's permission requests). Make one per run.
#[derive(Default)]
pub struct Stop {
    asked: AtomicBool,
    child: Mutex<Option<Child>>,
    /// Answers given and not yet taken, by what they answer.
    answers: Mutex<HashMap<String, bool>>,
    answered: Condvar,
}

impl Stop {
    /// Ends the program, now or as soon as it has started.
    pub fn stop(&self) {
        self.asked.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
        // Whoever waits for an answer waits no more.
        let _answers = self.answers.lock().unwrap();
        self.answered.notify_all();
    }

    pub fn asked(&self) -> bool {
        self.asked.load(Ordering::SeqCst)
    }

    /// The person's yes or no to the request `id`.
    pub fn answer(&self, id: &str, yes: bool) {
        self.answers.lock().unwrap().insert(id.to_string(), yes);
        self.answered.notify_all();
    }

    /// Wait for the answer to the request `id`: none once it's stopped.
    pub fn wait_for(&self, id: &str) -> Option<bool> {
        let mut answers = self.answers.lock().unwrap();
        loop {
            if self.asked() {
                return None;
            }
            if let Some(yes) = answers.remove(id) {
                return Some(yes);
            }
            answers = self.answered.wait(answers).unwrap();
        }
    }
}

/// The program's stdin while it runs, for telling it more.
pub struct Input(Option<ChildStdin>);

impl Input {
    /// Send it `text`. A program that ended says why when it's done.
    pub fn send(&mut self, text: &str) {
        if let Some(stdin) = &mut self.0
            && stdin
                .write_all(text.as_bytes())
                .and_then(|()| stdin.flush())
                .is_err()
        {
            self.0 = None;
        }
    }

    /// There's nothing more to tell it: many programs end only then.
    pub fn close(&mut self) {
        self.0 = None;
    }
}

pub struct Finished {
    pub success: bool,
    /// What it printed as errors, for when it gave no other reason.
    pub stderr: String,
}

/// Run `command` until it ends or `stop` ends it: `input` goes to its
/// stdin, and each line it prints goes to `on_line`, which can tell it more
/// on that stdin. Given input, the stdin stays open until `on_line` closes
/// it or the program ends.
pub fn run(
    mut command: Command,
    input: Option<&str>,
    stop: &Stop,
    mut on_line: impl FnMut(&str, &mut Input),
) -> Result<Finished, String> {
    let name = command.get_program().to_string_lossy().into_owned();
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("Couldn't start {name}: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child.stdout.take().expect("piped above");
    let mut stderr = child.stderr.take().expect("piped above");
    *stop.child.lock().unwrap() = Some(child);
    // Asked to stop before there was anything to stop.
    if stop.asked() {
        stop.stop();
    }
    // Read on a thread of its own, so a program that prints many errors
    // never waits for us to get to them.
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    let mut stdin = Input(stdin);
    if let Some(input) = input {
        stdin.send(input);
    }
    for line in BufReader::new(stdout).lines() {
        match line {
            Ok(line) => on_line(&line, &mut stdin),
            Err(_) => break,
        }
    }
    stdin.close();
    let mut child = stop.child.lock().unwrap().take().expect("put there above");
    let status = child.wait().map_err(|e| e.to_string())?;
    Ok(Finished {
        success: status.success(),
        stderr: errors.join().unwrap_or_default(),
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    fn shell(script: &str) -> Command {
        let mut command = Command::new("sh");
        command.args(["-c", script]);
        command
    }

    #[test]
    fn passes_input_in_and_lines_out() {
        let mut lines = Vec::new();
        let finished = run(
            shell("cat; echo done; echo oops >&2; exit 3"),
            Some("one\n"),
            &Stop::default(),
            |line, input| {
                // Told more after what it said, and then that it's all.
                match line {
                    "one" => input.send("two\n"),
                    "two" => input.close(),
                    _ => {}
                }
                lines.push(line.to_string())
            },
        )
        .unwrap();
        assert_eq!(lines, ["one", "two", "done"]);
        assert!(!finished.success);
        assert_eq!(finished.stderr.trim(), "oops");
    }

    #[test]
    fn a_program_that_is_not_there_says_so() {
        let problem = run(
            Command::new("/no/such/program"),
            None,
            &Stop::default(),
            |_, _| {},
        )
        .err()
        .unwrap();
        assert!(problem.contains("/no/such/program"), "{problem}");
    }

    #[test]
    fn stops_a_program_that_would_run_on() {
        let stop = Arc::new(Stop::default());
        let stopper = stop.clone();
        let started = Instant::now();
        let finished = run(shell("echo started; exec sleep 30"), None, &stop, move |_, _| {
            stopper.stop()
        })
        .unwrap();
        assert!(!finished.success);
        assert!(stop.asked());
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn stopping_before_it_starts_ends_it_at_once() {
        let stop = Stop::default();
        stop.stop();
        let started = Instant::now();
        let finished = run(shell("exec sleep 30"), None, &stop, |_, _| {}).unwrap();
        assert!(!finished.success);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn an_answer_reaches_whoever_waits_for_it() {
        let stop = Arc::new(Stop::default());
        let answerer = stop.clone();
        let waiting = std::thread::spawn(move || answerer.wait_for("a"));
        stop.answer("b", false);
        stop.answer("a", true);
        assert_eq!(waiting.join().unwrap(), Some(true));
        // The other answer waits for its own question.
        assert_eq!(stop.wait_for("b"), Some(false));
    }

    #[test]
    fn stopping_ends_the_wait_for_an_answer() {
        let stop = Arc::new(Stop::default());
        let waiter = stop.clone();
        let waiting = std::thread::spawn(move || waiter.wait_for("a"));
        std::thread::sleep(Duration::from_millis(50));
        stop.stop();
        assert_eq!(waiting.join().unwrap(), None);
    }
}
