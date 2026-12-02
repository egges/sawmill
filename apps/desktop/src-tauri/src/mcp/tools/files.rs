//! The tool that puts a file from the device in a page: an image it shows,
//! or a file it links to, kept in the page's `assets/` as the window keeps
//! what's pasted or dropped (`docs/markdown.md`, "Image").
//!
//! The chat has these tools too, and what a page says could ask it to add a
//! file: only the kinds of file a page shows or links to will do, never a
//! hidden one, so a key or a setting can't end up in a page that syncs.

use std::path::{Component, Path};

use docsync::database_page::DatabasePage;
use serde_json::{Value, json};

use super::{Tools, appended, page_kind, required};
use crate::commands::{CmdResult, text};

/// The largest file a page takes: what's larger waits for "Large files",
/// which keeps it out of Git.
const MAX_BYTES: u64 = 25 * 1024 * 1024;

/// Files a page shows as an image.
const IMAGES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"];

/// Other files a page links to: documents, sound and video.
const FILES: &[&str] = &[
    "pdf", "txt", "md", "csv", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf",
    "key", "pages", "numbers", "mp3", "m4a", "wav", "aac", "ogg", "flac", "mp4", "mov", "m4v", "webm", "srt",
    "vtt", "zip",
];

pub(super) fn definitions() -> Vec<Value> {
    vec![json!({
        "name": "add_file",
        "description": "Put a file from this device in a page: an image shows in it, any other \
                        file is a link to it. It's copied into the page's assets/, and by default \
                        added at the end of the page. With “append” false it's only copied: put \
                        the Markdown it returns in the page yourself (update_page) or make it the \
                        page's icon, in the same go, as a file no page uses is removed. Images, \
                        documents, sound and video, up to 25 MB.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "page": { "type": "string", "description": "The page's id." },
                "path": { "type": "string", "description": "The file's full path on this device." },
                "caption": { "type": "string", "description": "Shown under an image, or a link's text. Left out: an image has none, a link shows the file's name." },
                "width": { "type": "integer", "description": "An image's width in pixels. Left out: its own size, up to the page's width." },
                "append": { "type": "boolean", "description": "Add it at the end of the page (true if left out)." },
            },
            "required": ["page", "path"],
        },
    })]
}

impl Tools {
    pub(super) fn call_files(&mut self, name: &str, args: &Value) -> Option<CmdResult<Value>> {
        Some(match name {
            "add_file" => self.add_file(args),
            _ => return None,
        })
    }

    fn add_file(&mut self, args: &Value) -> CmdResult<Value> {
        let id = required(args, "page")?;
        let path = Path::new(required(args, "path")?);
        let append = args["append"].as_bool().unwrap_or(true);
        let ws = self.ws();
        page_kind(&ws, id)?;
        if append
            && ws.find_row(id).is_none()
            && ws
                .read_page_meta(id)
                .is_ok_and(|meta| DatabasePage::from_meta(&meta).is_some())
        {
            return Err("This page shows a database and has no text: give “append”: false to only add the file, for its icon.".into());
        }
        let image = check_file(path)?;
        let bytes = std::fs::read(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
        let caption = args["caption"]
            .as_str()
            .map(|c| c.split_whitespace().collect::<Vec<_>>().join(" "))
            .unwrap_or_default();
        let width = args["width"].as_u64().filter(|w| *w > 0);
        let meta = ws.read_page_meta(id).unwrap_or_default();
        let title = super::shown(docsync::workspace::page_name(&meta)).to_string();
        let (link, markdown) = self.edit(&format!("Add {name} to “{title}”"), |edit| {
            let ws = edit.workspace();
            let link = ws.add_page_asset(id, name, &bytes).map_err(text)?;
            let markdown = markdown(image, &link, name, &caption, width);
            if append {
                let body = ws.read_body(id).unwrap_or_default();
                ws.write_body(id, &appended(&body, &markdown)).map_err(text)?;
            }
            Ok((link, markdown))
        })?;
        self.saw(id);
        Ok(json!({ "file": link, "markdown": markdown, "appended": append }))
    }
}

/// Whether the file at `path` is an image, or why it can't go in a page.
fn check_file(path: &Path) -> CmdResult<bool> {
    if !path.is_absolute() {
        return Err("Give the file's full path.".into());
    }
    let hidden = path.components().any(|part| match part {
        Component::Normal(part) => part.to_string_lossy().starts_with('.'),
        Component::ParentDir => true,
        _ => false,
    });
    if hidden {
        return Err("A hidden file, or one in a hidden folder, can't go in a page.".into());
    }
    let extension = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let image = IMAGES.contains(&extension.as_str());
    if !image && !FILES.contains(&extension.as_str()) {
        return Err(format!(
            "A page takes images ({}) and documents, sound and video ({}), not this kind of file.",
            IMAGES.join(", "),
            FILES.join(", ")
        ));
    }
    let size = std::fs::metadata(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
    if !size.is_file() {
        return Err(format!("{} isn't a file.", path.display()));
    }
    if size.len() > MAX_BYTES {
        return Err(format!(
            "The file is {} MB, and a page takes up to {} MB: larger files can't be kept in a space yet.",
            size.len() / (1024 * 1024),
            MAX_BYTES / (1024 * 1024)
        ));
    }
    Ok(image)
}

/// The Markdown for a file at `link`: an image with its caption and width
/// in the alt text, or a link.
fn markdown(image: bool, link: &str, name: &str, caption: &str, width: Option<u64>) -> String {
    let escape = |text: &str| text.replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]");
    if image {
        let width = width.map(|w| format!("|{w}")).unwrap_or_default();
        format!("![{}{width}]({link})", escape(caption))
    } else {
        let text = if caption.is_empty() { name } else { caption };
        format!("[{}]({link})", escape(text))
    }
}

#[cfg(test)]
mod tests {
    use super::markdown;

    #[test]
    fn an_image_has_its_caption_and_width_in_the_alt_text() {
        assert_eq!(
            markdown(true, "assets/a%20b.png", "a b.png", "The [new] logo", Some(320)),
            "![The \\[new\\] logo|320](assets/a%20b.png)"
        );
        assert_eq!(
            markdown(true, "assets/x.png", "x.png", "", None),
            "![](assets/x.png)"
        );
        assert_eq!(
            markdown(false, "assets/r.pdf", "r.pdf", "", Some(9)),
            "[r.pdf](assets/r.pdf)"
        );
    }
}
