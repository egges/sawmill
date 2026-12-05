# Roadmap

The order of the work. Why it is in this order, and when that changed, is
in [decisions.md](decisions.md). Concrete work is tracked in GitHub issues;
an item that has one shows its number.

Where we are (2026-11-30): steps 1 to 4 are done and an installed release is
in daily use, with an AI chat and writing commands. Next is the first part
of step 5, for the email agent and the video pipeline.

Finished items are kept to one line, with the PRs where the details are.
How things work is in the design notes: [sync-design.md](sync-design.md),
[product-design.md](product-design.md), [agents-design.md](agents-design.md),
[views-design.md](views-design.md) and [markdown.md](markdown.md).

## 1. Harden what we have — done

- [x] **Continuous integration** on Linux for every PR, and **Windows** and
      a long sync simulation nightly (#2).
- [x] **Merge the sync engine** (#1).

## 2. Finish the sync layer for real-world use — done

- [x] **When to sync**, saving merged with changes made meanwhile, and
      **resolving conflict blocks** (#7).
- [x] **Signing in** with GitHub, private repo in one click (#18, #19).
- [x] **Default location**, **renaming** workspaces (#12), and the
      **workspace list** with moving (#17).
- [x] **Folder remotes** and **sync setup**: a workspace in a folder or in a
      Git repository (#22).
- [x] **Following a switch** to a new sync place (#24).
- [x] **Orphaned pages** show at the top level.

## 3. Desktop app — done

- [x] **Editor round-trip test**, which chose Milkdown (#5), and the
      **editor package** (#6).
- [x] **Editor:** code blocks (#8), blocks with handles and a block menu
      (#11), tables (#25, #28), images (#51), callouts (#67, #68), toggles
      (#54, #58).
- [x] **Links and search** (#10), and the **importer** (#27).
- [x] **App shell**, **pages** and conflict blocks (#7), shown in the editor
      by person and device (#33).
- [x] **Databases** with table and board views, rows as pages, page
      properties (#31, #32, #44), a fixed "Name" column (#46) and card
      order (#48).
- [x] **Drag pages in the sidebar** (#62).
- [x] **Bundled Git** (#29).

## 4. Release for daily use, and an AI chat — done

The smallest thing that tests the core claim of
[product-design.md](product-design.md): someone who has never heard of git
asks an AI about their pages and has it do real work in them. One person,
one space, Claude Code on this device, no server.

### Release for one person — done

- [x] **Separate development and release builds**, a **workspace format
      version**, **releases** with **automatic updates**, a **stable
      signature without Apple**, and **logs** (#35, #37, #38;
      [apps/desktop/README.md](../apps/desktop/README.md#releases)).

### AI chat and writing commands

A simple way to use AI on the workspace before agents become files in step
5. Changes the AI makes go straight into the pages, like an edit from
another device, and the chat lists each page it touched, so they're easy to
check. Drafts with review and apply come in step 5.

- [x] **MCP server** (#79), which can also show a page in the app's
      window (#85), and does what the window does: icons, moving pages,
      files, columns and properties, views, deleting and restoring from
      the Trash (#78, #170, #210, #211, #212, #241).
- [x] **Connecting an AI** (#81): Claude, through Claude Code, in
      Settings › AI ([apps/desktop/README.md](../apps/desktop/README.md#ai)).
- [x] **Harness adapter: Claude Code** (#81, #85): questions that
      continue a conversation, tool calls with what they read or changed,
      and each run's output kept in `.docsync/`
      ([agents-design.md](agents-design.md#harnesses-claude-code-and-codex)).
- [x] **Chat window** (#85): chats with the AI, floating over the page or
      beside it, with the earlier ones to go back to
      ([apps/desktop/README.md](../apps/desktop/README.md#ai-chat)).
- [x] **Writing commands** (#88): on selected text, in the formatting
      toolbar, with the result in place as a suggestion to accept or discard
      ([apps/desktop/README.md](../apps/desktop/README.md#writing-commands)).

## 5. Agents as files

An agent becomes something that lasts: a teammate defined by files in the
space, with skills, notes, what it asks first and connections
([agents-design.md](agents-design.md)). How agents show in the window was
decided on 2026-11-30
([product-design.md](product-design.md#the-window),
[agents-design.md](agents-design.md#in-the-window)), and on 2026-12-01 the
agent became a page with its skills under it.

### First: the email agent and the video pipeline

Right after step 4 and in this order, so both can be used daily.

- [x] **Agent format.** (#157, #160) `agents/<id>/` in the docsync crate, an
      entity in sync; its tables are databases that name it.
- [x] **Agent panel.** (#161, #166) A picker with Sawyer and the space's
      agents, an "About" line, several chats answering at once.
- [x] **Making an agent by talking to it.** (#167, #171) "New agent" in the
      picker; any agent changes its own skills and notes when asked.
- [x] **Agent settings.** (#174, #178) The agent's page as an overview:
      name and icon by hand, skills and notes edited in the page editor,
      the lines on what they do always the AI's.
- [ ] **Tools and files on the device.** (#253) Today an agent's chat has only
      the space's tools: Claude Code's own (files, shell, web) are off.
      Let an agent use them, and other tools on the device, and read and
      write files outside the space, in folders it is given. Which tools
      and folders is set on the agent's page; Claude Code's permission
      requests are answered in the conversation until "Asks first" below.
      Needed to build the email agent.
- [ ] **Full-width agent chat.** A "Full width" option for the agent
      chat, as pages have one, so a long conversation can use the whole
      window rather than a narrow column. Needed to build the email agent.
- [ ] **Running an agent.** Start an agent from the panel: a skill's button
      on the pages the agent works on, "Run" on the skill's page, or a
      message to it. Its changes go
      straight in, as the chat's do, until drafts arrive below. An agent's
      scripts need the harness's own tools for files and commands, so its
      permission requests are answered in the conversation.
- [ ] **Asks first.** Every action with side effects, such as sending an
      email, waits for approval, enforced by the app: its tool makes
      something to approve, and only approving acts. "Always allow" on an
      approval lets the agent do it alone from then on; the agent page's
      "Asks first" puts it back. No rule language: finer rules wait for an
      agent that needs one
      ([agents-design.md](agents-design.md#asks-first)).
- [ ] **Connections,** for credentials: they stay in the system keychain
      and never sync. Later outside services through MCP servers, with the
      scopes the agent may use.
- [x] **Agents in the sidebar.** (#172, #173) "Agents" lists every space's
      agents; "New agent" asks which space it lives in.
- [x] **Skills as pages.** (#184, #185) An agent's skills under it in the
      sidebar, opening in the page editor; "+" makes a new one. "Run" and
      the schedule on a skill's page come with the two items they need.
- [ ] **The agent page.** A page, not tabs: its picture, name and
      description; properties in plain words (where it lives, what it asks
      first, connections, how long finished items are kept); its notes as
      the body, edited in place, with links to pages and views of its
      tables; its latest activity from the run records, so on every device,
      with "All activity". A record can be deleted by hand; pause,
      duplicate and delete in the `...` menu
      ([agents-design.md](agents-design.md#the-agent-page)).
- [x] **Inbox: items an agent reports.** (#201, PR #208)
- [x] **Inbox: one decision per item.** (#205, PR #208)
- [x] **Inbox: answer from the list.** (#206, PR #208)
- [ ] **Inbox: runs.** With "Running an agent": every run leaves an item,
      made by the app when the agent reports nothing or the run failed.
      The item says what started it and shows the run's steps, and the
      conversation beside an open item is about that item. Any device can
      cancel a run that hasn't finished.
- [ ] **Inbox: for the email agent.** With "Asks first": an item for each
      reply to approve, with sending it as its decision, and a page block,
      for a page the agent wrote. Whether many items of one kind are
      grouped, with one button for all, is decided then. Mentions and
      replies join in step 7.
- [ ] **Notes.** "Tell it why" on an item or a run adds a line to the
      agent's notes, the body of its page, which it reads at the start of
      every run. Later "Tidy up", which moves notes about one job into that
      skill as suggestions.
- [ ] **Agent data stays small.** Store what the agent made and refer to
      what it read: a draft row holds the reply and the message's id, never
      the email. Queue tables say which statuses are finished, and finished
      rows and run records are cleared after the agent's "Keep" time
      ([agents-design.md](agents-design.md#keeping-the-data-small)).
- [ ] **First agent: email.** Triage, drafts and sending after approval.
- [ ] **Schedules on one device.** A skill starts on set days and times,
      shown at the top of the skill's page.
      Each schedule is tied to a device and runs only while that device is
      on with the app open; every device shows which one, and can take the
      schedule over. A missed time is caught up once. Moved up from step 9,
      which keeps what needs a runner.
- [ ] **Video pipeline.** The pipeline's scripts, scripts for the videos
      and settings live in the agent's folder; footage and renders stay in
      an ordinary folder outside the workspace, set per device. The
      large-file store below replaces that folder later, when other spaces
      need the output (thumbnails for marketing).
- [ ] **The video draft viewer.** The first view an agent builds: a
      local folder in the window, and a player for a draft with its
      subtitles, chapters, description and thumbnails, saved back to
      the files beside it ([views-design.md](views-design.md#order)).

### More than one space

Moved up from step 7 on 2026-11-30: the Inbox has to cover every space, and
an agent in one space uses what another makes
([product-design.md](product-design.md#access-across-spaces)).

- [x] **Several spaces at once** (#126, #148, #150).
- [ ] **Reading other spaces.** An agent lives in one space and has a list
      of spaces it may read. The MCP server serves several spaces, reading
      for those on the list and writing only where the agent lives. The
      agent's skills also show on the pages it can only read, marked with
      where the result goes.
- [ ] **Links and views across spaces.** Links that carry the space's id as
      well as the page's, and views that show a table from another space,
      so one space uses what another makes without copies.

### Drafts, review and the rest

- [ ] **Harness adapter: Codex.** The second adapter, for ChatGPT, as one
      more provider in Settings › AI, so the harness is a setting on the
      agent.
- [ ] **Drafts.** Each run works on a hidden branch in its own working
      copy, so nothing changes until it is applied, and applying merges with
      the rules a sync uses ([agents-design.md](agents-design.md#drafts)).
      Whether an agent's drafts apply themselves or wait for review
      (`changes`) becomes a property on its page.
- [ ] **Sync changes.** A plain-text merge kind for code, and broader ignore
      rules with a size limit and a secrets check, which also covers what
      agents write into rows
      ([agents-design.md](agents-design.md#what-it-changes-in-the-sync-engine)).
- [ ] **A space's size.** Shown in its settings, split into pages, media,
      agent data and history, with an agent whose data grows fast pointed
      out ([agents-design.md](agents-design.md#keeping-the-data-small)).
      Folder remotes gaining a pack with every sync is #181.
- [ ] **Review and apply.** The draft's changes shown as outcomes, never as
      file paths or diffs: the agent's summary, each page with its changes
      marked, the rows added. Apply, ask for changes (the agent continues on
      the same draft) or discard
      ([product-design.md](product-design.md#drafts-and-review)).
- [ ] **Undo an applied draft.** Put back every page a draft changed in
      one step, from the git history. The per-page timeline ("Page history"
      under "Alongside") will show the agent's changes too.
- [ ] **Standard views.** Table, board and chart for an agent's own
      tables, as blocks in an Inbox item and as views on the agent's page,
      next to the queue from the Inbox above. They need the database table
      view from step 3.
- [ ] **Views over tools.** After the video draft viewer: YouTube
      analytics (tool calls, the agent's own scripts, composed views),
      then Stripe invoices (the app's own confirmation), then social media
      scheduling ([views-design.md](views-design.md#order)).
- [ ] **Workflows.** A database whose Status options are the steps, each
      with a skill attached or a person's to do: the board shows where
      every row is, and a row's page gets a step bar with the current
      step's action ([agents-design.md](agents-design.md#workflows)).
- [ ] **Large files.** A pointer in git and the bytes in a file store,
      fetched when a file is opened, so video, audio and generated images
      stay out of the repo
      ([product-design.md](product-design.md#what-stays-out-of-git)).

## 6. Search and links

- [ ] **A workspace at company size.** Done first, before the search
      index is designed. A generated workspace with about 5,000 pages,
      three years of history and the images that build up in it, to
      measure what a team will hit: joining (how long the first download
      takes, and whether a clone without the full history is needed),
      opening, the page tree, search, sync and the AI chat. What it finds
      shapes the index below and any change to the workspace format.
- [ ] **Local search.** A SQLite full-text index stored in `.docsync/`, which
      is never synced, to replace the plain scan ⌘K uses now. It covers
      every space on the device once there are several (step 5). A reverse
      link index beside it replaces the scan the backlinks use.
- [ ] **Answers with sources.** "What's our policy on X?" answered from
      the pages, with links to the pages the answer came from, across every
      space the person can open. Running the AI over the whole workspace
      for each question is too slow and costly once a workspace is large,
      so the local index gains a search by meaning, next to the full-text
      one in `.docsync/`. ⌘K, the AI chat and agents (through an MCP tool)
      all use it. Which model makes the index, and whether it runs on the
      device, is still to decide.
- [x] **Links between pages.** `[[` and a title links to a page (or makes
      one), an agent or a skill; notes and skills link to pages too; "/page"
      makes a linked page and opens it, and a link that reads the old name
      of a page, agent or skill follows a rename, wherever it's made (#232,
      PR #235).
- [x] **Backlinks.** "Linked from …" at the bottom of each page, agent
      and skill, with the sentence around each link (#236, PR #237).
- [ ] **Unlinked mentions.** A page's title as plain text in other pages,
      with "link it", below the backlinks.
- [ ] **CLI.** The same operations from the terminal and scripts, for
      developers and for the scripts in step 9.

## 7. Spaces, people and the inbox

The team joins. A company is several spaces, each a git repo with its own
list of people ([product-design.md](product-design.md#spaces)), and this
step still needs no service of our own. That shapes what is possible:
collaboration is asynchronous (changes arrive with the next sync), everyone
with access to a space sees all of it and its history (see
[sync-design.md](sync-design.md#sharing-with-other-people)), and identity is
trusted rather than verified, as in a shared folder.

Opening several spaces at once, and using in one space what another makes,
moved to [step 5](#5-agents-as-files) on 2026-11-30.

- [ ] **A company's spaces.** (#221) On GitHub the company is an organization: the
      app lists the spaces a person can open there, and creates new ones in
      it.
- [ ] **A private space** for each person, synced only between their own
      devices, for personal notes and personal agents.
- [ ] **People.** `people/<person-id>/profile.json` (name, colour, optional
      email) and a profile picture resized to a small size before it is
      saved, since git keeps every version. The id is random, not an email.
      Each device belongs to a person, and commits record the person as well
      as the device. Agents get a profile too, so their edits and comments
      show up like anyone else's. Device-only settings (theme, window,
      sidebar) stay out of the workspace. A person's favorite pages are
      already in `people/<person-id>/`.
- [ ] **Sharing.** A "Share" button that invites people to the space's
      GitHub repo, and accepting the invitation on their device. View-only
      access needs the repo to be in an organization.
- [ ] **Profiles from GitHub or GitLab.** On first sign-in, fill in the
      profile from the account (`GET /user` on GitHub, `GET /api/v4/user` on
      GitLab): name and picture, with the picture downloaded and resized like
      any other rather than linked. The workspace profile stays the source of
      truth, since not everyone signs in; later, "update from GitHub" instead
      of silently overwriting. The profile records linked accounts by their
      numeric id (`"accounts": [{"provider": "github", "id": …, "login": …}]`),
      since usernames can change, so an invited username is matched to its
      profile when that person joins. The repo's collaborator list shows who
      has access but has not joined yet, and who was removed. Signing in
      does not verify names in the history: the host knows who pushed, not
      who wrote each commit.
- [ ] **Threads on pages.** On a page or on a selection, with replies,
      resolve and reactions, and with agents taking part like anyone else.
      Stored outside the page's Markdown so pages stay clean for other tools
      and agents, one file per message so two people writing at once never
      conflict. A thread on a selection remembers its block and the quoted
      text and finds them again after edits; if the text is gone, the thread
      says so instead of disappearing.
- [ ] **Mentions.** `@` opens a menu of people and agents (also pages and
      dates) and inserts a link to the person's id. A "person" column type
      for databases, for assigning rows.
- [ ] **Tasks.** A thread with an owner, who is a person or an agent, and a
      status. "Tasks" in the sidebar shows them as a list or a board.
- [ ] **Inbox, for people.** The Inbox from step 5 also takes mentions,
      replies, changes to pages you follow and what someone else asks you
      to approve, worked out on each device after a sync, since there is no
      server to send them. They only arrive when the app syncs and nothing
      reaches a closed app; scripts (step 9) can forward them to Slack or
      email. An agent can give an item to one person, and then only that
      person has it in their Inbox.
- [ ] **What changed.** "Changed since you last looked" on pages, and a
      list of recent changes across a space, including what agents did
      without asking.
- [ ] **Recent activity on a page.** "Anna edited this 2 minutes ago" when
      you open a page someone else just changed, and faster syncing while a
      page that others edit is open, so two people editing the same page at
      once is rare and visible rather than a surprise conflict.
- [ ] **Code from other people.** An agent's skills, scripts and UI written
      by someone else, or on another device, don't run on this device until
      they are approved here, with approval tied to their contents.
- [ ] **Clear expectations about access.** The app says plainly that a
      space is shared as a whole, that anyone removed keeps the copy they
      already have, and that names and comments stay in the history. Private
      pages belong in the private space. Read-only members come from the
      sync target (read access on GitHub, a view-only folder share), and
      can't comment, since a comment is a write.
- [ ] **Protected pages.** Everyone reads the HR handbook, but only HR
      changes it. A page or section can have owners, and an edit by
      anyone else becomes a suggestion for an owner to apply, the same as
      an agent's draft in step 5 (so it needs drafts that reach another
      person's device). Git hosts can't hide part of a repository, so this
      limits who changes a page, not who sees it; what only some people may
      see still belongs in its own space. The app enforces it, and a branch
      rule on the host can back it up.
- [ ] **Internal release.** Code signing and notarization for macOS, so
      teammates can install it. Releases and automatic updates already
      exist from step 4 (and Git ships with the app).

## 8. Channels and direct messages

The first step that needs a server: a small relay
([product-design.md](product-design.md#servers)).

- [ ] **Prototype messages in git first.** This is the riskiest new piece:
      the volume, a sender going offline before syncing, and deletion, since
      history keeps everything. An append-only log per device per day keeps
      one writer per file ([product-design.md](product-design.md#chat)).
- [ ] **Relay.** One small always-on program that passes messages, presence
      and "sync now" between running apps. It stores nothing and has no
      accounts: a key kept in each space's repo lets anyone who can read
      that repo join its channel. The app works without it.
- [ ] **Channels, threads, direct messages.** Deliberately small. A channel
      is a list of threads in a space.
- [ ] **Notifications** for mentions and replies while the app is running.
- [ ] **Editing a page together.** Who is viewing a page, live cursors and
      editing a page in real time. Git cannot do this, so it runs over the
      relay, with git still the record. Moved up from "Later": in a team two
      people will type in one page at once, and conflict blocks aren't
      acceptable there.

## 9. Triggers and runners

Agents start by themselves, which needs somewhere to run while laptops are
closed.

- [ ] **Events.** The app emits an event after a change is saved (not per
      keystroke): page created, changed, moved or deleted; database row
      created, changed or deleted; sync finished (with what came in from
      other devices); conflict found or resolved; site published. Each event
      says where the change came from: this device, another device, or an
      agent.
- [ ] **Triggers.** An agent starts on an event (a message in a channel, a
      row added to a table) or when it is mentioned, and its schedules run
      while laptops are closed. One chosen machine runs each trigger, so an
      action doesn't happen once per device. (Schedules on one device with
      the app open are in step 5.)
- [ ] **Runner.** The app's core without a window, on an always-on machine
      the team owns, with agent credentials the company owns rather than
      someone's personal subscription.
- [ ] **Scripts.** Scripts in the workspace subscribe to events and get the
      event as JSON on stdin; they can call the CLI to change the workspace.
      Examples: fill in a row's "done" date, post a changed page to Slack,
      regenerate an index page.
- [ ] **Safety.** Scripts sync like everything else, so a script written on
      another device or by another person never runs until it is approved on
      this device, and approval is tied to the script's contents. Each script
      chooses which devices run it, so an action does not happen once per
      device. Changes made by a script are credited to it and do not trigger
      that script again.
- [ ] **Events in the API.** Agents and other programs can subscribe to the
      same events through MCP and the CLI.

## 10. Public release

Until here the app is for our own team. Opening it up, with a paid
subscription, adds what people without GitHub accounts need
([product-design.md](product-design.md#servers)).

- [ ] **Hosted sync.** Git over HTTPS with email accounts, as one more sync
      target ([sync-design.md](sync-design.md#sync-targets)): a thin server
      of our own, or Forgejo behind our sign-in.
- [ ] **Accounts and subscription.** Email sign-in, companies and billing.
- [ ] **Hosted runner.** Agents run for a team, with customers bringing
      their own agent login at first.
- [ ] **Phone and web.** Chat and approvals, as a thin client.
- [x] Landing page (#223): sawmill.so, in `website/`. Going live: #225.
- [x] Product name and domain: Sawmill, at sawmill.so.

## Alongside

Not on the path above. Picked up when something needs them or there is room.

### Developer essentials

- [ ] **Diagrams and math.** Mermaid code blocks drawn as diagrams, and math
      (`$…$` and `$$…$$`), both stored as plain Markdown.
- [ ] **Keyboard first.** Every action reachable from the keyboard, with a
      command menu, and an optional vim mode in the editor.
- [ ] **Open elsewhere.** "Open in terminal" and "Open in editor" for the
      workspace folder. (Instead of a terminal built into the app: developers
      already have one they like.)
- [ ] **Developer mode.** Off by default, for whoever builds the agents: a
      Files tab on an agent's page (its folder, with a view of the code),
      the raw commands and file changes in the conversation, and git
      ([product-design.md](product-design.md#developer-mode)).

### Editor and databases

Moved out of step 3 on 2026-11-28 so the agents can start sooner
([decisions.md](decisions.md#2026-11-28-agents-before-more-editor-polish)).
Picked up after the agents (steps 4 and 5), roughly in this order.

- [ ] **Selecting, copying and pasting, as in Notion.** Dragging a
      selection past the end of a block selects whole blocks, which can then
      be copied, cut, deleted, dragged or turned into another type
      together. Copying puts Markdown on the clipboard as well as rich
      text, so it pastes well in other apps. Pasting from web pages, Google
      Docs, Word and Notion keeps headings, lists, tables, links and
      images as blocks; pasted Markdown becomes blocks too, and ⌘⇧V pastes
      plain text. Pasting a link over selected text makes it a link.
- [x] **Side peek.** (#162, PR #164)
- [x] **Trash.** (#241, PR #242)
- [ ] **Navigation rules.** Decide, in one place, where the window goes when
      what it shows goes away: a page, skill or agent deleted here, by an
      agent or on another device, a workspace closed, an Inbox item
      answered, something restored from the Trash (open it, or stay?). Today
      each case has its own answer (a deleted page shows nothing, a deleted
      agent shows the next agent or the Inbox, `navigation.ts`), and some
      show an error first. Back and forward skip what's gone; check they
      agree with the rules.
- [ ] **Page history.** A timeline for each page, read from the history:
      who changed it (person, device, later agent) and when, what changed,
      and "Restore this version", which is an ordinary edit that syncs and
      can itself be undone. Rows are pages, so this covers them too.
      Undo for an applied draft (step 5) reads the same history.
- [ ] **Filters.** Each view of a database keeps a filter, for everyone,
      like its sort: conditions on columns ("Status is Needs reply",
      "Date is before today", "Checkbox is unchecked"), all of which must
      hold. Kept in the view in the page's `meta.json`. A card dragged on a
      board into a lane the filter hides disappears, as in Notion.
- [ ] **More column types.** Multi-select (tags), relation (a link to rows
      of another database, shown both ways), created time and last
      edited time. Person comes with People in step 7; formulas and
      rollups later. Each needs a merge rule in `docsync::database`
      (multi-select merges as a set) and a cell in `DatabaseCell`.
- [x] **Page icons.** (#163, #165) An icon or emoji (Microsoft's Fluent sets) or
      an uploaded image per page, picked above the title and shown in the
      sidebar, the breadcrumb and search; workspaces have one too. Still to
      do: in links in the text.
- [x] **Favorites in the sidebar.** (#204, PR #207)
- [ ] **More view types.** List and calendar, next to table and board.
- [x] **Images, the rest.** Resizing, captions, crop, expand and download
      (#90); an "Image" slash command and removing unused files (#188, PR #190).
- [x] **Emoji.** (#189, PR #197)
- [x] **Callout icons.** (#198, PR #199)
- [x] **Coloured text and backgrounds.** (#183, PR #186)

### Look and feel

- [ ] **A small family of custom illustrations.** Drawings in the style of
      the empty workspace's (`PagesArt` in Graphics.tsx): paper shapes,
      Ink outlines and one Amber detail, in both themes. For the places
      that are empty or new: search with no results, an empty database or
      board, an empty Inbox, no AI connected yet, and the first-run
      screens. Each one small, next to an action that fills the place,
      and still for people who asked for less motion.
- [ ] **The first five minutes.** The first-run screens lead with what a
      person can do, not with where the files go: a few good starting
      points (a project hub, meeting notes, a personal space) made as
      real pages to keep or delete, and syncing set up when they want it.
      The first page they see sets the standard for the rest.
- [ ] **Back where you were.** Each page keeps its scroll place for the
      session already (pageScroll.ts); the cursor and selection come back
      too. And the page you leave stays on screen until the next one is
      read, rather than a blank page in between.

### History

Git already has every version. Trash and page history are under "Editor
and databases" above, undo for an applied draft in step 5, "What changed"
in step 7.

- [ ] **Clearing history.** Start the history again from the current pages:
      one commit with no parents, and a "history was reset" marker that other
      devices follow by adopting the new start and replaying only their
      unsynced edits as file changes (a merge would bring the old history
      back, since unrelated histories merge). The remote has to forget too:
      delete the old objects from a folder remote (its cloud service may still
      keep them in its trash or version history for weeks), and on GitHub
      recreate the repository, since a force-push leaves old commits
      reachable for a while. So this is housekeeping, not a promise that
      text is gone everywhere; for that, start a fresh workspace from the
      current pages and delete the old remote and copies.
- [ ] **Compacting folder remotes.** Git's own cleanup is off in a folder
      remote, because repacking while another device is mid-upload could lose
      data, so it gains a small pack per sync. Compact it once every device's
      latest work is fully present.

### Publish to a static site

- [ ] **Build.** Turn a chosen page tree into a static site (HTML, CSS and
      assets) on the device. Only the pages chosen are published.
- [ ] **GitHub Pages.** Push the built site, with a `.nojekyll` file, to a
      separate public repo (for example `username.github.io`), never the
      workspace repo, which stays private. Turn on Pages through the GitHub
      API with the same sign-in as sync. No GitHub Actions needed.
- [ ] **GitLab Pages.** The same, plus a small `.gitlab-ci.yml` whose `pages`
      job only copies the built files (GitLab always deploys Pages from CI).
- [ ] **Without a git host.** For workspaces synced through a cloud folder:
      direct upload to Cloudflare Pages or Netlify.

## Later

Ideas we want, in roughly this order, once the steps above are done.

- **Runnable code blocks.** A run button on shell code blocks, with the
  output shown in the page, for runbooks.
- **More AI providers.** Open-weight models that run on the device or on
  a server of your own, and image generation models, each as one more
  provider in Settings › AI
  ([apps/desktop/README.md](../apps/desktop/README.md#ai)).
- **GitLab sign-in.** The same as GitHub's (`read_user`), for workspaces
  kept on GitLab.
- **Signed commits.** Signing with each person's key, so names in the
  history can be verified.
- **Sharing cloud folders from the app.** The Share button for a cloud
  folder workspace: macOS's share window for iCloud Drive, and for Dropbox
  and OneDrive (which have no such API) showing the folder with a hint to
  share it there. Until then people share the `.docsync` folder from the
  cloud service themselves, and joining already finds it.
- **Docs in code repos.** Edit a code repo's `docs/` folder or README in the
  app, working on a branch and opening a pull request instead of syncing to
  `main`.
- **Embeds.** Pasting a link to a video, design or document (YouTube,
  Loom, Figma, Google Docs) shows it in the page. Stored as the plain link
  on its own line, so the Markdown stays readable elsewhere.
- **Admin basics.** For whoever runs a company's spaces:
  - **Activity log export.** Who changed what and when, across a space,
    read from the history and saved as a CSV file.
  - **Backup.** The whole space, with its history, saved as one file (a
    Git bundle), and a new workspace joined from that file to restore it.
  - **Offboarding.** Removing a person from every space in one step, with
    a reminder that the copy on their devices stays with them.
