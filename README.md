<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/sawmill-logo-dark.svg">
    <img src="brand/logo/sawmill-logo-light.svg" height="56" alt="Sawmill">
  </picture>
</h1>

A free, open-source workspace for humans and AI agents. Your pages and
databases are plain files in a git repository you own, and the AI you
already use can read and change them alongside you.

> **Work in progress.** Sawmill is early and changes quickly. It is usable,
> but expect rough edges, missing features and breaking changes, and keep
> your workspaces synced to a git remote so nothing lives only on one
> machine.

## Install

macOS on Apple Silicon only, for now. Paste this in Terminal:

```sh
curl -fsSL https://sawmill.so/install | sh
```

It downloads the latest release, puts Sawmill in Applications and opens
it. Run it again any time to reinstall.

Or install it by hand:

1. Download
   [Sawmill_aarch64.dmg](https://github.com/sawmillhq/sawmill/releases/latest/download/Sawmill_aarch64.dmg)
   from the latest release.
2. Open it and drag **Sawmill** to Applications.
3. Open Sawmill. The first time, macOS blocks it, because the app isn't
   notarized by Apple yet. Go to **System Settings › Privacy & Security**,
   scroll down to the message about Sawmill and click **Open Anyway**.
   This is needed only once.

After that, Sawmill updates itself: it downloads new versions in the
background, and a "Restart to update" button appears at the bottom of the
sidebar when one is ready.

If something goes wrong, the log is in Settings › About › Log file.

## What you can do today

- **Write pages** in an editor that feels like Notion: headings, lists,
  to-dos, tables, code, images, callouts and toggles, with blocks you drag
  around, links between pages and search (⌘K). Every page is a Markdown
  file.
- **Keep databases** with table and board views, where each row is a page
  with its own properties.
- **Sync between devices** through a private GitHub repository (one click
  to sign in) or any other git remote. Edits made at the same time are
  merged for you, so you never see git; when two people changed the same
  place, the page shows both versions and you pick one.
- **Ask an AI about your workspace.** Connect Claude in Settings › AI (it
  uses your own [Claude Code](https://claude.com/claude-code) and account;
  Sawmill ships no AI of its own). Then open the chat with ⌘L and ask about
  what's in your pages, or have it write a page, build a database or fill
  in rows. Its changes go straight into the pages, in its own name, like an
  edit from another device, and the chat lists every page it touched. A
  page it deletes goes to the Trash, as yours do, and it can restore what's
  there when you ask.
- **Rewrite selected text with AI**: improve it, fix spelling and grammar,
  shorten, lengthen, change the tone, or give an instruction of your own.
  The result shows in place as a suggestion to accept or discard.
- **Use your workspace from any AI agent.** The app is also an MCP server,
  so Claude Code, or any other agent that speaks MCP, can read and change
  your pages and databases with the same care as the app:
  `claude mcp add sawmill -- /Applications/Sawmill.app/Contents/MacOS/sawmill mcp`.

How each of these works is in the
[desktop app's README](apps/desktop/README.md).

## Building it

Sawmill is three parts:

- **`docsync`** (`crates/docsync`), the sync engine. It keeps a workspace in
  sync through any git remote and resolves every conflict automatically.
  Design, conflict rules and the guarantees the tests check:
  [docs/sync-design.md](docs/sync-design.md). Run the tests with
  `cargo test`, or a longer randomized soak test with
  `DOCSYNC_SIM_SEEDS=300 DOCSYNC_SIM_STEPS=150 cargo test --release --test simulation`.
- **The page editor** (`packages/editor`): Milkdown, set up so saving a page
  only changes the lines someone edited. See
  [packages/editor/README.md](packages/editor/README.md); try it with
  `cd packages/editor && npm install && npm run dev`. How every block is
  written in Markdown: [docs/markdown.md](docs/markdown.md).
- **The desktop app** (`apps/desktop`): Tauri 2 + React, with the AI chat,
  the writing commands and the MCP server. See
  [apps/desktop/README.md](apps/desktop/README.md); run it with
  `cd apps/desktop && npm install && npm run tauri dev`.

Requires Rust 1.89+ and git 2.43+ (Rust 1.94+ and Node 24+ for the app and
the editor). The desktop app ships with its own git.

Want to help? Bug fixes are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md) first.

## Next

The plan, in order, with what is done: [docs/roadmap.md](docs/roadmap.md).
Bugs, features and chores are tracked in
[GitHub issues](https://github.com/sawmillhq/sawmill/issues).

Where it is going: the place a company's team works, with pages, conversation
and agents that do much of the work, all in git repositories the company
owns. Next up are agents as files: teammates defined in the workspace, with
instructions, rules and connections, starting with an email agent that
drafts replies and sends them after you approve. The direction and what has
been decided are in
[docs/product-design.md](docs/product-design.md), and how an agent is defined
in [docs/agents-design.md](docs/agents-design.md).

## License

The source code is [MIT licensed](LICENSE). The name Sawmill, the logo and
the icons are not covered by it: see [TRADEMARK.md](TRADEMARK.md) for what
forks may and may not use.
