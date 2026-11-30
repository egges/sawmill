//! Signing in with a code the user enters at github.com/login/device, and
//! the token requests the other ways of signing in share.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::CLIENT_ID;
use super::account::{Account, GitHubUser, Tokens, set_account};
use super::api::{agent, fetch_user};
use crate::devlog;
use crate::util::now_ms;

/// Read from GitHub's snake_case answer, sent to the window in camelCase.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct DeviceCode {
    /// What the user types at `verification_uri`, e.g. "6A1F-24A3".
    pub user_code: String,
    pub verification_uri: String,
    /// Seconds until the code expires.
    pub expires_in: u64,
    #[serde(skip_serializing)]
    device_code: String,
    #[serde(skip_serializing)]
    interval: u64,
}

/// Ask GitHub for a code for the user to enter.
pub fn start_device_flow() -> Result<DeviceCode, String> {
    let mut response = agent()
        .post("https://github.com/login/device/code")
        .header("Accept", "application/json")
        .send_form([("client_id", CLIENT_ID)])
        .map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    let status = response.status().as_u16();
    let body = response.body_mut().read_to_string().map_err(|e| e.to_string())?;
    if status != 200 {
        return Err(format!("GitHub refused to start signing in ({status}): {body}"));
    }
    serde_json::from_str(&body).map_err(|e| format!("Unexpected answer from GitHub: {e}"))
}

/// Wait for the user to approve `code`, then save the sign-in. Stops early,
/// returning `Ok(None)`, once `cancelled` says so.
pub fn finish_device_flow(
    code: &DeviceCode,
    cancelled: impl Fn() -> bool,
) -> Result<Option<GitHubUser>, String> {
    let deadline = now_ms() + code.expires_in * 1000;
    let mut interval = code.interval.max(5);
    loop {
        // Sleep in small steps so cancelling is quick.
        for _ in 0..interval * 4 {
            if cancelled() {
                return Ok(None);
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if now_ms() > deadline {
            return Err("The code expired. Try signing in again.".into());
        }
        let response = post_form(&[
            ("client_id", CLIENT_ID),
            ("device_code", &code.device_code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ]);
        let poll = match response {
            Ok(r) => interpret(r, now_ms()),
            // Keep waiting through a dropped connection.
            Err(e) => {
                devlog::info("github", format!("Waiting for sign-in: {e}"));
                continue;
            }
        };
        match poll {
            TokenPoll::Pending => {}
            TokenPoll::SlowDown(next) => interval = next.max(interval + 5),
            TokenPoll::Failed(error) => return Err(error),
            TokenPoll::Done(tokens) => {
                if cancelled() {
                    return Ok(None);
                }
                let user = fetch_user(&tokens.access_token)?;
                devlog::info("github", format!("Signed in as @{}", user.login));
                set_account(Some(Account {
                    user: user.clone(),
                    tokens,
                }));
                return Ok(Some(user));
            }
        }
    }
}

/// GitHub's answer to a token request, polling or renewing.
#[derive(Debug, Default, Deserialize)]
pub(super) struct TokenResponse {
    access_token: Option<String>,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
    refresh_token_expires_in: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<u64>,
}

#[derive(Debug, PartialEq)]
pub(super) enum TokenPoll {
    Pending,
    /// Poll less often: every this many seconds.
    SlowDown(u64),
    Done(Tokens),
    Failed(String),
}

pub(super) fn interpret(response: TokenResponse, now: u64) -> TokenPoll {
    if let Some(token) = response.access_token.filter(|t| !t.is_empty()) {
        return TokenPoll::Done(Tokens {
            access_token: token,
            expires_at: response.expires_in.map(|s| now + s * 1000),
            refresh_token: response.refresh_token,
            refresh_expires_at: response.refresh_token_expires_in.map(|s| now + s * 1000),
        });
    }
    match response.error.as_deref() {
        Some("authorization_pending") => TokenPoll::Pending,
        Some("slow_down") => TokenPoll::SlowDown(response.interval.unwrap_or(10)),
        Some("expired_token") => TokenPoll::Failed("The code expired. Try signing in again.".into()),
        Some("access_denied") => TokenPoll::Failed("Signing in was cancelled on GitHub.".into()),
        Some(other) => TokenPoll::Failed(match response.error_description {
            Some(description) => format!("{description} ({other})"),
            None => other.to_string(),
        }),
        None => TokenPoll::Failed("GitHub sent no token".into()),
    }
}

pub(super) fn post_form(fields: &[(&str, &str)]) -> Result<TokenResponse, String> {
    let mut response = agent()
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .send_form(fields.iter().copied())
        .map_err(|e| e.to_string())?;
    response
        .body_mut()
        .read_json::<TokenResponse>()
        .map_err(|e| format!("Unexpected answer from GitHub: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_device_codes() {
        let code: DeviceCode = serde_json::from_str(
            r#"{"device_code":"d","user_code":"6A1F-24A3","verification_uri":"https://github.com/login/device",
                "expires_in":899,"interval":5}"#,
        )
        .unwrap();
        assert_eq!((code.user_code.as_str(), code.interval), ("6A1F-24A3", 5));
        let sent = serde_json::to_value(&code).unwrap();
        assert_eq!(sent["userCode"], "6A1F-24A3");
        assert!(sent.get("deviceCode").is_none(), "the device code stays in Rust");
    }

    #[test]
    fn reads_token_answers() {
        let done = interpret(
            serde_json::from_str(
                r#"{"access_token":"ghu_a","expires_in":28800,"refresh_token":"ghr_b",
                    "refresh_token_expires_in":15897600,"token_type":"bearer","scope":""}"#,
            )
            .unwrap(),
            1000,
        );
        assert_eq!(
            done,
            TokenPoll::Done(Tokens {
                access_token: "ghu_a".into(),
                expires_at: Some(1000 + 28_800_000),
                refresh_token: Some("ghr_b".into()),
                refresh_expires_at: Some(1000 + 15_897_600_000),
            })
        );
        let pending = TokenResponse {
            error: Some("authorization_pending".into()),
            ..Default::default()
        };
        assert_eq!(interpret(pending, 0), TokenPoll::Pending);
        let slow = TokenResponse {
            error: Some("slow_down".into()),
            interval: Some(10),
            ..Default::default()
        };
        assert_eq!(interpret(slow, 0), TokenPoll::SlowDown(10));
        let denied = TokenResponse {
            error: Some("access_denied".into()),
            ..Default::default()
        };
        assert!(matches!(interpret(denied, 0), TokenPoll::Failed(_)));
    }
}
