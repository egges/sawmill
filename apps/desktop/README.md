# Desktop app

Tauri 2 + React. The Rust side (`src-tauri`) opens a workspace with
[`docsync`](../../crates/docsync) and decides when to commit and sync. The
window (`src`) shows the page tree and the [page editor](../../packages/editor).

```sh
(cd ../../packages/editor && npm install)   # the app links the editor package
npm install
npm run tauri dev       # the app, with hot reload
npm test                # save logic (Vitest)
npm run typecheck
(cd src-tauri && cargo test)
```

Needs Rust 1.94+ and Node 24+. The app ships with its own Git: `tauri build`
runs `npm run fetch-git` first, which downloads GitHub Desktop's portable Git
([dugite-native](https://github.com/desktop/dugite-native), pinned with hashes
in `git.json`) for the target platform into `src-tauri/git`, leaving out Git
Credential Manager, Git LFS and Scalar. Tauri bundles that folder as a
resource. In development, run `npm run fetch-git` once to use it too;
otherwise the app uses an installed Git 2.43+ (on `PATH` or in the usual
install locations). `DOCSYNC_GIT` points the app at another git, ahead of
both. Universal macOS builds aren't supported yet. On Linux, install
[Tauri's system dependencies](https://tauri.app/start/prerequisites/) first.

## What it does

- **Workspaces.** Pick a folder: an existing workspace opens, an empty folder
  gets a new one. Or join one from another device by its Git URL. Every
  workspace this device knows is open at once, each with its own sync
  (`AppState` in `src-tauri/src/commands/mod.rs`), and the sidebar lists
  them one below the other, each with its page tree; every command about a
  workspace names it by its folder (`spaceApi` in `src/api.ts`). Click a
  workspace's name to hide or show its pages, drag it to put the workspaces
  in another order (`src/spaceOrder.ts`, kept per device); its "…" menu has renaming,
  a new database, importing, its settings and deleting
  (`src/SpaceHeader.tsx`). The middle and the AI chat work on the open
  page's workspace (`src/space.ts`). A workspace whose folder has gone
  shows "Locate…". "Move…" in Settings moves the workspace's folder
  (`src-tauri/src/workspaces.rs`). "Delete workspace…" moves its folder to
  the Trash and, if ticked, deletes its GitHub repository too
  (`src/DeleteWorkspace.tsx`).
- **Pages.** A page tree (pages whose parent was deleted on another device
  show at the top level), a title, and the editor. Create, rename and delete
  pages. Drag the sidebar's edge to resize it (double-click resets it); its
  width and whether it's shown are kept per device.
- **Title bar.** The app draws its own (`src/TitleBar.tsx`): the sidebar
  button, always in the same spot (the sidebar slides open and closed);
  over the page, where the page sits in the tree (click a level to open it)
  and Delete. Empty parts move the window and double-clicking zooms it
  (`src/windowChrome.ts`, which calls Tauri's window API itself).
  On macOS the window's own buttons sit in its corner
  (`src-tauri/tauri.macos.conf.json`, `src/windowChrome.ts`). Zooming
  (⌘+ / ⌘−, `src/zoom.ts`) scales the bar's icons and text but not its
  height, so they stay centred on those buttons; on Windows and
  Linux the system title bar stays above it for now.
- **Search** (⌘K). Finds pages by title and by the text the editor shows,
  without Markdown syntax or link addresses (`src-tauri/src/search.rs`, a
  plain scan until the full-text index exists). Opening a text match
  selects it in the page. Results come in sections (`src/search.ts`), so
  other kinds of results can be added later.
- **Links.** Clicking a link opens it: web and mail links in the browser or
  mail app, links to another page (a path with its id, such as
  `../<id>/page.md`) in the app (`src/links.ts`). Resting the pointer on a
  link shows its address with Copy and Edit; Edit changes the link's text
  and address, or removes the link.
- **Saving.** The body is written 0.6 s after the last change, when switching
  pages and when the window loses focus. Every write says which version the
  edit started from, and if the file changed since (a sync, an AI agent,
  another program), the Rust side merges both instead of overwriting
  (`SyncEngine::write_page_body`). The logic is in `src/pageSaver.ts`.
- **Commit and sync** (`src-tauri/src/worker.rs`). Commits 2 s after the last
  edit. Syncs on opening, every 45 s, on window focus (at most every 10 s) and
  on "Sync now". Watches the folder, so edits from other programs show up and
  get committed.
- **Conflicts.** A place two devices edited at once is a block in the page,
  with a bar over each version that says who wrote it ("You" for the person
  signed in here) and on which device, and "Keep this version" / "Keep both"
  (`packages/editor`). A line above the page says how many there are and
  jumps to the first. A conflict the editor can't draw as a block, such as
  one inside a code block, is listed above the page with "Keep this one"
  (`docsync::conflicts`). The device's name is set in Settings › Preferences
  and kept in the app's `settings.json`.
- **Sync settings.** Click the status at the bottom of the sidebar to set the
  Git URL this device syncs with (stored per device in `.docsync/app.json`).
  HTTPS and SSH URLs and local paths work. Git never prompts: SSH runs in
  batch mode, so the host key must already be trusted and the key loaded in
  the agent.
- **Onboarding.** "Add a workspace" (`src/Welcome.tsx`): start a new
  workspace or join one. A workspace is kept in a folder ("On this
  device" by default, or any folder you choose, such as one in Dropbox,
  OneDrive or iCloud Drive) or in a Git repository (GitHub or any URL),
  shown as two blocks. A new one is a single screen: the name, then the
  blocks. "Add workspace…" at the end of the sidebar's list opens it, and "Change…" in the
  sync panel shows the same blocks.
- **Folders.** A workspace syncs through a `<name>.docsync` folder in the
  chosen folder, with one ref per device (`src-tauri/src/cloud.rs`, and
  "Cloud folder remotes" in `docs/sync-design.md`). The installed cloud
  folders are shortcuts in the picker, and the `.docsync` folders in them are
  listed to join. A workspace whose own folder is inside a cloud folder gets
  moved out of it.
- **GitHub.** "Continue with GitHub" in the wizard signs in through the
  browser and installs the GitHub App if needed; the sign-in is kept in the
  keychain and GitHub HTTPS remotes use it. The wizard lists the workspaces
  already on GitHub to join, or creates a new private repo; the sync panel
  shows the account, to sign out. While signed in, commits are by the
  account's no-reply address. Debug builds keep the sign-in in
  `dev-sign-in.json` in the app's config folder instead (readable only by
  you), since macOS would ask for keychain access after every rebuild.

  The browser sign-in needs the GitHub App's client secret at build time:
  put it in `src-tauri/github-client-secret` (gitignored) or set
  `SAWMILL_GITHUB_CLIENT_SECRET`. Without it the app signs in with a code
  (the device flow) instead.

## Keyboard

⌘ is Ctrl on Windows and Linux. ⌘/ shows them all in the app.

| | |
|---|---|
| ⌘K | Search page titles and text (or create a page with the typed title) |
| ⌘\\ | Show or hide the sidebar |
| ⌘N / ⌘⇧N | New page / new page inside the open one |
| ⌘⌥↑ / ⌘⌥↓ | Previous / next page |
| ⌘⇧⌫ | Delete the open page |
| ⌘S | Save and sync now |
| ⌘L | Show or hide the AI chat |
| ⌘J / ⌘⇧J | Developer panel / fill the window with it |
| J K 1–5 ↩ ⌘↩ ⌘Z O C D | In the Inbox, while nothing is being typed: see [Inbox](#inbox) |

The shortcuts live in `src/shortcuts.ts`, so tooltips and the overview stay
in step with them.

## Development and release builds

They are two apps that never share data. `npm run tauri dev` (and a plain
`tauri build`) makes **Sawmill Dev**, `dev.sawmill.app.dev`, with a light
icon: the saw on Paper instead of Ink (`src-tauri/icons-dev`, drawn from
`assets/icon-dev.svg`). Release builds add `src-tauri/tauri.release.conf.json`, which makes **Sawmill**,
`dev.sawmill.app`. The identifier sets the app's settings and data folders,
its log folder and its keychain service, so a development build never opens
or changes the workspaces of the installed app. Both can sync the same
workspace from GitHub or a cloud folder; the workspace format version keeps
an older one from damaging what a newer one wrote
([sync-design.md](../../docs/sync-design.md#on-disk-format)).

Changing the identifier gives the app new, empty folders and keychain
entries; the old ones are left as they were. After such a change, join
workspaces again from GitHub or the cloud folder and sign in again.

## Releases

Push a tag and GitHub Actions builds the app and publishes it as a GitHub
Release (`.github/workflows/release.yml`):

```sh
git tag v0.2.0 && git push origin v0.2.0
```

The tag sets the version, and the release notes are its section of
`CHANGELOG.md` (at the top of the repo), which the app also shows under
"What's New…". The steps for making a release, from checking `main` to
checking the result, are in `.agents/skills/release/SKILL.md`. For now it
builds for Apple Silicon Macs only.

- **Updates.** Release builds check the latest release 20 seconds after
  starting and every 4 hours (`src-tauri/src/updater.rs`), download and
  install a newer version in the background, and show an arrow at the
  bottom of the sidebar: "Restart to update". Otherwise the new version runs
  from the next start. Update files are signed with a key of our own (the
  public half is in `tauri.release.conf.json`); the private key and its
  password are the `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. Losing them means installed
  apps can no longer update themselves.
- **Signing.** Until there is an Apple Developer account, the app is signed
  with a self-made certificate (`scripts/make-signing-cert.sh`, secrets
  `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` and
  `APPLE_SIGNING_IDENTITY`). It doesn't get past Gatekeeper, so the first
  install from the `.dmg` needs "Open Anyway" in System Settings › Privacy &
  Security (the install command, `scripts/install.sh`, downloads with curl,
  which macOS doesn't flag, so it skips that), but
  it gives every release the same signature, so macOS keeps letting the
  updated app read its keychain items (the GitHub sign-in). Keep the
  certificate: a new one asks for keychain access again.
- **GitHub sign-in.** The `SAWMILL_GITHUB_CLIENT_SECRET` secret, as in
  `build.rs`. Without it, releases sign in with a code instead of the
  browser.

To try a release build locally, without the certificate (so ad hoc
signed):

```sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/sawmill-updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat ~/.tauri/sawmill-updater.key.password)"
npx tauri build --bundles app --config src-tauri/tauri.release.conf.json
```

## Log file

Every build writes its log to a file as well, in the app's log folder
(`~/Library/Logs/dev.sawmill.app/sawmill.log` on macOS, `…app.dev` for
development builds). Settings › About › Log file shows it. It holds the same
entries as the developer log below, never page text, and moves to
`sawmill.1.log` at 5 MB. Crashes are logged too.

## Developer log

Debug builds have a developer panel: press ⌘J (Ctrl+J on Windows and Linux)
or click the terminal icon at the bottom of the sidebar. It shows one
live timeline of what the app did: every git command with its exit code,
timing and error output, why each sync started and what it did, files
changed on disk, and each save (written, merged with changes on disk,
retried). Sources, levels and outcomes are colour-coded. Filter by source
or level, or search (⌘F); ⌘⇧J (or double-clicking the toolbar) makes the
log fill the window, and ⌘⇧C copies it. **Copy** puts the whole log
on the clipboard with the app version, OS, git and workspace details, ready
to paste into a bug report. The log never contains page text, only sizes and
page ids.

Release builds hide the panel. Set `DOCSYNC_DEV=1` to turn it on anyway.
Debug builds also print every entry to the terminal.

## Databases (developer panel)

The panel's **Databases** tab lists the workspace's databases
(`src/DatabasesPanel.tsx`) and shows the chosen one as a table
(`src/TableView.tsx`), the view agents' standard views will build on.
Create, rename and delete databases; add columns (text, number, select,
checkbox, date, URL), and click a column's name to rename it, change its
type, edit a select's choices, sort, move or delete it. Cells edit in place
and save when you leave them (Enter moves down a row); a new choice typed
into a select becomes one of its choices. Sorting is for this window only.
Edits show at once and the database is then read back from disk, so a sync
or another program's edits show up too. The commands, which check each
value against its column's type, are in `src-tauri/src/databases.rs`; the
format is in `docsync::database`.

## Database pages

"New database" in the sidebar makes a page that shows a database
(`src/DatabasePageView.tsx`), with views as tabs: a **table**
(`src/TableView.tsx`) or a **board** (`src/BoardView.tsx`, lanes from a
select or checkbox column; drag cards between lanes, click one to edit its
fields). Click the open tab for its settings: name, layout, what a board
groups by, delete. Views and their sort are stored in the page's
`meta.json` and sync; the open tab is per device. Editing goes through
`src/useDatabase.ts`, shared with the developer panel. The commands are in
`src-tauri/src/database_pages.rs`; the format is in
`docsync::database_page`.

Every row is a page too: open it from the button by its row number in a
table, or by clicking its card on a board. Its title is the first text
column and its other columns show as properties under the title
(`src/PageProperties.tsx`; "Add a property" shows when you point at the
title): click a property's name to rename it, change its type or delete it,
which changes the database's column for every row. Only rows have
properties. The commands are in `src-tauri/src/page_properties.rs`.

## MCP server

The app's own program is also an MCP server, so an AI agent can read and
change a workspace through tools rather than by editing its files:

```sh
/Applications/Sawmill.app/Contents/MacOS/sawmill mcp [workspace folder]
```

Without a folder it serves the workspace the app had open last. To use it
from Claude Code:

```sh
claude mcp add sawmill -- /Applications/Sawmill.app/Contents/MacOS/sawmill mcp
```

(In development: `src-tauri/target/debug/sawmill mcp <folder>`, after
`npm run tauri dev` or `cargo build` in `src-tauri`. It reads the settings
of Sawmill Dev, so name the folder unless it's the one that app had open.)

The tools: `list_pages`, `search`, `read_page`, `create_page`,
`update_page`, `show_page`, `list_databases`, `create_database`, `add_rows`,
`update_row`, `query_database` and `list_backlinks`
(`src-tauri/src/mcp/tools.rs`), with more beside it in `tools/`: among
them `delete_page`, `list_trash` and `restore_from_trash` (`tools/trash.rs`),
and for an agent `delete_skill` on its own skills. Columns go by name and values are checked against their
column's type, as in the window.

It speaks MCP over stdin and stdout (`src-tauri/src/mcp.rs`), opens no
window, and runs beside the app on the same folder. Each change takes the
sync lock, merges with what's on disk as a save from the editor does, and is
committed in the agent's name
([sync-design.md](../../docs/sync-design.md#edits-by-an-ai-agent)). The
window shows it right away, like an edit from another device, and the app's
next sync publishes it; the server itself never syncs.

`show_page` is the one tool that reaches the app itself: "open the roadmap"
takes the window to that page (a database row works too), after saving the
one that was open. The server is another process, so it leaves a note,
`.docsync/show.json`, which the app takes as soon as its folder watcher
sees it (`src-tauri/src/show.rs`). A note nobody takes within three seconds
means the app isn't open on that workspace: the agent is told, and nothing
is shown later.

## AI

Settings › AI connects the app to the AI you already have
(`src/AiSettings.tsx`). Sawmill ships none of its own: it runs yours, from
this device, with your own account. For now that is **Claude**, through
[Claude Code](https://claude.com/claude-code).

The card shows where it stands and the next step: "Get Claude" when Claude
Code isn't on this device, "Sign in" when it isn't signed in (Claude Code
opens its own sign-in page in the browser), then "Connect". "Try it" asks
Claude how many pages the workspace has, which shows the whole chain works.
Connecting is per device, kept in the app's `settings.json`; "Disconnect"
only stops Sawmill using it. The sign-in stays Claude Code's own: Sawmill
never sees or stores it.

A question starts `claude --print`, with the question and the answer as
JSON lines both ways (`src-tauri/src/ai/claude_code.rs`). Claude reaches the
workspace only through the [MCP server](#mcp-server) above: its own tools
for files, the shell and the web are off, but for a chat, which has what
was allowed on this device (see [AI chat](#ai-chat)), and so are your Claude Code
settings, plugins and other MCP servers, so it answers the same way whatever
you set up for coding. The workspace's tools never ask along the way: what
they delete goes to the Trash. The developer log records that a question was asked, the tools
it used and how long it took, never the question or the answer.

Claude Code is looked for on the `PATH` and where its installers put it
(`~/.local/bin`, `~/.claude/local`, Homebrew, `/usr/local/bin`). One
installed elsewhere, such as through npm under a Node version manager, isn't
found when the app is started from the Finder.

**Adding a provider** (Codex for ChatGPT, a local open-weight model, an
image model): implement `Provider` in a file of its own in
`src-tauri/src/ai/` and add it to `PROVIDERS` in `src-tauri/src/ai.rs`.
A provider says what it is (`about`), whether it can work on this device
right now (`status`: missing, signed out, ready or broken), and answers
(`ask`); Settings lists whatever is there, and `src/ai.ts` decides what each
state offers. While it answers it reports the text as it's written, each
call of a workspace tool with what it was given and what came back, and what
it calls the conversation, which the next question hands back to continue
it (`Event` and `Conversation`). The chat below is built on those alone, so
it works with any provider; the writing commands ask without the tools and
with instructions of their own (`Request::tools` and `instructions`). One that connects another way, with a key or an address,
needs a new `Status` for "needs a key" and its field in the card; keys go in
the keychain, as the GitHub sign-in does. One for something other than text
gets a new `Use` and its own method beside `ask`.

## AI chat

The round button in the window's bottom right corner, or ⌘L, opens a chat
with the connected AI (`src/ChatPanel.tsx`). Ask about what's in the
workspace, or have a page, a database or rows made or changed. The page
that's open goes along with each question, so "this page" works, and it's
saved first, so the AI reads what's on screen.

It's the agent panel: the name at its top picks who you talk to, the
built-in assistant, Sawyer (the chat as it always was), or one of the space's
agents (`agents/<id>/`, [agents-design.md](../../docs/agents-design.md)),
with a line on what each does. Another choice starts a new chat; a chat
stays with whom it started with. An agent answers as itself: its name and
what it does, its skills (each `SKILL.md`, title and all) and its notes go
along as its instructions (`src-tauri/src/agents.rs`), with the same
workspace tools as Sawyer. In the same conversation it can also change
itself when asked: its name and what it does, its skills and its notes
(the MCP server started with `--agent <id>`, `src-tauri/src/mcp/tools/itself.rs`),
and only itself. "New agent", last in the picker, makes one: Sawyer asks
what it should do, then writes its name, description and first skills in
the open space (`--agent new`), and from then on the chat is with the new
agent. With an agent chosen, the picker also leads to its page
(`src/AgentPage.tsx`), an overview where its name and icon are changed by
hand, and "Edit" opens a skill or its notes in the page editor
(`src/AgentDocView.tsx`). The lines on what it and each skill do are
always the AI's: written again when a skill is left changed. What an agent
has for you later goes in the Inbox (below).

In a chat, Sawyer and each agent also work on this device: Claude Code gets
its own file tools and works in a folder of its own (an agent's
`.docsync/agents/<id>/work/`, Sawyer's `sawyer/` in the app's data
folder), where it changes files without asking. "On this device"
(`src/DeviceSettings.tsx`, `src-tauri/src/ai/device.rs`), on an agent's
page and for Sawyer in Settings › AI (also "Sawyer settings" in the
picker), adds commands (and so the programs installed, such as ffmpeg) and
the web, each "Block", "Ask first" or "Allow", and folders outside the
spaces, where it reads freely and changes files with "Ask first" or
"Allow". They
become Claude Code's permission rules (`--allowedTools`). That's kept on
this device only, an agent's in `.docsync/agents/<id>/device.json`
(`src-tauri/src/agents/device.rs`), Sawyer's in `settings.json`: another
device has its own folders and its own trust. What it asks permission for
(a command that changes something, a file elsewhere, a web page) shows in
the answer being written, with "Allow" and "Don't allow"; the answer goes
back to Claude Code, which waits for it (`Event::Permission`,
`chat_answer`). The list of chats and the corner button say when an answer
waits for you. Pages and databases still go through the workspace's tools
only. "New agent", "Try it" in Settings and the writing commands get none
of this. Running it, with its run
records and its own folder, comes next
([roadmap](../../docs/roadmap.md)). The line above
the message box says what the conversation is about: the open page, or the
space when none is.

It shows in one of two ways, switched with the button in its top bar and
remembered per device: a window floating over the page (Escape closes it),
or a panel beside the page, as high as the window.

The answer is written as it arrives, and the round button stops it.
Several chats can be answering at once, each with its own stop: ask in one,
start another or open an earlier one, and the first carries on, also while
another space is open. The list of chats marks those still answering, and
the corner button has a mark while any is. The answers in the making are
kept apart from the panel (`Answers` in `src/chat.ts`), and the Rust side
gives each chat its own place to answer (`AiState::begin`). Names of
pages in it are links, and asked to open a page, the AI takes the window
there (`show_page`). Under it are the pages it made or changed, to open,
and, folded away, what it did: "Read “Roadmap”", "Added 3 rows to “Tasks”".
What it changes goes straight into the pages, through the MCP server and in
its own name, and shows like an edit from another device. It can't delete
anything.

Chats are kept on this device, a file each in `.docsync/chats/`, and the
last one is there again after a restart. The clock button lists the earlier
ones, named after their first question: open one to read it or carry on
with it, or delete it. The pencil button starts a new one. The provider
keeps each conversation itself (Claude Code as a session, which a question
resumes), so if that's gone the next question simply starts again.
Everything the provider printed for a question is kept in
`.docsync/ai-runs/`, the last 20 questions, for looking into an answer that
went wrong. Both hold page text and never sync.

The Rust side is `src-tauri/src/chat.rs`, with the wording of the steps in
`chat/steps.rs`; the window's logic is in `src/chat.ts`. Answers are drawn
with micromark, which the editor's tests use too: HTML in an answer shows as
text.

## Inbox

"Inbox" in the sidebar, above the agents, holds what the agents of every
open workspace have for you: something to decide on, or work that's done
and worth reading. The number beside it is how many items it holds. It
opens in the middle as a list of cards, what needs you first; a card's top
row opens its item, with its context (whose it is, the pages it is about,
why it needs you, what changed last and when) and what the agent wrote in
it. An item can ask one thing, answered in its card or in the item opened:
several options are radio buttons, or checkboxes where the agent says
several can be chosen, sent with "Send"; one option alone is a button, and
a click answers. An option its agent would choose has a green
"Recommended" label and is chosen already, to change or send as it is.
Below the cards that need you, "Send all" sends what's chosen in every
card with a choice, once something is chosen in each, and each agent gets
its answers as one message; it stays at the bottom of the window while
those cards run off it. A card that asks something shows the start of the
item's text, so what's decided on can be read without opening it, and one
that's only to read has "Done". When no option will do, "Chat" on the
card, or "Chat with …" in the item opened, starts a chat with its agent
that begins with the item's title. The list works from the keyboard while
nothing is being typed: J and K move between cards, a number chooses that
option, Enter sends the card's answer and ⌘Enter all of them, O opens the
item (Esc goes back), C chats and D marks done; ⌘/ lists the keys. An
answer leaves the list at once and goes to its agent a few seconds later:
until then a small box at the bottom of the window
says so, and its "Undo" (⌘Z) takes it back.
An answer takes the
item out of the Inbox and goes to its agent, which carries on from it in a
chat of its own that nobody has to open; if it doesn't get through (no AI
connected, the provider failed), the item is back and the window says why.
"Done" takes an item out without answering. Both reach your other devices.

An item belongs to its agent and is a report, never code
([agents-design.md](../../docs/agents-design.md#inbox-items)): a file,
`agents/<id>/inbox/<item>.json` (`docsync::inbox`), with a title, its
context, blocks the window draws, for now text (Markdown) and facts (a
few numbers at a glance), and at most one decision; a block this version
doesn't know shows as a line saying so. The agent writes it with two tools of its own
(`src-tauri/src/mcp/tools/inbox.rs`, in a server started with `--agent`):
`report`, which makes an item under a name the agent chooses or updates the
open item by that name, and `withdraw`, which takes one out again. With
each question an agent is told its open items, so it keeps them right
(`src-tauri/src/inbox.rs`). An item marked done is never opened again:
news under its name makes a new one. "Done" covers what you saw: an update
made on another device at the same moment brings the item back.

An answer is handled in one command (`inbox_answer` in
`src-tauri/src/inbox.rs`): it checks the answer against what the item
asks, writes it on the item, which closes it, and asks the agent as the
chat does (`chat::ask`), with a prompt that holds the item and the answer.
A turn that ends with a problem takes the answer off the item again.

The window's part is `src/InboxView.tsx`, with its logic in `src/inbox.ts`.
An agent reports from a chat, when a skill says to or it's asked; an item
for every run comes with running agents.

## Writing commands

Select text in a page and the toolbar starts with **AI**: "Improve writing",
"Fix spelling and grammar", "Shorten", "Make longer", "Change tone" (five
tones, beside it when you point at it) and "Ask AI…", which takes an instruction of your own ("translate to
Dutch", "make it a table").

What the AI writes shows in place as a suggestion, as it's written: the old
text struck through and the new text after it, under a bar with "Accept"
(⌘↩) and "Discard" (Esc; "Stop" while it's written). The page isn't changed
until you accept, so a suggestion is never saved or synced, and accepting
is one edit that undo takes back. Text selected inside one block is
rewritten as text, in every kind of block: a heading stays a heading, a
to-do a to-do, a table cell a cell. A selection over several blocks
rewrites those blocks whole. As in Notion, the whole page selected with ⌘A
gets no writing commands: changes to a whole page are for the chat.
Code inside a code block gets none either, as in Notion; a code block is
only rewritten along with the blocks around it. The editor does all
of that (`packages/editor/src/writing.ts`); the app only gives it the AI.

It goes through the same provider as the chat (`ai_write`,
`src-tauri/src/ai/writing.rs`), but with none of the workspace's tools: the
AI gets the instruction and the selected text as Markdown, and can only
answer with other text. Nothing is kept of it on this device: no chat, no
run file, and Claude Code keeps no session. The writing commands have one
answer at a time between them (and "Try it" in Settings), apart from the
chats, which answer meanwhile. Without a connected AI it says where to
connect one.

Not yet: the block handle, table
controls, search, signing and updates. See the [roadmap](../../docs/roadmap.md).
