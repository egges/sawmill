---
name: sawmill-guidelines
description: Standard working guidelines for the Sawmill codebase. Use for any development work in this repo — writing or changing code, adding dependencies, restructuring files, and merging PRs.
---

# Sawmill working guidelines

Follow these whenever you work in this repo.

## Work in a worktree

Several development jobs run at the same time, so each one gets its own
git worktree; nobody edits the main checkout directly.

- **Before changing any file**, get a worktree on a new branch from the
  latest `origin/main`, and do all the work there. Questions that only read
  the code need none.
  - **In T3 Code** (its `t3_*` tools are there): move the thread into one
    with `t3_worktree_handoff` (`startFromOrigin: true`), so T3's own run
    command starts the app from the same folder. A worktree made with
    `git worktree add` is unknown to T3: its run command then starts the
    main checkout, without the change. `t3_worktree_status` says whether
    the thread has one.
  - **Elsewhere:** `git fetch origin && git worktree add
    .claude/worktrees/<name> -b <branch> origin/main` (or `EnterWorktree`).
- A new worktree has no `target/` or `node_modules` (T3's setup script may
  install them): run `npm install` in `apps/desktop` and `packages/editor`
  before building or testing there. The first Cargo build there starts
  from scratch.
- **When the PR is merged**, clean up: leave the worktree, remove it (`git
  worktree remove <path>`, the path `t3_worktree_status` or `git worktree
  list` gives), delete the branch locally and on GitHub (`git branch -D
  <branch>`, `git push origin --delete <branch>` if the merge didn't),
  `git worktree prune`, and `git pull` on `main` in the main checkout. The
  main checkout's `npm install` may be behind after a pull that added
  packages: run it there too.

## Code quality: the housekeeping skill

- The rules for simple, well-designed code (shortest solution, KISS, YAGNI,
  DRY, cohesion, coupling, structure, unused code and dependencies,
  security, one consistent look in the UI) are in the `housekeeping`
  skill. Write code with them in mind from the start.
- Updating dependencies and checking for known vulnerabilities happen in
  that skill's full pass ("Upkeep"), by hand: there are no automatic
  update PRs.
- **Before finishing any development work** (saying it's done, committing,
  opening a PR), run the housekeeping skill's short pass.

## Prefer existing dependencies

- Before adding a dependency, check what's already in use:
  - Rust: `Cargo.toml` (workspace) and the crate's own `Cargo.toml` (`crates/*`, `apps/desktop/src-tauri`).
  - Frontend: `apps/desktop/package.json`, `packages/*/package.json`,
    `website/package.json` (the site is separate: Astro only, nothing of the app's).
- Use an existing dependency (or the standard library) when it can do the job reasonably.
- Only add a new dependency when nothing in place fits, and say why in your summary.

## Capture lessons as skills

- When you learn something during development that would make the work go better next time (a gotcha, a working command, a pattern that fits this codebase, a mistake to avoid), record it as a skill in `.agents/skills/`.
- Skills live only in `.agents/skills/` (the open Agent Skills format), so every coding agent can read them: `.claude/skills` is a symlink to that folder because Claude Code only looks there, and the root `AGENTS.md` points other agents at it (don't list the skills there).
- Add it to an existing skill when it fits one (including this file); otherwise create a new skill with a focused name and a clear `description` saying when to use it.
- Keep entries short and concrete. Update or remove ones that turn out to be wrong.

## Gotchas

- Tauri swallows files dropped on the window unless `dragDropEnabled` is
  `false` in the window config (both `tauri.conf.json` and
  `tauri.macos.conf.json`); it is, so HTML5 drops reach the editor. The
  catch: a file drop nobody cancels makes the webview open the file in
  place of the app. `refuseFileDrops` (windowChrome.ts) refuses those;
  anything that takes files must `preventDefault` its `dragover`.
- ProseMirror ignores DOM events that are already `defaultPrevented`. The
  editor's file drops (`react/FileDrop.tsx`) listen on the window in the
  capture phase, so they run first and the editor never also takes the drop
  as text.
- ProseMirror puts `img.ProseMirror-separator` elements next to inline
  nodes such as images: query `img[src]` in tests, and don't rely on
  `:only-child` in CSS.
- `apps/desktop/src-tauri` is not in the root Cargo workspace: run
  `cargo fmt --check` (and clippy, tests) in that folder too, as CI does;
  `cargo fmt --all` at the root skips it.
- Dev builds report `git describe` as their version (build.rs, `run` in
  lib.rs); tauri.conf.json's `0.1.0` is a placeholder, and releases take
  the tag's. A build script's output is under
  `target/debug/build/sawmill/<hash>/`, not `build/sawmill-<hash>/`.
- Run interactive-looking commands (`npx vitest`, `cat >`) with
  `</dev/null`, or a stray stdin read hangs the shell.

- Milkdown's presets are flat arrays of plugins, and `$nodeSchema` /
  `$useKeymap` / `$remark` return pairs. To replace a piece (as lists.ts
  replaces Milkdown's lists), leave its plugins out with `without()` in
  editor.ts rather than patching around them.
- Milkdown's serializer never runs remark transformers. To change the
  Markdown tree before it's written, wrap `serializerCtx` (see
  `joinListsOnSave` in lists.ts); the clipboard reads it lazily, so it
  gets the wrapper too.

- Milkdown's Markdown spelling is decided by remark-stringify's `join`
  rules (`configureHouseStyle` in markdown.ts). In a tight list item the
  blocks are joined with no blank line, so anything that can continue the
  block before it (paragraph, table) or turn it into a heading (a rule)
  needs a `join` rule of ours.

- Milkdown's `remarkHtmlTransformer` runs before our own remark plugins:
  by then a block of HTML at the top level, in a list item or a quote is
  a paragraph holding an `html` node. Match both shapes (`htmlOf` in
  markdown.ts).
- Milkdown's `remarkLineBreak` also runs before our remark plugins: a
  soft line break inside a paragraph is already a `break` node there, not
  `\n` in the text (see `groupCallouts` in callouts.ts).
- Milkdown's own `text` handler (core's `remarkHandlers`) writes spaces at
  the end of a piece of text as they are, so a piece that's only spaces at
  the start of a line (" " before bold) was lost on reading back; our house
  style wraps it (`spacesAtLineStart` in markdown.ts). A new kind of inline
  node for remark (a colour's `textColor`) needs a `handlers` entry there
  too (colors.ts).
- Milkdown runs input rules itself (`$inputRule`): it ignores
  ProseMirror's `inCodeMark` (check for code yourself), and Backspace right
  after a rule takes it back unless the rule says `undoable: false`.
- A change that should be an undo step of its own (an emoji in place of
  `:thu`): `closeHistory` on its transaction, then dispatch an empty
  `closeHistory(view.state.tr)` so what's typed next is another step
  (`insertEmoji` in emoji.ts). Otherwise history merges it with the typing
  around it.
- To write a marker remark would escape (`[!NOTE]`), add it as an `html`
  node in `toMarkdown`, and use a `join` rule for what follows it.
- State that isn't part of the page (whether a toggle is open, an AI
  suggestion) lives in a plugin state shown through decorations, never in
  node attributes: those would make the page dirty and end up compared on
  save. `editor.load()` makes a new editor state, so such state is gone
  after it: whatever waits on it (a rewrite in the making) must check it's
  still there.
- To animate a change to a node (a to-do ticked), don't put the animation
  on the rule for its new state: a new attribute makes a new element, so
  it would also play for every such node when a page opens. Give the node
  a class for one transaction with a decoration (`tickedKey` in lists.ts)
  and animate that.
- WebKit paints the gaps between blocks in the selection colour of the
  editor element itself, so hiding a selected block's native selection needs
  `.ProseMirror-hideselection::selection` as well as `*::selection`.
- Not every selection is a `TextSelection`: a triple click in a table cell
  gives prosemirror-tables' `CellSelection` (its `$from`/`$to` are the
  first cell's only: go over `selection.ranges`), ⌘A an `AllSelection`,
  and Esc or the grip a `NodeSelection`. What works on "the selection"
  has to say what each means (`writingTarget` in writing.ts).
- Content made for a place in the page may not fit there: blocks for a
  piece of a table cell, say. ProseMirror's `replaceRange` then drops it
  without saying so (the old text went and nothing came in its place).
  Check with `canReplace` first and shape the content to fit (`contentFor`
  in writing.ts).

- The app's program is also the MCP server (`sawmill mcp [folder]`,
  mcp.rs), where stdout is the protocol: nothing in the Rust backend may
  print to stdout (`devlog` goes to stderr). It runs without Tauri, so what
  the app gets from its `AppHandle` (settings folder, resource folder) is
  worked out by hand there.
- The sync lock (`SyncEngine::lock`) is a file lock and not re-entrant: an
  engine method that holds it can't call another that takes it. Split off a
  `_locked` part, as `write_page_body` does.
- The MCP server can't reach the window: it's another process. What the
  window has to do for an agent goes by a note in `.docsync/` that the
  app's folder watcher takes (`show.rs`, for `show_page`), handled in the
  watcher itself, not the sync worker, which may be busy for seconds.
- On Linux a folder watcher misses files written into a folder that was
  made a moment before (it only starts watching a new folder once it hears
  of it), which macOS doesn't show. Make the folder before watching
  (`show::prepare`), and never from the side that writes the file.
- A program that writes beside the app (the MCP server) changes files only
  inside `SyncEngine::edit`, which commits exactly that change in its own
  name. Writing through `Workspace` alone leaves the files for the app to
  commit as the person's.

- The Trash is read from the history (`docsync::trash`): deleting is just
  removing the folder. From the window, delete through
  `trash::move_to_trash` (src-tauri/src/trash.rs), which commits what's
  waiting first, so the Trash keeps the last version, and the deletion
  right away, so it's listed at once. Something new that can be deleted
  needs its marker file in the pathspecs of `trash::list` and a place in
  its `group`.

- Every space on the device is open at once (`AppState::sessions`). A
  command about one takes `workspace: PathBuf` (its folder, as
  `WorkspaceInfo.path` has it) and finds it with `state.engine(&workspace)`
  or `state.with(...)`; events about one carry it too. In the window, use
  `useSpace()` (space.ts) rather than `spaceApi(path)` where a component
  shows the open page's space: `SpaceContext` says which. A command with
  a raw body (`add_page_asset`) gets it as a header, and `page-asset:`
  URLs as `?workspace=`.
- Page views (`PageView`, `DatabasePageView`) have effects on their props
  (`initial`, `onDisplay`, `reread`) that set state in `App`. Pass them
  stable values (`useMemo`, `useCallback`), never `{ ...page }` or an
  inline arrow: each render would rerun the effect, and that renders again
  without end. A repeated "Opened … page" line in the log is the sign.
- Git runs with a folder's own `.git/config`, which can name programs to
  start (`core.fsmonitor`, among others). A command that opens a workspace
  in a folder the person chose calls `check_trust` (commands/workspace.rs)
  before anything runs Git there, and the window reaches it through
  `openFolder` / `locateFolder` (trust.ts), which ask first. Folders on
  the device's list need no question.
- Git checks symlinks out as plain files in workspaces (`core.symlinks`
  in `FIXED_CONFIG`, git/cli.rs), so a symlink someone pushed can't lead
  a write outside the workspace. Anything that writes the working tree
  goes through `CliGit`, which sets it; a raw `git` command must not.
- After an update, macOS can take seconds to hand over the keychain (it may
  ask the user). Nothing on the way to the first page may wait for
  `github::user()` or `access_token()`: use `github::known_user()`, and
  git only gets the token for commands that reach the remote
  (`github::git_config`).

- Reading an image's pixels in a canvas needs `crossOrigin = "anonymous"`
  and a CORS header: `page-asset:` is another origin than the window, and
  sends none. Image crops avoid this by not touching pixels (imageView.ts).
- Every colour comes from the brand (brand/README.md, brand/tokens.css),
  also in the editor package and in things copied from another app's look
  (the Notion-style crop panel): no stock greys or blues. In the editor,
  use its `--page-*` variables so light and dark mode both work (the app
  maps them to its theme in styles/base.css); its primary button is
  `--page-accent` with `--page-accent-text`.
- The logo, spinner, favicon, icon sources and `logoShapes.ts` all come
  from `brand/build.py`: change it and run it, never one file by hand. The
  PNGs (brand/logo/png, brand/images) are WebKit screenshots with the
  `playwright-core` in `packages/editor` (`omitBackground: true` for
  transparent ones);
  give such a page `<meta charset="utf-8">` or "…" comes out garbled.
- The window's styles are in `apps/desktop/src/styles/`, one file per part
  of the window; app.css only imports them, and their order is the cascade.
  Put a rule in the file for its part, and check a move between files
  doesn't change which rule wins.
- A field with a list of results to click under it (⌘K search) needs
  macOS's typing suggestions off: while one shows, the first click only
  closes it. `autoComplete="off"`, `autoCorrect="off"`,
  `spellCheck={false}` and `writingsuggestions="false"` (by a spread:
  React's types don't know it yet), as Search.tsx does. Playwright's
  WebKit never shows them, so a browser check won't catch it.
- Page icons' pictures (icons and emoji) are built by
  `apps/desktop/icons.vite.ts` (a Vite plugin serving `virtual:icons`,
  loaded lazily by `icons.ts`). A
  scratch Vite config that mounts something showing an icon needs that
  plugin too. Files next to vite.config.ts are type-checked with the app,
  whose `types` leave out Node's: such a file says
  `/// <reference types="node" />`.
- To ask for files from the editor, `click()` a detached `<input
  type="file">` (`chooseImages` in images.ts): wry opens macOS's file
  panel for it, and the editor package stays free of Tauri. jsdom opens
  nothing: stub `HTMLInputElement.prototype.click`, set the input's
  `files` and fire `change` (react.test.tsx).
- A page's files in `assets/` are only deleted once no view shows the page
  (`openPageView` in pageAssets.ts): an editor's undo could bring a link
  back while it's open, in the main view or the side peek.
- Questions and notices use `ask` / `message` from Dialogs.tsx (shown in
  the app's own look by `<Dialogs />`), never the dialog plugin's or
  `window.confirm`, nor `app.dialog()` in Rust: the backend emits an event
  and the window asks (`update-checked`, updater.rs). The look has to carry
  over to a web or phone version. Only choosing files and folders stays
  native (`open`, `save`), as every platform has its own picker.
- `textarea` doesn't take the app's font by itself (styles/base.css sets
  it for `button` and `input` only): give it `font: inherit`.

## Trying the MCP server

- By hand: pipe JSON-RPC lines into `src-tauri/target/debug/sawmill mcp
  <folder>` (`initialize`, then `tools/call`); `2>/dev/null` hides the
  developer log. Use a scratch workspace: without a folder it serves the
  first one in Sawmill Dev's list. To make one (with an agent in it)
  without the app, run a throwaway test in `crates/docsync/tests/` that
  calls `SyncEngine::init` on a scratchpad folder with
  `CliGit::new("git")`, then `create_agent` and `commit_local`, and prints
  the agent's id (`-- --nocapture`); delete the test after.
- An agent only gets its instructions (`agents::instructions`) from the
  app. With the real client by hand, pass what you're trying with
  `--append-system-prompt`.
- With the real client: `claude -p "<what to do>" --mcp-config <file>
  --strict-mcp-config --allowedTools mcp__sawmill </dev/null`, the file being
  `{"mcpServers":{"sawmill":{"command":"<binary>","args":["mcp","<folder>"]}}}`.
  Then `git log --format='%an <%ae> | %s'` in the folder shows whose
  commits they are.
- `mcp/tests.rs` drives the server with the messages a client sends
  (`Agent::ask`); add a tool's cases there.
- `add_file` refuses hidden files and folders, and `tempfile::tempdir()`
  names its folders `.tmp…`: a test file it should take goes in
  `tempfile::Builder::new().prefix("outside").tempdir()`.
- `--agent <id>` after the folder adds the tools an agent changes itself
  with (`mcp/tools/itself.rs`) and reports to the Inbox with
  (`mcp/tools/inbox.rs`), `--agent new` the one that makes it first.
  Claude Code lists the tools once, at the start, so a server for a new
  agent lists them all and the agent's own refuse until it's made.

## Trying Claude Code from the app

- `apps/desktop/src-tauri/src/ai/claude_code.rs` starts the user's own
  `claude`. To see what it prints for a change in its options, run the same
  command in a shell, with `--model haiku` added to spend little.
- `CLAUDE_CONFIG_DIR=<scratch folder>` gives a signed-out Claude Code
  without touching the real sign-in: `claude auth status` then says
  `"loggedIn": false` (and exits 1), and a question answers "Not logged in".
- `claude auth login` opens the browser. To watch it without that, put a
  fake `open` first on its `PATH`.
- A shell started by Claude Code (this one, usually) has `CLAUDECODE` and
  `CLAUDE_CODE_*` set. The app removes them for the `claude` it starts
  (`SESSION_VARIABLES`); do the same by hand with `env -u`.
- In a cargo test `current_exe()` is the test program, not the app, so the
  MCP server the app passes to Claude can't start there. The tests use a
  stand-in `claude` script and check what it was started with. The chat's
  tests (`chat.rs`) use a scripted `Provider` instead, and `chat/steps.rs`
  calls the real tools through `mcp::Server`.
- To try the chat with the real Claude without the window: for one run,
  let `claude_code.rs` take the server's path from an environment variable
  (the built `target/debug/sawmill`) and call `chat::ask` from a throwaway
  test on a copy of a workspace. Put both files back afterwards.
- The adapter talks stream-json both ways: the question is one JSON line
  on stdin, which stays open until the `result` line (Claude Code waits
  for another question until then). A stand-in `claude` script must
  `read -r` a line, never `cat` stdin, or it waits for an end that comes
  after its own answer. To watch a permission request by hand, run it with
  `--permission-prompt-tool stdio` from a small script that answers each
  `control_request` (`can_use_tool`) with a `control_response`. It never
  asks for commands that only look (`date`, `ls`): try one that writes
  (`echo x > file`), nor for reading in its folders (`--add-dir`). A
  folder's writes go without asking by the rule `Edit(//<abs path>/**)`
  (`//` starts an absolute path); pass each rule as its own argument after
  `--allowedTools`, as a folder's name may hold a space.
- `claude --print --resume <session>` continues a session under the same
  id. One it doesn't have prints "No conversation found" and fails; the
  adapter then starts a new one.
- Answers in the making each have a place (`AiState::begin(what)`): every
  chat its own (`chat_stop` stops it), the writing commands and "Try it"
  share `ai::ONCE` (`ai_stop`). In the window they live in `answers`
  (ChatPanel.tsx), not in the panel's state, so they outlast a remount
  (the panel is keyed by space).
- Mounting ChatPanel alone needs `SpaceContext` set and aliases for
  `@tauri-apps/api` and `micromark*` too, and `<Dialogs />` beside it to
  see its questions.
  Don't render `ChatButton` beside it: it covers the send button.
- To look at a part of the window that calls the Rust side (Settings › AI),
  mount it alone as under "Testing the editor" with `mockIPC` from
  `@tauri-apps/api/mocks`. A `Channel` argument arrives as the object: call
  its `onmessage`. `setUpTheme` needs a real window: set
  `document.documentElement.dataset.theme` instead.
- A provider asked without the workspace's tools (`Request::tools` false,
  as the writing commands do) starts no MCP server, so the real `claude`
  can be tried from a throwaway cargo test as it is: call
  `ai::writing::write` with `claude_code::CLAUDE`, with the session
  variables removed (`env -u CLAUDECODE ... cargo test`).

## Testing the editor

- `test/dragging.test.ts` drops every block at every offered place on
  random pages (`test/randomPages.ts`, fast-check) and checks content,
  nesting, save-and-reopen and undo. For a deeper search before merging
  editor changes: `RUNS=3000 npx vitest run test/dragging.test.ts </dev/null`.
- `test/keyboard.test.ts` does the same for random sequences of keys, "turn
  into" and typing: valid page, text kept, save-and-reopen, undo all.
  `RUNS=3000` works there too; run it a few times, as each run has a new seed.
- When either finds a bug, fast-check prints a small Markdown page (and the
  steps): fix it, then add that case as an example test next to the
  feature's other tests.
- jsdom has no layout. What needs it (what's painted, where things are
  while dragging) has browser tests in `packages/editor/browser/`: WebKit,
  the app's engine, driven by `playwright-core` (a dev dependency) against
  the demo. `npm run test:browser` runs them (first time:
  `npx playwright-core install webkit`); CI runs them too. Add a case there
  when an editor change depends on layout or painting and you'd otherwise
  check it by hand: `harness.ts` opens any Markdown in the demo, finds
  lines, drags by the grip, reads the saved page and the colours painted in
  a rectangle. Measure from the page (a line's box), never fixed pixels:
  CI's Linux fonts differ. To check a test catches the bug, break the fix
  for a run.
- For a look by hand (menu placement, screenshots), drive the demo
  (`npx vite demo --port 5191` in `packages/editor`) with a scratchpad
  script importing `playwright-core` from `packages/editor/node_modules`.
  The demo's AI is a pretend one (capitals, a word at a time; "Ask AI…"
  with "fail" fails), which is enough to look at the writing commands.
  Menus open with a 120 ms animation: wait for it before a screenshot.
  Keep placement logic in pure functions (`placement.ts`) so it can be
  unit-tested.
- The desktop app has no browser mock, so to try one of its components
  (drag and drop, layout) mount it alone: a scratchpad `index.html` +
  `main.tsx` importing it and `app.css` by absolute path, served with
  `npx vite <dir> --config <dir>/vite.config.mjs` run from `apps/desktop`;
  that config imports `@vitejs/plugin-react` from `apps/desktop/node_modules`
  by path, aliases `react`, `react-dom` and `lucide-react` there, and sets
  `server.fs.strict: false`. A component that shows an agent's or a
  workspace's icon builds a file address through Tauri: give the page
  `window.__TAURI_INTERNALS__ = { convertFileSrc: (p) => p }` in a script
  before the module. The first load reloads once while Vite
  optimizes dependencies: load again if `evaluate` says the context was
  destroyed.
- The window's columns (`.layout`) slide for 220 ms when a panel's width
  changes: in a browser check, wait for that before measuring a panel, or
  it reads the old width.
- The editor's menu rules (`.page-menu`, `.page-menu button`) come late in
  style.css, so a rule for one menu with the same specificity placed above
  them loses: give it more (`.page-menu.page-ai-menu`) or put it after.
  A menu with a submenu beside it needs `overflow: visible`, or its
  `overflow-y: auto` cuts the submenu off. In a browser check, test that
  `elementFromPoint` at a menu's middle is the menu, not just its box.
- In the app the page scrolls in `.main-scroll`, under the title bar, so
  a menu kept inside the window can still be cut off: place against
  `visibleArea` (placement.ts), which `useMenuPlacement` does. The editor
  demo has no such layout; to see the app's, mount the editor in a
  `.titlebar` + `.main-scroll` frame with app.css (and `mockIPC` for the
  AI), as under "Testing the editor".
- Menus scroll their active row with `showRow` (placement.ts), never
  `scrollIntoView`: that also scrolls the page, which moves the menu away
  from where it was just placed. And a `DOMRect`'s fields are getters, so
  `{ ...rect }` copies nothing.
- Milkdown writes an empty paragraph as `<br />`, an HTML block that runs
  until a blank line. An empty item's line is written that way too (a bare
  `-` under a line reads as a heading underline, and `- [ ]` as text), so
  what's nested under it needs a blank line before it (lists.ts).

## Tracking work in GitHub issues

Bugs, features and chores are tracked as issues on `sawmillhq/sawmill`.
`docs/roadmap.md` is the plan: the order of the work. The reasons for that
order, and changes to it, go in `docs/decisions.md` as a dated entry.
Issues hold the concrete work.

- **Before starting work**, look for its issue (`gh issue list --search
  "<words>"`, or `--state all`). If there is none, open one, unless the
  change is trivial (a typo, a one-line fix). Link the issue to the thread
  (`link_issue`) when that tool is available.
- **One label per issue for its kind:** `bug` (something broken),
  `enhancement` (a feature or a change in behaviour), `chore` (upkeep:
  dependencies, CI, refactoring, tests, tooling) or `documentation`. Add
  `accessibility` where it applies.
- **Keep issues short:** what and why in a few lines, then "Done when" with
  what has to be true. For a bug: the steps, what happens, what should
  happen. A failing property-test case goes in as the steps.
- **Found something you won't fix now?** A bug the tests turned up that is
  out of scope, a follow-up, a "still to do" in a PR: open an issue for it
  instead of leaving it only in a PR description, and mention its number
  in the PR.
- **PRs close their issue:** put `Closes #N` in the PR description (one
  line per issue) so merging closes it.
- **Roadmap items and issues:** when an issue is opened for a roadmap item,
  add its number to the item (`- [ ] **Trash.** (#61) …`). Tick the item
  when the issue closes. Only open issues for roadmap items that are about
  to be worked on, not the whole list in advance.
- **Finishing a roadmap item:** tick it in the PR that finishes it and
  shrink it to one line with the PR numbers. The details belong in the PR
  and the design notes (`docs/*-design.md`, `docs/markdown.md`); a
  follow-up the item mentioned becomes an open item or an issue.
- **The repository is public.** Issues must not contain private details:
  no real email contents, names of customers, tokens or paths with personal
  data. Describe the case in general terms instead.

## Merging PRs

- **The maintainer approves the work first.** When the work is done, say
  so and stop: the maintainer reviews it and tries it in the app. Open a
  PR only when asked for one. Never open a PR and merge it on your own.
- **Then merge it yourself once CI passes:** after opening a PR you were
  asked for, watch it and merge it as soon as all its CI jobs pass,
  without asking again. A PR that triggers no workflow merges right away.
  Failed checks get fixed, not merged. Don't use GitHub's auto-merge
  (`gh pr merge --auto`): `main` has no required status checks (the
  workflows are path-filtered), so it would merge before CI finishes.
- After merging a PR, clean up its worktree and branch and pull `main` in
  the main checkout (see "Work in a worktree") **before** settling/organizing
  the thread.
