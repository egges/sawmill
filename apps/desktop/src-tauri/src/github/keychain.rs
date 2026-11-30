//! Keeping the sign-in in the system keychain (or, in debug builds, in a
//! file: see [`super::init`]).

use std::path::PathBuf;
use std::sync::OnceLock;

use super::account::Account;
use super::dev_file::{dev_file_load, dev_file_save};
use crate::devlog;

/// The keychain item's account name; the service is the app identifier.
const KEYCHAIN_ACCOUNT: &str = "github";

/// The keychain service: the app identifier, set at startup.
pub(super) static SERVICE: OnceLock<String> = OnceLock::new();
/// Debug builds keep the sign-in in this file instead of the keychain.
pub(super) static DEV_FILE: OnceLock<PathBuf> = OnceLock::new();

fn keychain_entry() -> Option<keyring::Entry> {
    let service = SERVICE.get()?;
    keyring::Entry::new(service, KEYCHAIN_ACCOUNT)
        .map_err(|e| devlog::warn("github", format!("No keychain: {e}")))
        .ok()
}

pub(super) fn keychain_load() -> Option<Account> {
    if let Some(file) = DEV_FILE.get() {
        return dev_file_load(file);
    }
    match keychain_entry()?.get_password() {
        Ok(json) => serde_json::from_str(&json)
            .map_err(|e| devlog::warn("github", format!("Ignoring an unreadable sign-in: {e}")))
            .ok(),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            devlog::warn(
                "github",
                format!("Couldn't read the sign-in from the keychain: {e}"),
            );
            None
        }
    }
}

pub(super) fn keychain_save(account: &Account) {
    if let Some(file) = DEV_FILE.get() {
        return dev_file_save(file, account);
    }
    let Some(entry) = keychain_entry() else { return };
    let json = serde_json::to_string(account).expect("serializable");
    if let Err(e) = entry.set_password(&json) {
        devlog::error(
            "github",
            format!("Couldn't save the sign-in in the keychain: {e}"),
        );
    }
}

pub(super) fn keychain_delete() {
    if let Some(file) = DEV_FILE.get() {
        if let Err(e) = std::fs::remove_file(file)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            devlog::warn("github", format!("Couldn't remove {}: {e}", file.display()));
        }
        return;
    }
    let Some(entry) = keychain_entry() else { return };
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(e) => devlog::warn(
            "github",
            format!("Couldn't remove the sign-in from the keychain: {e}"),
        ),
    }
}
