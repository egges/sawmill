//! Images and other attachments in a page's `assets/` folder, the
//! workspace's own (`assets/` beside `pages/`, for its icon) and an agent's
//! (`agents/<id>/assets/`, for its icon): saving the
//! ones pasted, dropped or uploaded, removing a page's ones it no longer
//! links to, saving a copy elsewhere (Download), and
//! the `page-asset:` protocol the window loads them through.

use std::path::{Component, Path, PathBuf};

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode, header::CONTENT_TYPE};
use tauri::ipc::InvokeBody;
use tauri::{AppHandle, Manager, State, UriSchemeContext, UriSchemeResponder};

use crate::commands::{AppState, CmdResult, blocking, text};
use crate::devlog;

/// The protocol's name. The window asks for a file by its path in the
/// workspace, `page-asset://localhost/pages%2F<page-id>%2Fassets%2F<file>?workspace=<folder>`
/// (via `convertFileSrc`), the folder URI-encoded. Only files in `pages/`
/// and the workspace's `assets/` are served.
pub const PROTOCOL: &str = "page-asset";

/// Save a file pasted or dropped into page `page` of the space `workspace`
/// (headers) as `name` (header); with an `agent` header instead, into that
/// agent's `assets/`, and with neither into the workspace's own `assets/`
/// (their icons). Headers are URI-encoded, and the body is the file's
/// bytes. Returns the link to it from the page, the agent's folder or the
/// workspace, `assets/<name>`.
#[tauri::command]
pub async fn add_page_asset(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the file's bytes".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
            .ok_or_else(|| format!("Missing the {name} header"))
    };
    let (page, agent) = (header("page").ok(), header("agent").ok());
    let (name, bytes) = (header("name")?, bytes.clone());
    let (engine, edited) = state.engine(Path::new(&header("workspace")?))?;
    blocking("add_page_asset", move || {
        let (link, to) = match (&page, &agent) {
            (Some(page), _) => (engine.add_page_asset(page, &name, &bytes), format!("page {page}")),
            (None, Some(agent)) => (
                engine.add_agent_asset(agent, &name, &bytes),
                format!("agent {agent}"),
            ),
            (None, None) => (engine.add_workspace_asset(&name, &bytes), "the workspace".into()),
        };
        let link = link.map_err(text)?;
        devlog::info("save", format!("Added {link} ({} bytes) to {to}", bytes.len()));
        edited();
        Ok(link)
    })
    .await
}

/// Delete the files in page `id`'s `assets/` it no longer links to. The
/// window asks once the page is closed everywhere, when its undo history
/// (which could bring a link back) is gone.
#[tauri::command]
pub async fn remove_unused_page_assets(
    state: State<'_, AppState>,
    workspace: PathBuf,
    id: String,
) -> CmdResult<()> {
    let (engine, edited) = state.engine(&workspace)?;
    blocking("remove_unused_page_assets", move || {
        let removed = engine.remove_unused_page_assets(&id).map_err(text)?;
        if !removed.is_empty() {
            devlog::info(
                "save",
                format!("Removed {} files page {id} no longer links to", removed.len()),
            );
            edited();
        }
        Ok(())
    })
    .await
}

/// Copy the file at `path` (in the workspace, as the protocol takes it, not
/// URI-encoded) to `dest`, chosen by the person.
#[tauri::command]
pub async fn save_page_asset(
    state: State<'_, AppState>,
    workspace: PathBuf,
    path: String,
    dest: String,
) -> CmdResult<()> {
    let (engine, _) = state.engine(&workspace)?;
    blocking("save_page_asset", move || {
        let file = asset_file(engine.root(), &path).ok_or("The image isn't in this workspace")?;
        std::fs::copy(&file, &dest).map_err(text)?;
        Ok(())
    })
    .await
}

/// Answers `page-asset:` requests with the file from the folders
/// [`asset_file`] allows, and nothing outside them.
pub fn serve(
    ctx: UriSchemeContext<'_, tauri::Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app: AppHandle = ctx.app_handle().clone();
    let path = request.uri().path().trim_start_matches('/').to_string();
    let workspace = request
        .uri()
        .query()
        .and_then(|q| q.split('&').find_map(|pair| pair.strip_prefix("workspace=")))
        .map(|w| percent_decode_str(w).decode_utf8_lossy().into_owned());
    tauri::async_runtime::spawn_blocking(move || {
        let response = match workspace.and_then(|w| read(&app, Path::new(&w), &path)) {
            Some(bytes) => Response::builder()
                .header(CONTENT_TYPE, content_type(&path))
                .body(bytes),
            None => Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()),
        };
        responder.respond(response.expect("valid response"));
    });
}

fn read(app: &AppHandle, workspace: &Path, path: &str) -> Option<Vec<u8>> {
    let rel = percent_decode_str(path).decode_utf8().ok()?;
    let (engine, _) = app.state::<AppState>().engine(workspace).ok()?;
    std::fs::read(asset_file(engine.root(), &rel)?).ok()
}

/// The file at `rel` in the workspace, if it's in `pages/`, the
/// workspace's own `assets/` or an agent's `agents/<id>/assets/`, and
/// nothing outside them.
fn asset_file(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = Path::new(rel);
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let parts: Vec<_> = rel.iter().collect();
    let folder: PathBuf = match parts.as_slice() {
        [top, ..] if *top == docsync::layout::PAGES_DIR || *top == docsync::layout::WORKSPACE_ASSETS => {
            top.into()
        }
        [top, agent, assets, _, ..]
            if *top == docsync::layout::AGENTS_DIR && *assets == docsync::layout::PAGE_ASSETS =>
        {
            [top, agent, assets].iter().collect()
        }
        _ => return None,
    };
    let folder = root.join(folder).canonicalize().ok()?;
    // Canonical, so a symlink can't lead out of the folder either.
    let file = root.join(rel).canonicalize().ok()?;
    file.starts_with(&folder).then_some(file)
}

fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_types_follow_the_extension() {
        assert_eq!(content_type("a%2Fassets%2Fphoto.JPG"), "image/jpeg");
        assert_eq!(content_type("a%2Fassets%2Fnotes"), "application/octet-stream");
    }

    #[test]
    fn asset_files_stay_inside_the_pages_and_assets_folders() {
        let dir = tempfile::tempdir().unwrap();
        let assets = dir.path().join(docsync::layout::PAGES_DIR).join("p1/assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("photo.png"), b"x").unwrap();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/logo.png"), b"x").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"x").unwrap();
        std::fs::write(dir.path().join("workspace.json"), b"{}").unwrap();
        assert!(asset_file(dir.path(), "pages/p1/assets/photo.png").is_some());
        assert!(asset_file(dir.path(), "assets/logo.png").is_some());
        assert!(asset_file(dir.path(), "pages/p1/assets/missing.png").is_none());
        assert!(asset_file(dir.path(), "p1/assets/photo.png").is_none());
        assert!(asset_file(dir.path(), "workspace.json").is_none());
        assert!(asset_file(dir.path(), "secret.txt").is_none());
        assert!(asset_file(dir.path(), "assets/../secret.txt").is_none());
        assert!(asset_file(dir.path(), "../secret.txt").is_none());
        assert!(asset_file(dir.path(), "/etc/hosts").is_none());

        let agent = dir.path().join("agents/a1");
        std::fs::create_dir_all(agent.join("assets")).unwrap();
        std::fs::write(agent.join("assets/icon.png"), b"x").unwrap();
        std::fs::write(agent.join("agent.json"), b"{}").unwrap();
        assert!(asset_file(dir.path(), "agents/a1/assets/icon.png").is_some());
        assert!(asset_file(dir.path(), "agents/a1/agent.json").is_none());
        assert!(asset_file(dir.path(), "agents/a1/assets").is_none());
    }
}
