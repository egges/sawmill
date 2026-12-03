//! Signing in with GitHub, through the "Sawmill Desktop" GitHub App.
//!
//! The app signs in through the browser: GitHub's sign-in page with PKCE,
//! sending the user back to a listener on 127.0.0.1 (no click at all for
//! someone who has signed in before), then its install page if the App
//! isn't installed yet. That needs the
//! App's client secret, built in from a gitignored file (see build.rs); a
//! build without it signs in with the device flow instead (a code the user
//! enters at github.com/login/device). The App can only reach repositories
//! the user installed it on, unlike an OAuth app's `repo` scope, which
//! reaches every private repo.
//!
//! The access token lasts 8 hours and is renewed in the background with the
//! refresh token (good for 6 months). Both live in the system keychain,
//! never in a file, except in debug builds (see [`init`]). Git gets the token in an `http.<url>.extraHeader`
//! setting, through the environment, so it stays out of `.git/config`,
//! remote URLs and process listings.

mod account;
mod api;
mod browser;
mod dev_file;
mod device_flow;
mod keychain;

pub use account::{GitHubUser, git_config, init, known_user, renewal_due, sign_out, user, wait_until_read};
pub use api::{
    Access, RemoteWorkspace, access, can_reach, create_private_repo, delete_repo, owned_by, repo_from_url,
    workspaces,
};
pub use browser::sign_in_with_browser;
pub use device_flow::{DeviceCode, finish_device_flow, start_device_flow};

/// The GitHub App's public client id. Not a secret.
pub const CLIENT_ID: &str = "Iv23liDy3OYs0reC0WZu";
/// From `github.com/apps/<slug>`.
pub const APP_SLUG: &str = "sawmill-desktop";

/// Marks the repositories the app creates, so they're found again.
pub const WORKSPACE_TOPIC: &str = "sawmill-workspace";

/// The App's client secret, built in from `github-client-secret` (see
/// build.rs). It can't be kept secret in a desktop app; PKCE and callbacks
/// that only go to 127.0.0.1 are what protect a sign-in.
fn client_secret() -> Option<&'static str> {
    option_env!("SAWMILL_GITHUB_CLIENT_SECRET").filter(|s| !s.is_empty())
}

/// Whether this build signs in through the browser, or with a code.
pub fn browser_sign_in() -> bool {
    client_secret().is_some()
}

/// Where to install the App, or change which repositories it can reach.
pub fn install_url() -> String {
    format!("https://github.com/apps/{APP_SLUG}/installations/new")
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            if i <= chunk.len() {
                out.push(ALPHABET[(n >> shift) as usize & 63] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_base64() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(
            base64(b"x-access-token:ghu_abc"),
            "eC1hY2Nlc3MtdG9rZW46Z2h1X2FiYw=="
        );
    }
}
