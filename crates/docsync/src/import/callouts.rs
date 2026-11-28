//! Notion exports a callout as an `<aside>` block, its icon first:
//!
//! ```text
//! <aside>
//! 💡 Footage lives on the external drive.
//!
//! </aside>
//! ```
//!
//! Each becomes a callout as the editor writes them, a blockquote alert
//! with the icon for its type (`NOTE` when it has none):
//!
//! ```text
//! > [!💡]
//! > Footage lives on the external drive.
//! ```

use super::Fences;

/// The page with each `<aside>` block (outside code blocks) turned into a callout.
pub(super) fn from_asides(text: &str) -> String {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut out = String::with_capacity(text.len());
    let mut fences = Fences::default();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        if fences.code(line) || line.trim() != "<aside>" {
            out.push_str(line);
            continue;
        }
        let Some(len) = lines[i..].iter().position(|l| l.trim() == "</aside>") else {
            out.push_str(line);
            continue;
        };
        let indent = &line[..line.len() - line.trim_start().len()];
        out.push_str(&callout(indent, &lines[i..i + len]));
        i += len + 1;
    }
    out
}

/// The lines inside an `<aside>` (indented by `indent`) as a callout.
fn callout(indent: &str, inner: &[&str]) -> String {
    let mut lines: Vec<String> = inner
        .iter()
        .map(|l| {
            let l = l.trim_end_matches(['\n', '\r']);
            l.strip_prefix(indent).unwrap_or(l).to_string()
        })
        .collect();
    trim_blank(&mut lines);
    let mut kind = "NOTE".to_string();
    if let Some(first) = lines.first_mut() {
        let (word, rest) = first.split_once(char::is_whitespace).unwrap_or((first, ""));
        if is_icon(word) {
            kind = word.to_string();
            *first = rest.trim_start().to_string();
            trim_blank(&mut lines);
        }
    }
    let mut out = format!("{indent}> [!{kind}]\n");
    for line in lines {
        if line.trim().is_empty() {
            out.push_str(&format!("{indent}>\n"));
        } else {
            out.push_str(&format!("{indent}> {line}\n"));
        }
    }
    out
}

fn trim_blank(lines: &mut Vec<String>) {
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
}

/// An emoji: no letters or digits, and not plain ASCII (which would be text).
fn is_icon(word: &str) -> bool {
    !word.is_empty() && !word.is_ascii() && !word.chars().any(char::is_alphanumeric)
}

#[cfg(test)]
mod tests {
    use super::from_asides;

    #[test]
    fn an_aside_becomes_a_callout_with_its_icon() {
        assert_eq!(
            from_asides(
                "Before.\n\n<aside>\n💡 Footage lives on the **external** drive.\n\n</aside>\n\nAfter.\n"
            ),
            "Before.\n\n> [!💡]\n> Footage lives on the **external** drive.\n\nAfter.\n"
        );
    }

    #[test]
    fn the_icon_can_be_on_its_own_line_and_the_text_can_be_several_blocks() {
        assert_eq!(
            from_asides("<aside>\n⚠️\n\nOne.\n\n- two\n</aside>\n"),
            "> [!⚠️]\n> One.\n>\n> - two\n"
        );
    }

    #[test]
    fn without_an_icon_it_is_a_note() {
        assert_eq!(
            from_asides("<aside>\nPlain text.\n</aside>\n"),
            "> [!NOTE]\n> Plain text.\n"
        );
        assert_eq!(from_asides("<aside>\n</aside>\n"), "> [!NOTE]\n");
    }

    #[test]
    fn indented_asides_stay_indented() {
        assert_eq!(
            from_asides("- item\n\n  <aside>\n  🎬 Film it.\n  </aside>\n"),
            "- item\n\n  > [!🎬]\n  > Film it.\n"
        );
    }

    #[test]
    fn asides_in_code_and_unclosed_ones_are_left_alone() {
        let code = "```html\n<aside>\n💡 Not a callout.\n</aside>\n```\n";
        assert_eq!(from_asides(code), code);
        let open = "<aside>\n💡 Never closed.\n";
        assert_eq!(from_asides(open), open);
    }
}
