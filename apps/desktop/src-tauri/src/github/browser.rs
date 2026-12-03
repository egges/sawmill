//! Signing in through the browser: GitHub's sign-in page with PKCE, then
//! its install page, both sending the user back to a listener on 127.0.0.1.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};

use super::account::{Account, GitHubUser, Tokens, set_account};
use super::api::{fetch_user, installed_anywhere};
use super::device_flow::{TokenPoll, interpret, post_form};
use super::{APP_SLUG, CLIENT_ID, base64, client_secret};
use crate::devlog;
use crate::util::now_ms;

/// The port in the App's callback URL, `http://127.0.0.1:48159/callback`.
/// GitHub's install page always sends users back there (or, if the port is
/// taken, the app notices the installation by asking); its sign-in page
/// takes any port on 127.0.0.1.
const CALLBACK_PORT: u16 = 48159;

/// What GitHub sent back to the listener.
#[derive(Debug, Default, PartialEq)]
struct Callback {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

/// Sign in through the browser with GitHub's sign-in page, saving the
/// sign-in; then, if the App isn't installed on the user's account, have
/// them install it. Someone who has signed in before comes straight back
/// without a click; someone new clicks Authorize, then Install. `open`
/// opens a URL in the browser, `installing` is called when the install
/// page opens. `Ok(None)` when cancelled.
pub fn sign_in_with_browser(
    open: impl Fn(&str) -> Result<(), String>,
    installing: impl Fn(),
    cancelled: impl Fn() -> bool,
) -> Result<Option<GitHubUser>, String> {
    let secret = client_secret().ok_or("This build can't sign in through the browser.")?;
    let state = random_token();
    let listener =
        TcpListener::bind(("127.0.0.1", 0)).map_err(|e| format!("Can't listen for GitHub: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let verifier = random_token();
    let url = format!(
        "https://github.com/login/oauth/authorize?client_id={CLIENT_ID}&redirect_uri={}&state={state}\
         &code_challenge={}&code_challenge_method=S256",
        percent_encode(&redirect),
        pkce_challenge(&verifier)
    );
    open(&url)?;
    let Some(callback) = wait_for_callback(&listener, &state, &cancelled, || false)? else {
        return Ok(None);
    };
    drop(listener);
    let code = callback.code.ok_or("GitHub didn't send a sign-in code.")?;
    let tokens = exchange_code(secret, &code, Some((&verifier, &redirect)))?;
    let user = fetch_user(&tokens.access_token)?;
    let token = tokens.access_token.clone();
    devlog::info("github", format!("Signed in as @{}", user.login));
    set_account(Some(Account {
        user: user.clone(),
        tokens,
    }));

    if !installed_anywhere(&token)? {
        devlog::info(
            "github",
            "Sawmill isn't installed anywhere for the account yet; opening the install page",
        );
        // The install page always returns to the callback URL's fixed port.
        let listener = TcpListener::bind(("127.0.0.1", CALLBACK_PORT))
            .map_err(|e| devlog::info("github", format!("Port {CALLBACK_PORT} is taken ({e})")))
            .ok();
        installing();
        let state = random_token();
        open(&format!(
            "https://github.com/apps/{APP_SLUG}/installations/new/permissions?target_id={}&state={state}",
            user.id
        ))?;
        // Done when GitHub sends the browser back, or, if the port was
        // taken, when the installation shows up.
        let mut last_check = std::time::Instant::now();
        let installed = || {
            if last_check.elapsed() < Duration::from_secs(4) {
                return false;
            }
            last_check = std::time::Instant::now();
            installed_anywhere(&token).unwrap_or(false)
        };
        // If they cancel here they're still signed in; onboarding and the
        // sync panel then offer to install.
        match &listener {
            Some(listener) => {
                wait_for_callback(listener, &state, &cancelled, installed)?;
            }
            None => {
                wait_until(&cancelled, installed);
            }
        }
    }
    Ok(Some(user))
}

fn exchange_code(secret: &str, code: &str, pkce: Option<(&str, &str)>) -> Result<Tokens, String> {
    let mut fields = vec![
        ("client_id", CLIENT_ID),
        ("client_secret", secret),
        ("code", code),
    ];
    if let Some((verifier, redirect)) = pkce {
        fields.push(("code_verifier", verifier));
        fields.push(("redirect_uri", redirect));
    }
    match interpret(post_form(&fields)?, now_ms()) {
        TokenPoll::Done(tokens) => Ok(tokens),
        TokenPoll::Failed(error) => Err(format!("GitHub didn't accept the sign-in: {error}")),
        TokenPoll::Pending | TokenPoll::SlowDown(_) => Err("GitHub didn't accept the sign-in.".into()),
    }
}

/// Give up waiting for the browser after this long.
const BROWSER_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Wait until `done` says so, checking `cancelled` meanwhile. False when
/// cancelled or timed out.
fn wait_until(cancelled: &impl Fn() -> bool, mut done: impl FnMut() -> bool) -> bool {
    let started = std::time::Instant::now();
    while started.elapsed() < BROWSER_TIMEOUT {
        if cancelled() {
            return false;
        }
        if done() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

/// Answer requests on `listener` until GitHub's callback with `state`
/// arrives (`Some`), or `cancelled` or `also_done` says to stop (`None`,
/// or `Some` of an empty callback when `also_done`).
fn wait_for_callback(
    listener: &TcpListener,
    state: &str,
    cancelled: &impl Fn() -> bool,
    mut also_done: impl FnMut() -> bool,
) -> Result<Option<Callback>, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let started = std::time::Instant::now();
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(callback) = answer(stream, state) {
                    if let Some(error) = callback.error {
                        return Err(if error == "access_denied" {
                            "Signing in was cancelled on GitHub.".into()
                        } else {
                            format!("GitHub said: {error}")
                        });
                    }
                    return Ok(Some(callback));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if cancelled() || started.elapsed() > BROWSER_TIMEOUT {
                    return Ok(None);
                }
                if also_done() {
                    return Ok(Some(Callback::default()));
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(format!("Stopped listening for GitHub: {e}")),
        }
    }
}

/// Read one request and answer it. The callback (with the right state)
/// gets a page saying to return to the app; anything else (a favicon, a
/// stale tab) a 404.
fn answer(mut stream: TcpStream, state: &str) -> Option<Callback> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf).unwrap_or(0);
    let request = String::from_utf8_lossy(&buf[..n]);
    let callback =
        parse_callback(request.lines().next().unwrap_or("")).filter(|c| c.state.as_deref() == Some(state));
    let (status, body) = match &callback {
        Some(c) if c.error.is_none() => (
            "200 OK",
            CALLBACK_PAGE.replace(
                "{message}",
                "You're signed in. You can close this tab and go back to Sawmill.",
            ),
        ),
        Some(_) => (
            "200 OK",
            CALLBACK_PAGE.replace(
                "{message}",
                "Signing in didn't finish. Go back to Sawmill to try again.",
            ),
        ),
        None => (
            "404 Not Found",
            CALLBACK_PAGE.replace("{message}", "Nothing here."),
        ),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    callback
}

const CALLBACK_PAGE: &str = "<!doctype html><html><head><meta charset=utf-8><title>Sawmill</title>\
<style>body{font:16px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;\
margin:0;color:#222;background:#fafafa}@media(prefers-color-scheme:dark){body{color:#eee;background:#1e1e1e}}\
</style></head><body><p>{message}</p></body></html>";

/// The query of `GET /callback?…` from a request line.
fn parse_callback(request_line: &str) -> Option<Callback> {
    let target = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let query = target.strip_prefix("/callback")?.strip_prefix('?').unwrap_or("");
    let mut callback = Callback::default();
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = percent_decode(value);
        match key {
            "code" => callback.code = Some(value),
            "state" => callback.state = Some(value),
            "error" => callback.error = Some(value),
            _ => {}
        }
    }
    Some(callback)
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system has randomness");
    base64url(&bytes)
}

fn pkce_challenge(verifier: &str) -> String {
    use sha2::Digest;
    base64url(&sha2::Sha256::digest(verifier.as_bytes()))
}

fn base64url(bytes: &[u8]) -> String {
    base64(bytes)
        .trim_end_matches('=')
        .replace('+', "-")
        .replace('/', "_")
}

/// `text` as one value in a URL's query (RFC 3986's unreserved characters stay).
fn percent_encode(text: &str) -> String {
    const VALUE: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    utf8_percent_encode(text, VALUE).to_string()
}

/// A query value as a browser sends it: `+` is a space.
fn percent_decode(text: &str) -> String {
    percent_decode_str(&text.replace('+', " "))
        .decode_utf8_lossy()
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_callbacks() {
        assert_eq!(
            parse_callback(
                "GET /callback?code=abc&installation_id=1&setup_action=install&state=x%2By HTTP/1.1"
            ),
            Some(Callback {
                code: Some("abc".into()),
                state: Some("x+y".into()),
                error: None,
            })
        );
        assert_eq!(
            parse_callback("GET /callback?error=access_denied&state=s HTTP/1.1")
                .unwrap()
                .error
                .as_deref(),
            Some("access_denied")
        );
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(parse_callback("POST /callback?code=a HTTP/1.1"), None);
    }

    #[test]
    fn makes_pkce_challenges() {
        // RFC 7636, appendix B.
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let token = random_token();
        assert_eq!(token.len(), 43);
        assert!(
            token
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        );
    }

    #[test]
    fn percent_codes() {
        assert_eq!(
            percent_encode("http://127.0.0.1:5/callback"),
            "http%3A%2F%2F127.0.0.1%3A5%2Fcallback"
        );
        assert_eq!(percent_decode("a%20b+c%2"), "a b c%2");
    }

    #[test]
    fn answers_the_browser() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let browser = std::thread::spawn(move || {
            let mut favicon = TcpStream::connect(("127.0.0.1", port)).unwrap();
            favicon.write_all(b"GET /favicon.ico HTTP/1.1\r\n\r\n").unwrap();
            let mut reply = String::new();
            favicon.read_to_string(&mut reply).unwrap();
            assert!(reply.starts_with("HTTP/1.1 404"), "{reply}");
            let mut tab = TcpStream::connect(("127.0.0.1", port)).unwrap();
            tab.write_all(b"GET /callback?code=c0de&state=st HTTP/1.1\r\nHost: x\r\n\r\n")
                .unwrap();
            let mut reply = String::new();
            tab.read_to_string(&mut reply).unwrap();
            assert!(
                reply.starts_with("HTTP/1.1 200") && reply.contains("signed in"),
                "{reply}"
            );
        });
        let callback = wait_for_callback(&listener, "st", &|| false, || false)
            .unwrap()
            .unwrap();
        browser.join().unwrap();
        assert_eq!(callback.code.as_deref(), Some("c0de"));
    }
}
