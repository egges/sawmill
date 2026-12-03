# Markdown in Sawmill

Every page is a plain Markdown file (`pages/<page-id>/page.md`), so it can be
read and edited by people, other editors, GitHub and AI agents. This document
says exactly how each block is written, what Sawmill reads, and what it
changes when it saves a page.

It's for users who edit pages outside Sawmill (by hand, in Obsidian, or
with an agent) and for developers working on the editor
(`packages/editor`).

## Principles

1. **Standard first.** Everything CommonMark or GitHub Flavored Markdown
   (GFM) can say is written that way.
2. **Where Markdown has no syntax, use what GitHub renders.** Callouts are
   GitHub's blockquote alerts and toggles are HTML `<details>`, so both
   still look right on GitHub.
3. **Where GitHub can't render it either, hide it.** Things that only
   matter to Sawmill (table column widths, sync conflicts) are HTML
   comments, which every Markdown tool skips.
4. **Nothing is lost.** Sawmill refuses to save a page if the Markdown,
   read back, would show less than the editor does. Things it can't edit
   (raw HTML, footnotes, front matter) are kept as they are.
5. **Small diffs.** Opening a page never rewrites it. The first edit
   rewrites the page once in the house style (below); after that, editing
   a line changes only that line.

## The page file

```text
pages/<page-id>/meta.json   name, parent, position, properties (not in page.md)
pages/<page-id>/page.md     the page body, this document's subject
pages/<page-id>/assets/     images and files the page uses
```

Metadata lives in `meta.json`, never in YAML front matter. Front matter
written by another tool moves into `meta.json` when the page is opened;
anything left (front matter that isn't a YAML mapping) is kept unchanged at
the top. A page always ends in exactly one newline.

## Blocks

Each block below lists what Sawmill **writes**, and what else it **reads**
as the same block (rewritten to the written form on the first save).

### Text

A paragraph. Soft-wrapped lines are kept as they are; a hard line break
(Shift-Enter) is written as a backslash at the end of the line:

```markdown
First line\
second line of the same paragraph.
```

Reads: two trailing spaces as a hard break. Empty paragraphs (pressing Enter
twice) aren't stored: Markdown has no way to write them.

### Headings

```markdown
# Heading 1
## Heading 2
### Heading 3
```

The menus offer levels 1–3; levels 4–6 are read and written too.
Reads: setext headings (`Title` underlined with `===` or `---`), written as
`#` headings.

### Bulleted, numbered and to-do lists

```markdown
- Bullet
  - Nested bullet
1. Numbered
2. Numbered
- [ ] To-do
- [x] Done
```

- Bullets are `-`. Reads `*` and `+`.
- Numbers are `1.`. Reads `1)`. A numbered list that starts again (its first
  number isn't 1, or it directly follows another numbered list) keeps its
  number; when it directly follows another numbered list it's written with
  `)` instead of `.` (`5) five`), since otherwise Markdown would read the
  two as one list.
- To-dos are GFM task items. Reads `[X]`, written `[x]`.
- Blocks nested in an item are indented under it. Any block can be nested
  in an item: text, other items, quotes, callouts, toggles, code, tables.
- A list whose items are separated by blank lines stays that way ("loose");
  otherwise items follow each other directly.
- An empty item is written as `- <br />`: a bare `-` could read as a heading
  underline, and `- [ ]` alone as text.

In the editor every item is a block of its own (as in Notion); a run of
items side by side is what makes a list.

### Quote

```markdown
> A quote, which can hold
> more than one paragraph and other blocks.
```

A quote whose first line is a callout marker (`[!TYPE]`) is a callout, not a
quote.

### Callout

A framed block with an icon and a colour, holding text and other blocks. It's
written as a GitHub blockquote alert, which GitHub and Obsidian both render:

```markdown
> [!NOTE]
> Footage for this episode lives on the external drive.
>
> - Any blocks can follow.
```

- **Types.** `NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION` each have a
  fixed icon and colour; the menu on the icon picks one of them. The type
  is matched in any case (Obsidian writes `[!tip]`) and kept as written.
- **Other types** are the callout's own icon, on grey: an emoji (`> [!💡]`,
  as Notion's emoji callouts are imported) or one of the app's icons
  (`> [!fluent:<name>]`). The menu on the icon picks one with the page icon
  picker ("Emoji or icon…"); "Remove" there makes it a `NOTE` again.
  GitHub shows such a callout as a quote starting with its marker.
- **The marker** is `[!TYPE]` alone on the first line of the quote. A
  paragraph goes directly on the next line; any other first block (a
  heading, a table, a list) gets a `>` blank line before it.
- An empty callout is kept, as just its marker line.
- Callouts can be nested in list items, toggles, quotes and other callouts.

Not yet: Obsidian's titles and folding after the marker (`> [!faq]- Title`).
Such a quote stays a quote; see "Known gaps".

### Toggle

A line with an arrow, and blocks folded under it. The line is text (a toggle
list) or a heading (toggle heading 1–3). It's written as HTML `<details>`, so
it folds on GitHub too:

```markdown
<details>
<summary>Agent steps</summary>

Read 14 emails, drafted 3 replies.

</details>
```

```markdown
<details>
<summary><h2>Agent steps</h2></summary>

Read 14 emails, drafted 3 replies.

</details>
```

- **The blank lines matter.** HTML in Markdown runs until a blank line, so
  the content between `<summary>` and `</details>` is only Markdown after
  one. Without them, the whole thing stays raw HTML.
- **The line is HTML.** Inside `<summary>`, formatting is HTML too:
  `<strong>`, `<em>`, `<del>`, `<code>`, `<a href="…">`, `<br>` and
  `<img>`. Markdown there (`**bold**`) is shown as typed, as on GitHub.
  `&`, `<` and `>` are written as `&amp;`, `&lt;` and `&gt;`.
- **Open or closed is not saved.** It's remembered per device. `<details open>`
  is read, but written as `<details>`.
- A `<summary>` holding other blocks (a paragraph, a list, two headings)
  can't be a toggle's line, and stays raw HTML.

### Code block

````markdown
```python
print("hello")
```
````

The language is the fence's info string; Sawmill detects one when a block
has none and it isn't chosen by hand. Reads `~~~` fences and indented code,
both written as ```` ``` ```` fences.

### Divider

```markdown
---
```

Reads `***` and `___`. One exception: when a page starts with a divider and
another `---` follows later, the first is written as `***`, since otherwise
everything between the two would read as front matter.

### Table

A GFM table. Columns are aligned with `:-`, `-:` and `:-:`; cells are not
padded to line up, so editing one cell changes one line:

```markdown
| Shot | Lens | Notes |
| - | -: | :-: |
| Wide | 24mm | Golden hour |
```

A table always has a header row and at least one row under it.

**Column widths** have no place in GFM, so a table whose columns were sized
gets an HTML comment, written on the line above it with a blank line between:

```markdown
<!-- table-widths: 160px 240px 120px -->

| Shot | Lens | Notes |
| - | - | - |
| Wide | 24mm | Golden hour |
```

| Comment | Meaning |
| - | - |
| (none) | The table follows its content (the default). |
| `<!-- table-widths: 160px 240px 120px -->` | Fixed column widths. |
| `<!-- table-widths: 30% 45% 25% -->` | As wide as the page, in these shares. |
| `<!-- table-widths: full -->` | As wide as the page, shared by content. |

All widths in one comment use the same unit. A comment that doesn't parse,
or isn't directly above a table, is kept as an ordinary HTML comment.

### Image

```markdown
![](assets/storyboard.png)
```

Standard Markdown images. Images pasted, dropped or chosen with "Image" in
the slash menu are saved in the page's `assets/` folder and each goes in a
paragraph of its own; an image alone on its line is moved like a block.
Images can also sit inside text. Titles (`![alt](src "title")`) are kept.

A file in `assets/` that no page links to any more (its own text or icon,
or another page's `../<page-id>/assets/<file>`) is deleted once the page is
closed everywhere, when its undo history can no longer bring the link back.
Git still has it. Conflict copies stay.

**Caption and width** live in the alt text, the width (in pixels) after a
`|`, as Obsidian writes it:

```markdown
![Storyboard for scene 2|320](assets/storyboard.png)
```

- The alt text is the caption, shown under the image (as Pandoc shows it);
  it's also what screen readers read.
- `|320` is the width, set by dragging the bar at the image's right edge;
  the height follows. `|320x200` is read as width 320 (the proportions
  stay the image's own). Without one the image is as large as it is, up to
  the page's width. Alt text that happens to end in `|` and digits is read
  as a width.
- **A crop** is a [media fragment](https://www.w3.org/TR/media-frags/)
  on the link, the part shown in percent of the image (left, top, width,
  height): `![](assets/photo.png#xywh=percent:10,0,80,100)`. The file
  stays whole, so cropping again can show more of it. Other tools ignore
  the fragment and show the whole image; Download saves the whole file.
  A round crop adds `&shape=circle` (Sawmill's own; media fragments skip
  names they don't know), written `\&` as Markdown escapes it:
  `![](assets/photo.png#xywh=percent:25,0,50,100\&shape=circle)`.

### Sync conflict

When two devices change the same lines, sync keeps both versions between
HTML comments, so the page stays valid Markdown and other tools just show
both versions. The editor draws them as one block with buttons to keep a
version:

```markdown
<!-- sync-conflict:start -->
<!-- sync-conflict:version person="Anna Smith" person-id="5e6d7f803f9a1c2b" device="Laptop" device-id="3f9a1c2b" -->
Anna's version.
<!-- sync-conflict:version device="Desktop" device-id="7c01e5aa" -->
The other version.
<!-- sync-conflict:end -->
```

Sawmill writes these, never people. The rules are in
[sync-design.md](sync-design.md).

## Inline formatting

| Formatting | Written | Also read |
| - | - | - |
| Bold | `**bold**` | `__bold__` (kept as written) |
| Italic | `*italic*` | `_italic_` (kept as written) |
| Strikethrough | `~~struck~~` | `~struck~` |
| Code | `` `code` `` | |
| Link | `[text](https://example.com)` | `<https://example.com>`; reference links (below) |
| Link to a page | `[Title](../<page-id>/page.md)` | any relative path containing a page's id |

Inside a toggle's line the same formatting is HTML (see Toggle).

### Colour

Text can have a colour, or a coloured background, as in Notion. It's
written as a `<span>` with the colour's name, as Notion writes it, so other
apps show the text without the colour:

```markdown
The shoot is <span color="red">on Friday</span>, <span color="yellow_bg">not Thursday</span>.
```

- **Names.** `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`,
  `pink` and `red` colour the text; with `_bg` (`red_bg`) they colour its
  background instead. The colours themselves are the app's, for light and
  dark mode.
- **Both at once.** Text can have a colour and a background: two spans, the
  text colour outside, `<span color="red"><span color="yellow_bg">…</span></span>`.
  The toolbar and the block's menu pick each on its own (Text colour, Background).
- **A whole block** (from the block's menu) is the same: a span around all
  of its text, its own line for a list item or a toggle. Code keeps its own
  colours.
- Other formatting goes inside or around the span:
  `<span color="blue">**bold** blue</span>`. Inside a toggle's line it's the
  same `<span>`.
- A span with another colour (`color="teal"`), other attributes, or an end
  inside other formatting is kept as raw HTML.

## Kept as written, not edited

These are preserved exactly, and shown as text (or HTML) in the editor:

- Raw HTML blocks and inline HTML (`<div align="center">`, `<u>`, `<mark>`).
- Footnotes (`[^1]` and `[^1]: …`).
- Math (`$x$`, `$$ … $$`), Obsidian highlights (`==text==`) and wiki links
  (`[[Page]]`): stored as plain text, not drawn as math, a highlight or a
  link.
- Front matter that couldn't move to `meta.json`.

## What the first save changes

Opening a page never changes it. The first edit rewrites it once in the
house style, which can change lines nobody touched:

| Before | After |
| - | - |
| `*`, `+` bullets | `-` |
| `1)` numbers | `1.` |
| `[X]` | `[x]` |
| `***`, `___` dividers | `---` |
| Setext headings | `#` headings |
| `~~~` and indented code | ```` ``` ```` fences |
| Two trailing spaces (hard break) | `\` |
| `~struck~` | `~~struck~~` |
| `<details open>` | `<details>` |
| Padded table cells | unpadded, `\| - \|` delimiter row |
| Reference links `[a][r]` + `[r]: url` | inline links `[a](url)`, definitions dropped |
| Empty lines between blocks (more than one) | one blank line |
| Trailing spaces at the end of a block | removed |

## Compatibility

How Sawmill's blocks look elsewhere. "Plain" is any CommonMark renderer
without extensions.

| Block | GitHub | Obsidian | Plain |
| - | - | - | - |
| Lists, to-dos, tables, strikethrough | ✓ | ✓ | to-dos, tables and strikethrough show as text |
| Callout, five types | ✓ | ✓ | a quote starting with `[!NOTE]` |
| Callout, other type (`[!💡]`) | a quote starting with `[!💡]` | ✓ (default style) | a quote |
| Coloured text | text, no colour | text, no colour | text, no colour |
| Toggle | ✓ folds | folds; content may show unformatted (Obsidian doesn't render Markdown inside HTML) | depends on HTML support |
| Table widths | hidden, table shows | hidden, table shows | hidden |
| Sync conflict | both versions show | both versions show | both versions show |
| Page links `../<id>/page.md` | ✓ (links to the file) | ✓ | ✓ |
| Image caption, width and crop (`![Caption\|320](…#xywh=…)`) | whole image at full size, no caption | ✓ width; whole image, no caption | whole image at full size, no caption |

Coming the other way: pages written by Obsidian keep their callouts,
highlights, wiki links and math, with the gaps below. Notion's exported
callouts (`<aside>` blocks) become callouts on import.

## Known gaps

- Obsidian callouts with a title or a fold sign (`> [!faq]- Title`) stay
  quotes, and the first save escapes the marker (`\[!faq]`), so Obsidian no
  longer shows a callout (#66).
- An escaped marker (`> \[!NOTE]`, a quote that only looks like a callout)
  is read as a callout, and the escape is lost on save (#69).
- No way yet to pick an emoji callout type in the editor (on the roadmap).
- Typing `[[` links to a page with a Markdown link (`[Title](../<id>/page.md)`),
  not a wiki link: a `[[Page]]` written elsewhere stays text.

## For developers

| Block | Where it's read and written |
| - | - |
| House style, front matter, empty paragraphs | `packages/editor/src/markdown.ts` |
| Lists, to-dos | `packages/editor/src/lists.ts` |
| Callouts | `packages/editor/src/callouts.ts` |
| Colours | `packages/editor/src/colors.ts` |
| Toggles | `packages/editor/src/toggles.ts` |
| Table widths | `packages/editor/src/tableView.ts`, `tables.ts` |
| Code blocks | `packages/editor/src/code/` |
| Images | `packages/editor/src/images.ts` |
| Conflict blocks | `packages/editor/src/conflicts.ts`; written by `crates/docsync` (`text_merge.rs`) |
| Front matter → `meta.json`, Notion import | `crates/docsync/src/import.rs`, `import/callouts.rs` |
| Page links | `apps/desktop/src/links.ts` (opening), `packages/editor/src/pageLinks.ts` (`[[`), `crates/docsync/src/links.rs` (renames, backlinks), `apps/desktop/src/Backlinks.tsx` ("Linked from") |
| Paragraphs, headings, quotes, dividers, tables, inline marks | Milkdown's CommonMark and GFM presets (`editor.ts`) |

The example pages in `packages/editor/test/pages/` and their first-save
output in `__formatted__/` are the reviewed reference for everything above;
when this document and those snapshots disagree, fix one of them. When
adding a block, follow the principles at the top and add a section here.

An AI agent writing a page through the MCP server gets a few lines of these
rules when it connects: the ones it would otherwise get wrong (`instructions`
in `apps/desktop/src-tauri/src/mcp.rs`). Keep those in step with this
document.
