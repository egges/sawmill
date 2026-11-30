//! Who is signed in, their tokens, and renewing them in the background.

use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::device_flow::{TokenPoll, interpret, post_form};
use super::keychain::{DEV_FILE, SERVICE, keychain_delete, keychain_load, keychain_save};
use super::{CLIENT_ID, base64, client_secret};
use crate::devlog;
use crate::util::now_ms;

/// The only host that ever gets the token.
const GIT_HOST: &str = "https://github.com/";
/// Renew the access token when it has less than this left.
const RENEW_BEFORE_MS: u64 = 15 * 60 * 1000;

/// Read from GitHub's `GET /user` (snake_case) or the keychain, and sent to
/// the window, in camelCase.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct GitHubUser {
    /// Never changes, unlike the login.
    pub id: u64,
    pub login: String,
    pub name: Option<String>,
    #[serde(alias = "avatarUrl")]
    pub avatar_url: String,
}

impl GitHubUser {
    pub fn display_name(&self) -> &str {
        match self.name.as_deref().map(str::trim) {
            Some(name) if !name.is_empty() => name,
            _ => &self.login,
        }
    }

    /// GitHub's no-reply address: keeps real emails out of the history, and
    /// pushes aren't rejected when the user blocks pushes that expose theirs.
    pub fn noreply_email(&self) -> String {
        format!("{}+{}@users.noreply.github.com", self.id, self.login)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Tokens {
    pub(super) access_token: String,
    /// Milliseconds since the Unix epoch; `None` if it never expires.
    pub(super) expires_at: Option<u64>,
    pub(super) refresh_token: Option<String>,
    pub(super) refresh_expires_at: Option<u64>,
}

impl Tokens {
    fn needs_renewal(&self, now: u64) -> bool {
        self.refresh_token.is_some() && self.expires_at.is_some_and(|at| at <= now + RENEW_BEFORE_MS)
    }
}

/// What the keychain item holds, as JSON.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Account {
    pub(super) user: GitHubUser,
    pub(super) tokens: Tokens,
}

struct State {
    /// The keychain has been read. That happens once: in the background
    /// from [`init`], or else the first time anything asks.
    loaded: bool,
    /// [`init`] is reading it: wait for that instead of reading it again.
    reading: bool,
    /// After [`init`] read it: the open workspace was told who is signed in.
    told: bool,
    account: Option<Account>,
}

static STATE: Mutex<State> = Mutex::new(State {
    loaded: false,
    reading: false,
    told: false,
    account: None,
});
/// Wakes whatever waits for the keychain to be read, or for `told`.
static LOADED: Condvar = Condvar::new();
/// Wakes the renewal thread early.
static RENEWER: OnceLock<Sender<()>> = OnceLock::new();
/// Told when the account changes without the window asking, e.g. when the
/// refresh token was revoked.
static ON_CHANGE: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

/// Call once at startup. With `dev_file`, the sign-in is kept in that file
/// instead of the keychain: macOS only lets the program that saved a
/// keychain item read it without asking, and it recognises the program by
/// its signature, which changes with every unsigned debug build.
pub fn init(service: &str, dev_file: Option<PathBuf>, on_change: impl Fn() + Send + Sync + 'static) {
    let _ = SERVICE.set(service.to_string());
    if let Some(file) = dev_file {
        let _ = DEV_FILE.set(file);
    }
    let _ = ON_CHANGE.set(Box::new(on_change));
    let (tx, rx) = mpsc::channel();
    if RENEWER.set(tx).is_ok() {
        STATE.lock().unwrap().reading = true;
        std::thread::Builder::new()
            .name("github-renew".into())
            .spawn(move || {
                read_keychain();
                loop {
                    renew_if_needed();
                    match rx.recv_timeout(Duration::from_secs(60)) {
                        Ok(()) | Err(RecvTimeoutError::Timeout) => {}
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            })
            .expect("can start a thread");
    }
}

fn with_state<T>(f: impl FnOnce(&mut State) -> T) -> T {
    let mut state = STATE.lock().unwrap();
    while !state.loaded {
        if state.reading {
            state = LOADED.wait(state).unwrap();
        } else {
            state.loaded = true;
            state.account = keychain_load();
        }
    }
    f(&mut state)
}

/// Read the sign-in at startup without holding the state. That can take
/// seconds, as macOS may ask the user first after an update, and only what
/// needs the sign-in waits for it: opening a workspace doesn't.
fn read_keychain() {
    let account = keychain_load();
    let signed_in = account.is_some();
    {
        let mut state = STATE.lock().unwrap();
        state.account = account;
        state.loaded = true;
    }
    LOADED.notify_all();
    // Not before the waiters are woken: one may hold the session lock that
    // `on_change` takes.
    if signed_in && let Some(notify) = ON_CHANGE.get() {
        notify();
    }
    STATE.lock().unwrap().told = true;
    LOADED.notify_all();
}

/// Wait until the keychain has been read at startup and the open workspace
/// knows who is signed in, so commits are by them.
pub fn wait_until_read() {
    let mut state = STATE.lock().unwrap();
    while state.reading && !state.told {
        state = LOADED.wait(state).unwrap();
    }
}

/// The signed-in user, if any.
pub fn user() -> Option<GitHubUser> {
    with_state(|s| s.account.as_ref().map(|a| a.user.clone()))
}

/// [`user`] as far as known now, without waiting: `None` while the keychain
/// is still being read at startup. `init`'s `on_change` follows when it's
/// read.
pub fn known_user() -> Option<GitHubUser> {
    STATE.lock().unwrap().account.as_ref().map(|a| a.user.clone())
}

/// Whether the access token is about to expire and is being renewed.
pub fn renewal_due() -> bool {
    with_state(|s| {
        s.account
            .as_ref()
            .is_some_and(|a| a.tokens.needs_renewal(now_ms()))
    })
}

/// The access token, without waiting on the network. When it has expired,
/// the renewal thread is woken; meanwhile git fails as if offline and the
/// next sync tries again.
pub fn access_token() -> Option<String> {
    let (token, stale) = with_state(|s| {
        s.account
            .as_ref()
            .map(|a| (a.tokens.access_token.clone(), a.tokens.needs_renewal(now_ms())))
            .unzip()
    });
    if stale == Some(true)
        && let Some(renewer) = RENEWER.get()
    {
        let _ = renewer.send(());
    }
    token
}

/// Settings for every git command: the token for github.com only.
pub fn git_config(args: &[&str]) -> Vec<(String, String)> {
    // Only these wait for the keychain.
    if !reaches_remote(args) {
        return Vec::new();
    }
    match access_token() {
        Some(token) => vec![(format!("http.{GIT_HOST}.extraHeader"), auth_header(&token))],
        None => Vec::new(),
    }
}

/// Whether git `args` run a command that talks to the remote.
fn reaches_remote(args: &[&str]) -> bool {
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match *arg {
            "-c" | "-C" => {
                args.next();
            }
            flag if flag.starts_with('-') => {}
            command => return matches!(command, "fetch" | "push" | "ls-remote" | "clone" | "pull"),
        }
    }
    false
}

fn auth_header(token: &str) -> String {
    format!(
        "Authorization: Basic {}",
        base64(format!("x-access-token:{token}").as_bytes())
    )
}

pub(super) fn set_account(account: Option<Account>) {
    match &account {
        Some(a) => keychain_save(a),
        None => keychain_delete(),
    }
    with_state(|s| s.account = account);
}

/// Forget the sign-in on this device. The App stays authorized on GitHub
/// (Settings → Applications) until the user revokes it there.
pub fn sign_out() {
    if let Some(user) = user() {
        devlog::info("github", format!("Signed out of @{}", user.login));
    }
    set_account(None);
}

fn renew_if_needed() {
    let Some(refresh) = with_state(|s| {
        s.account
            .as_ref()
            .filter(|a| a.tokens.needs_renewal(now_ms()))
            .and_then(|a| a.tokens.refresh_token.clone())
    }) else {
        return;
    };
    let mut fields = vec![
        ("client_id", CLIENT_ID),
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh.as_str()),
    ];
    // Tokens from the browser sign-in can only be renewed with the secret.
    if let Some(secret) = client_secret() {
        fields.push(("client_secret", secret));
    }
    let response = post_form(&fields);
    match response.map(|r| interpret(r, now_ms())) {
        Ok(TokenPoll::Done(tokens)) => {
            devlog::info("github", "Renewed the GitHub access token");
            let account = with_state(|s| {
                // Unless they signed out or in again meanwhile.
                let a = s
                    .account
                    .as_mut()
                    .filter(|a| a.tokens.refresh_token.as_ref() == Some(&refresh))?;
                a.tokens = tokens;
                Some(a.clone())
            });
            if let Some(account) = account {
                keychain_save(&account);
            }
        }
        Ok(TokenPoll::Failed(error)) => {
            // The refresh token expired or was revoked: sign in again.
            devlog::warn("github", format!("Couldn't renew the GitHub sign-in: {error}"));
            let still_same = with_state(|s| {
                s.account.as_ref().and_then(|a| a.tokens.refresh_token.as_ref()) == Some(&refresh)
            });
            if still_same {
                set_account(None);
                if let Some(notify) = ON_CHANGE.get() {
                    notify();
                }
            }
        }
        Ok(TokenPoll::Pending | TokenPoll::SlowDown(_)) => {}
        Err(e) => devlog::info(
            "github",
            format!("Couldn't reach GitHub to renew the sign-in: {e}"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_commands_that_reach_the_remote_get_the_token() {
        assert!(reaches_remote(&["fetch", "-q", "origin"]));
        assert!(reaches_remote(&["-c", "http.x=y", "push", "origin"]));
        assert!(reaches_remote(&["ls-remote", "--heads", "origin"]));
        assert!(!reaches_remote(&["symbolic-ref", "-q", "HEAD"]));
        assert!(!reaches_remote(&[
            "-c",
            "pack.writeReverseIndex=false",
            "pack-objects"
        ]));
        assert!(!reaches_remote(&["remote", "get-url", "origin"]));
    }

    #[test]
    fn reads_users_from_github_and_the_keychain() {
        let from_github: GitHubUser = serde_json::from_str(
            r#"{"login":"ada","id":42,"avatar_url":"https://avatars.githubusercontent.com/u/42?v=4",
                "name":"Ada","type":"User","site_admin":false}"#,
        )
        .unwrap();
        assert_eq!(
            from_github.avatar_url,
            "https://avatars.githubusercontent.com/u/42?v=4"
        );
        let saved = serde_json::to_string(&from_github).unwrap();
        assert!(saved.contains("\"avatarUrl\""), "{saved}");
        assert_eq!(serde_json::from_str::<GitHubUser>(&saved).unwrap(), from_github);
    }

    #[test]
    fn renews_shortly_before_expiry() {
        let tokens = |expires_at| Tokens {
            access_token: "a".into(),
            expires_at,
            refresh_token: Some("r".into()),
            refresh_expires_at: None,
        };
        let now = 10_000_000;
        assert!(!tokens(Some(now + 60 * 60 * 1000)).needs_renewal(now));
        assert!(tokens(Some(now + 60 * 1000)).needs_renewal(now));
        assert!(tokens(Some(now - 1)).needs_renewal(now));
        assert!(!tokens(None).needs_renewal(now), "tokens that never expire");
    }

    #[test]
    fn uses_the_noreply_address() {
        let user = GitHubUser {
            id: 42,
            login: "ada".into(),
            name: Some("  ".into()),
            avatar_url: String::new(),
        };
        assert_eq!(user.noreply_email(), "42+ada@users.noreply.github.com");
        assert_eq!(user.display_name(), "ada");
    }
}
