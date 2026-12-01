//! This device and this copy of a workspace: its settings in
//! `.docsync/app.json`, its install id and its name.

use std::fs;
use std::path::{Path, PathBuf};

use docsync::SyncConfig;
use docsync::layout::{self, DEVICE_DIR};
use serde::{Deserialize, Serialize};

/// Per-device settings, in `.docsync/app.json` (never synced).
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub(super) struct DeviceSettings {
    pub(super) remote: Option<String>,
    /// Names this device's ref in a folder remote. Made when first needed;
    /// a copy made by joining again gets a new one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) device_id: Option<String>,
    /// Which copy `device_id` was made for: this app install and the
    /// workspace's folder (see `copy_key`). A workspace folder that was
    /// copied, to another device or next to itself, or restored from a
    /// backup, takes `app.json` along; it then gets an id of its own, since
    /// two copies writing one ref would overwrite each other.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) device_id_for: Option<String>,
    /// The last "kept_in" in `workspace.json` this copy acted on: written
    /// when it moved the workspace, or followed when another device did.
    /// A different one means the workspace moved since.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) followed: Option<String>,
}

static INSTALL_ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Read this app install's random id from `config_dir`, making it on first
/// run. It's never synced or copied with a workspace.
pub fn init_install_id(config_dir: &Path) {
    let file = config_dir.join("install-id");
    let id = fs::read_to_string(&file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let id = crate::util::random_hex(8);
            let _ = fs::create_dir_all(config_dir).and_then(|()| fs::write(&file, &id));
            id
        });
    let _ = INSTALL_ID.set(id);
}

/// This app install's id; "tests" in tests, which don't make one.
pub(super) fn install_id() -> &'static str {
    INSTALL_ID.get().map(String::as_str).unwrap_or("tests")
}

/// The settings every workspace opens with on this device.
pub(crate) fn sync_config() -> SyncConfig {
    let mut config = SyncConfig::new(device_name());
    // The install's id, so two devices with the same name are still told
    // apart, and a renamed one is still known.
    config.device_id = Some(install_id().to_string());
    config
}

/// This copy of a workspace: the app install plus its folder.
pub(super) fn copy_key(root: &Path) -> String {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let install = install_id();
    format!("{install} {}", root.display())
}

/// Readable in the folder remote, unique per copy: "arjans-macbook-pro-3f9a1c".
pub(super) fn new_device_id() -> String {
    format!("{}-{}", layout::slug(&device_name()), crate::util::random_hex(3))
}

pub(super) fn device_settings_path(root: &Path) -> PathBuf {
    root.join(DEVICE_DIR).join("app.json")
}

pub(super) fn load_device_settings(root: &Path) -> DeviceSettings {
    fs::read(device_settings_path(root))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub(super) fn save_device_settings(root: &Path, settings: &DeviceSettings) -> Result<(), String> {
    let path = device_settings_path(root);
    fs::create_dir_all(path.parent().expect("has a parent"))
        .and_then(|()| fs::write(&path, serde_json::to_vec_pretty(settings).expect("serializable")))
        .map_err(|e| format!("can't save {}: {e}", path.display()))
}

/// The name the user gave this device in Settings, if any. For every
/// workspace on this device; kept in the app's `settings.json`.
static DEVICE_NAME: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Call this device `name` from now on, in every workspace, or go back to
/// the computer's own name with an empty one (or with that very name, so a
/// later change to the computer's name is followed). Returns what to keep
/// in the settings. An open workspace needs [`Session::device_renamed`].
pub fn set_device_name(name: Option<&str>) -> Option<String> {
    let name = name
        .map(crate::person::clean_name)
        .filter(|name| !name.is_empty() && *name != computer_name());
    *DEVICE_NAME.lock().unwrap() = name.clone();
    name
}

/// This device's name, shown with the person's in conflict blocks and
/// recorded in every commit: the one chosen in Settings, or else the
/// computer's, e.g. "Arjans-MacBook-Pro".
pub fn device_name() -> String {
    DEVICE_NAME.lock().unwrap().clone().unwrap_or_else(computer_name)
}

pub(super) fn computer_name() -> String {
    let host = gethostname::gethostname().to_string_lossy().into_owned();
    let host = host.strip_suffix(".local").unwrap_or(&host).trim();
    if host.is_empty() {
        "This device".into()
    } else {
        host.to_string()
    }
}
