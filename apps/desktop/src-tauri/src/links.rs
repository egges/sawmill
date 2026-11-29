//! Links between pages, read from their text. A link to a page is a
//! relative address with the page's id as one of its parts,
//! `[Title](../<id>/page.md)`: what `links.ts` opens in the window.
//!
//! A plain scan of every page, like the search, until the link index on the
//! roadmap replaces it.

use docsync::Workspace;

/// A page that links to another, with the first line that does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backlink {
    pub page: String,
    pub line: String,
}

/// The pages whose text links to page `id`, in page-id order.
pub fn backlinks(ws: &Workspace, id: &str) -> docsync::Result<Vec<Backlink>> {
    let mut found = Vec::new();
    for page in ws.list_pages()? {
        if page == id {
            continue;
        }
        let Ok(body) = ws.read_body(&page) else { continue };
        if let Some(line) = body.lines().find(|line| links_to(line, id)) {
            found.push(Backlink {
                page,
                line: line.trim().to_string(),
            });
        }
    }
    Ok(found)
}

/// Whether a line of Markdown holds a link to page `id`.
fn links_to(line: &str, id: &str) -> bool {
    line.match_indices("](").any(|(at, _)| {
        let rest = &line[at + 2..];
        let address = rest.split(')').next().unwrap_or(rest).trim();
        // "<address>" and "address "title"" are addresses too.
        let address = address.trim_start_matches('<');
        let address = address.split(['>', ' ']).next().unwrap_or(address);
        let path = address.split(['?', '#']).next().unwrap_or(address);
        !has_scheme(path) && path.split('/').any(|part| part == id)
    })
}

/// "https:", "mailto:", …: an address somewhere else, not a page here.
fn has_scheme(address: &str) -> bool {
    let name = address.split(':').next().unwrap_or_default();
    name.len() < address.len()
        && name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_links_to_a_page_by_its_id() {
        for line in [
            "See [the plan](../abc123/page.md) for more.",
            "- [x] done in [Plan](../abc123/page.md#goals) and [Other](../zzz/page.md)",
            "[Plan](<../abc123/page.md>)",
            "[Plan](../abc123/page.md \"The plan\")",
            "[Plan](pages/abc123/page.md)",
        ] {
            assert!(links_to(line, "abc123"), "{line}");
        }
        for line in [
            "Just the id abc123 in the text.",
            "[Elsewhere](https://example.com/abc123/page.md)",
            "[Other](../abc1234/page.md)",
            "[abc123](../zzz/page.md)",
        ] {
            assert!(!links_to(line, "abc123"), "{line}");
        }
    }

    #[test]
    fn lists_the_pages_that_link_to_a_page() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let plan = ws.create_page("Plan", None).unwrap();
        let notes = ws.create_page("Notes", None).unwrap();
        ws.create_page("Unrelated", None).unwrap();
        ws.write_body(&plan, &format!("Itself: [Plan](../{plan}/page.md)\n"))
            .unwrap();
        ws.write_body(
            &notes,
            &format!("Intro\n\n  As agreed in [Plan](../{plan}/page.md).\n"),
        )
        .unwrap();

        let found = backlinks(&ws, &plan).unwrap();
        assert_eq!(
            found,
            [Backlink {
                page: notes,
                line: format!("As agreed in [Plan](../{plan}/page.md).")
            }]
        );
    }
}
