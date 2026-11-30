//! Debug builds keep the sign-in in a file instead of the keychain (see
//! [`super::init`]).

use std::io::Write;
use std::path::Path;

use super::account::Account;
use crate::devlog;

pub(super) fn dev_file_load(file: &Path) -> Option<Account> {
    let json = std::fs::read_to_string(file).ok()?;
    serde_json::from_str(&json)
        .map_err(|e| devlog::warn("github", format!("Ignoring an unreadable sign-in: {e}")))
        .ok()
}

pub(super) fn dev_file_save(file: &Path, account: &Account) {
    let json = serde_json::to_string(account).expect("serializable");
    let written = (|| {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(file)?.write_all(json.as_bytes())
    })();
    if let Err(e) = written {
        devlog::error(
            "github",
            format!("Couldn't save the sign-in in {}: {e}", file.display()),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::account::{GitHubUser, Tokens};

    #[test]
    fn debug_builds_keep_the_sign_in_in_a_private_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config").join("dev-sign-in.json");
        let account = Account {
            user: GitHubUser {
                id: 42,
                login: "ada".into(),
                name: Some("Ada".into()),
                avatar_url: String::new(),
            },
            tokens: Tokens {
                access_token: "t".into(),
                expires_at: Some(1),
                refresh_token: Some("r".into()),
                refresh_expires_at: None,
            },
        };
        assert!(dev_file_load(&file).is_none());
        dev_file_save(&file, &account);
        let read = dev_file_load(&file).unwrap();
        assert_eq!((read.user, read.tokens), (account.user, account.tokens));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }
}
