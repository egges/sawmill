//! Running a provider's program (Claude Code for now) and reading what it
//! prints, line by line, in a way another thread can stop: a sign-in the
//! user cancels, an answer they no longer want.

use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// Stops one run of a program. Make one per run.
#[derive(Default)]
pub struct Stop {
    asked: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl Stop {
    /// Ends the program, now or as soon as it has started.
    pub fn stop(&self) {
        self.asked.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }

    pub fn asked(&self) -> bool {
        self.asked.load(Ordering::SeqCst)
    }
}

pub struct Finished {
    pub success: bool,
    /// What it printed as errors, for when it gave no other reason.
    pub stderr: String,
}

/// Run `command` until it ends or `stop` ends it: `input` goes to its
/// stdin, and each line it prints goes to `on_line`.
pub fn run(
    mut command: Command,
    input: Option<&str>,
    stop: &Stop,
    mut on_line: impl FnMut(&str),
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
    if let (Some(mut stdin), Some(input)) = (stdin, input) {
        // A program that ended already says why below.
        let _ = stdin.write_all(input.as_bytes());
    }
    for line in BufReader::new(stdout).lines() {
        match line {
            Ok(line) => on_line(&line),
            Err(_) => break,
        }
    }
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
            Some("one\ntwo\n"),
            &Stop::default(),
            |line| lines.push(line.to_string()),
        )
        .unwrap();
        assert_eq!(lines, ["one", "two", "done"]);
        assert!(!finished.success);
        assert_eq!(finished.stderr.trim(), "oops");
    }

    #[test]
    fn a_program_that_is_not_there_says_so() {
        let problem = run(Command::new("/no/such/program"), None, &Stop::default(), |_| {})
            .err()
            .unwrap();
        assert!(problem.contains("/no/such/program"), "{problem}");
    }

    #[test]
    fn stops_a_program_that_would_run_on() {
        let stop = Arc::new(Stop::default());
        let stopper = stop.clone();
        let started = Instant::now();
        let finished = run(shell("echo started; exec sleep 30"), None, &stop, move |_| {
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
        let finished = run(shell("exec sleep 30"), None, &stop, |_| {}).unwrap();
        assert!(!finished.success);
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
