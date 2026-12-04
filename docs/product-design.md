# Product design: a workspace for a company's people and agents

**Status: being designed.** Pages, sync ([sync-design.md](sync-design.md))
and a first AI chat are built; nothing else here is. This records the
direction, what has been decided, the design proposed to go with it, and the
questions still open, so the discussion can continue later.

## The idea

The app grows from a note-taking app into the place a company's team works,
with agents doing much of the work. It merges three things:

- **Notion:** pages and databases, to organize what the company knows.
- **Slack or Teams:** channels and messages, to talk in text.
- **T3 Code:** agents that work in a Git repository, each in its own copy,
  with the result reviewed before it lands.

T3 Code works well for developers, but most people have no idea how to deal
with pull requests and merges, and it has no place for notes or for a team's
conversation. The app keeps what makes that way of working effective
(isolation, review, history) and hides the machinery.

Everything lives in Git repositories the company owns, except large files
such as video and audio. Agents come from the harnesses people already use
(Claude Code, Codex) and work in those repositories on the company's tasks
and projects. Most of this is invisible to the people using it, who are no
longer only developers.

## Decided so far

Decided on 2026-11-25:

- **Everything in Git, except large files.** Pages, tables, messages, tasks
  and agent definitions are plain files in Git. Video, audio and other large
  files stay out ([What stays out of Git](#what-stays-out-of-git)).
- **The machinery stays invisible.** Nobody using the app deals with
  commits, branches, pull requests or merges, and the interface doesn't use
  those words.
- **A company is several repositories,** called spaces, each with its own
  list of people. What one space needs from another must not turn into
  copies everywhere ([Spaces](#spaces)).
- **Agent and task.** The bundle of instructions, rules, connections and
  files that used to be called a task is an **agent**
  ([agents-design.md](agents-design.md)). A **task** is a piece of work
  owned by a person or an agent.
- **No server for now.** The next steps are built without one, and a server
  is added later ([Servers](#servers)).
- **Internal first, and cheap.** The first version is for our own team. It
  may open to the public later, with a paid subscription.

Decided on 2026-11-30, when the window was worked out for agents:

- **Three columns, each with one job:** where things are, the thing itself,
  and the conversation about it ([The window](#the-window)).
- **Inbox and Agents above the page tree, and every space listed below
  them,** all open at once. No switching between spaces.
- **One conversation with any agent.** The AI chat becomes the agent panel,
  and what it is today becomes a built-in agent, Sawyer.
- **An Inbox early,** for what agents need from you and what they did.
- **An agent lives in one space and can read others**
  ([Access across spaces](#access-across-spaces)).

What was decided about agents themselves that day (skills as buttons, notes
for feedback, schedules on one device, workflows) is in
[agents-design.md](agents-design.md#in-the-window).

Decided earlier and still standing: the app always owns syncing
([sync-design.md](sync-design.md)), credentials are never synced, and agents
run on the user's own Claude Code or Codex rather than an agent we ship
([agents-design.md](agents-design.md#decided-so-far)).

The rest of this document is the design that goes with those decisions.
Apart from the parts named above, it is proposed and hasn't been confirmed
point by point.

## The model

Three nouns:

- **Pages:** what the company knows, as pages and tables. As today.
- **Threads:** where people and agents talk. A channel is a list of
  threads, a comment on a page is a thread, and a task is a thread with an
  owner and a status. Mention an agent in a thread and it does the work,
  then posts its changes for review in that same thread.
- **Agents:** teammates with a page of their own, defined by files in a
  space. The page's properties say what the app lets them do (what they ask
  first, their connections), its body is their notes, with links to the
  ordinary pages they should follow, and their skills are pages under it
  ([agents-design.md](agents-design.md#the-agent-page)). A **skill** is one
  job an agent can do, such as "Check the hook": a Markdown file to read,
  and the button that starts it. Which harness runs an agent is a setting
  on it; the app enforces what it asks first, not the harness.

The thread is what the three products share. In Slack it's a conversation,
in T3 Code it's a conversation with an agent that ends in a pull request,
and in Notion it's the comments on a page. One kind of thread, which people
and agents both take part in and which can end in changes to review, covers
all three. Chat, comments and agent runs are then views of the same thing
rather than three products side by side.

Threads between people come with step 7. Until then the conversation with an
agent is the chat in the side panel ([The window](#the-window)), which is
what a thread with an agent will look like.

## The words people see

| Git | What people see |
|---|---|
| Repository | A space (Marketing, Finance, Private) |
| Commit, push, pull | Nothing, just "Synced" |
| Branch and worktree | Draft |
| Pull request | Changes to review |
| Merge | Apply |
| Revert | Undo |
| Log | History |

A developer mode can show files, Git and an agent's raw steps, for whoever
builds the agents. It's off by default.

## Spaces

A **space** is one Git repository: what [sync-design.md](sync-design.md) and
the code call a workspace. A **company** is a set of spaces. Git hosts grant
access per repository, so a space is also a list of who may see it.

- **A space is an access list, not a department.** If the same people may
  see video production and marketing, those are two sections of one space.
  A separate space is only for a different list of people: Finance, or
  Content if freelance editors work in it and shouldn't see the rest.
- **Everyone has a private space,** synced only between their own devices,
  for personal notes and personal agents.
- **On GitHub the company is an organization,** and its spaces are the
  organization's repositories that carry the `sawmill-workspace` topic.
  The app lists the ones a person can open; the rest are invisible to them.
  A free organization allows unlimited private repositories and
  collaborators.

### Access across spaces

Different parts of a company need each other's work: marketing needs the
scripts and thumbnails that video production makes. Nothing is copied for
that. Each thing lives in one space and other spaces refer to it, in three
layers:

1. **Fewer spaces.** Most of the need disappears when sections that the
   same people may see share a space.
2. **People belong to several spaces.** Marketing gets access to Content,
   the space for video work, and each person's app holds every space they
   belong to, so search covers all of them. Marketing's pages then refer to
   things instead of holding them:
   - A **link** stores the space's id and the page's id, so it always opens
     the current version. Someone without access sees where the page lives,
     not its content.
   - A **view** shows a table from another space inside a page, filtered.
     The rows stay where they are.
   - **Files** such as thumbnails are linked the same way, and the bytes
     are stored once.
3. **An agent lives in one space and can read others** (decided on
   2026-11-30). It writes only in the space it lives in, and its reading
   list names the spaces it may read. It runs with the access of whoever
   started it, so it never reads more than that person can.

The example, set up this way:

| | Content | Marketing |
|---|---|---|
| Holds | A Videos table, the scripts, the thumbnails its agents generate | A Social posts table and campaign pages |
| People | The video team and freelance editors; Marketing can open it | The marketing team |
| Agents | Script and thumbnail agents | A Social agent that reads Content |

Marketing's week page shows a view of the videos about to publish. The
Social agent reads a video's script and thumbnails in Content, and writes
posts in Marketing that link to the thumbnail. Nothing in Content changes.

The Social agent's skills also show on the pages it can only read, since the
moment to ask for posts is while looking at the script. On a video's page in
Content, "Write social posts" is there, marked with where the result goes:

```text
| Content / Videos / Ep. 42      | Social                  v |
|                                | About: Ep. 42             |
| # Git worktrees explained      |                           |
|                                | [Write social posts]      |
|                                |   adds to Marketing       |
```

The posts arrive as an Inbox item labelled Marketing. From Marketing the
same skill starts the other way round, by picking the video.

Rules that go with it:

- **One space to write in.** A run then stays one change, with one review
  and one undo, and what an agent can change fits in a sentence ("changes
  Marketing only"). If a video's page should show whether it has posts, it
  gets a view of Marketing's table for that video; the rows stay in
  Marketing.
- **Who sees the agent.** Someone who is only in Content never sees the
  button: the agent's files aren't on their device. Someone who is only in
  Marketing sees the agent, which says it needs access to Content.
- **Changing pages outside its own space: not yet.** A personal agent that
  works on shared pages would need it. The idea for it: an agent acts alone
  only in its own space, and anywhere else it can read it only proposes,
  as suggestions on the page that the person accepts. Set aside on
  2026-11-30 until a real case needs it.
- **Part of a space.** If Marketing may see only part of Content, that part
  moves to a space both can read. It is a move, not a copy.
- **Leaving a restricted space.** An agent that reads a restricted space
  and writes to a wider one always needs review, so a person approves what
  leaves.
- **Records.** A published post pins the version of the thumbnail it went
  out with. That is a reference to a version, still not a copy.

Limits:

- **View-only means no comments.** A comment is a write to the repository.
  For colleagues, edit access with history and undo is the simpler choice;
  view-only is for outsiders.
- **View-only needs a GitHub organization.** On a personal account every
  collaborator can also write.
- **Not Git submodules or mirrored folders.** Submodules don't change who
  can read what, and mirrors are the copies this avoids.

What this adds to the build: the app opens several spaces at once (today
one), every space gets a stable id, and links, views and agent runs carry
that id. The workspace's tools for the AI (the MCP server) serve several
spaces too: reading for the spaces on an agent's list, writing only where
it lives ([roadmap step 5](roadmap.md#5-agents-as-files)).

## Drafts and review

An agent never works in the files people are editing. Each run gets a
**draft**: its own copy of the space, on a hidden branch
([agents-design.md](agents-design.md#drafts)).

- **Nothing changes for anyone else until the draft is applied.** Several
  agents can work at once, and a bad run is discarded without a trace.
- **A run ends with changes to review,** which reach the person through
  the Inbox. Review shows outcomes in the main area, with the run's
  conversation beside it: the agent's own summary first, then each page
  with its changes marked, the rows added to a table, the emails that will
  go out. Never file paths or diffs.
- **Three answers.** Ask for changes is a reply in the conversation, and the
  agent continues on the same draft. Apply makes the changes real, merged
  with the same rules as a sync. Discard drops them. An applied change can
  be undone from History.
- **The agent's properties decide who applies.** A draft from an agent
  whose changes apply themselves does so, and is listed under what agents
  did without you. Anything with an effect outside the space, such as
  sending an email, asks first until a person allows it, and the app
  enforces that ([agents-design.md](agents-design.md#asks-first)).
- **Nobody judges a shell command.** Most people can't answer "allow this
  command?". Agents run sandboxed under rules set up front, and ask only
  about effects outside the space.

## The window

Decided on 2026-11-30. Each of the three columns has one job:

- **Left: where things are.** Search, Inbox and Agents, then every space
  with its page tree.
- **Middle: the thing itself.** One at a time: a page, a database, the
  Inbox, an agent.
- **Right: the conversation about it.** A conversation with an agent, in the
  panel that is the AI chat today.

What is open in the middle decides what the conversation is about. With a
script open, the agent works on that script. With an agent open, the
conversation changes how that agent works. The message box says which:
"About: Ep. 42" or "Improving: Script coach". Either way it is the same
conversation and the same message box: an agent asked to work differently
from now on changes itself wherever it is (decided on 2026-12-01).

```text
+--------------+--------------------------------+---------------------+
| Search       | Content / Videos / Ep. 42      | Script coach      v |
| Inbox      3 |                                | About: Ep. 42       |
| Agents     * | # Git worktrees explained      |                     |
|              |                                | [Check the hook]    |
| v Private    | Hook                           | [Tighten the intro] |
|     Journal  | Most developers have never...  | [Title ideas]       |
| v Content    |                                |                     |
|     Videos   |                                |                     |
|       Ep. 42 |                                |                     |
| > Marketing  |                                | Ask Script coach... |
| Synced       |                                |                     |
+--------------+--------------------------------+---------------------+
```

### The sidebar

- **Inbox and Agents are single rows above the spaces,** and cover all of
  them: one Inbox with one count, and one list of agents grouped by space.
  There is no "Agents" row inside each space, which would add a row per
  space to the tree.
- **Favorites come first,** above Agents: the pages a person starred in
  the title bar, from every space in one list, and no row at all while
  there are none. They are the person's own, and the same on all their
  devices: each workspace keeps them in a file per person
  ([sync-design.md](sync-design.md#on-disk-format)).
- **Every space is listed, one below the other,** each with its page tree,
  all open and syncing at once. Nobody switches between spaces. The Inbox
  needs this: with one space open at a time it could only show that space's
  items, and a scheduled run in another space would go unseen. Each space's
  row has its menu (rename, a database, importing, settings, deleting), and
  "Add workspace…" ends the list.
- **Agents' files stay out of the page tree.** The `agents/` folders never
  show in it, and neither do an agent's own tables, which show as views in
  the agent's page. Under Agents, each agent lists its skills as pages
  under it, with "+" for a new one (decided on 2026-12-01,
  [agents-design.md](agents-design.md#skills)).
- **The Trash is the last row,** under the spaces: one list of what was
  deleted in every space, by a person or an agent, to restore or delete
  forever, or "Empty Trash" for all of it
  ([sync-design.md](sync-design.md#the-trash)). Deleting a page or a skill
  doesn't ask first, as it can be restored; an agent, with all it holds,
  does.
- **The sync status stays one calm line.** A space with a problem gets a
  mark on its own row.
- **Later:** Tasks joins Inbox and Agents when people do (step 7), and each
  space's channels and the direct conversations come with chat (step 8).

### The agent panel

- **Today's AI chat, with a picker for who you're talking to.** On a page,
  the picker lists the agents that live in the page's space or can read it.
- **Sawyer,** the assistant, is built in and is what the chat is today. It belongs
  to no space and works in the space of whatever is open.
- **Skills show as buttons.** On the pages an agent says it works on, its
  skills are buttons in the panel, and one click starts the job on that
  page. Elsewhere the agent is picked in the panel or with `@`
  ([agents-design.md](agents-design.md#skills)).
- **One message box,** with `@` for an agent (later a person) and `[[` for a
  page. Work starts by writing to someone.
- **Several conversations at once.** A run carries on when you go to
  another page, and the Agents row shows a mark while one is working.

### The Inbox

One Inbox for every space, with each item labelled with its space. An item
is what an agent has for a person:

- a decision, such as an email to send or a choice between two openings,
  answered right in the Inbox's list, or in the item opened for its full
  context, on any device;
- work that finished, with what it did in plain words, including what it
  did without asking;
- a run that failed.

An item belongs to its agent (decided on 2026-12-01,
[agents-design.md](agents-design.md#inbox-items)):

- **The agent writes it as a report,** made of blocks the app draws:
  text, a few numbers, a page with its changes marked. Which blocks
  depends on the work it did. A report is data and never code.
- **One decision per item,** answered in a click or two: options to
  choose from, or something to agree to. The answer goes straight to the agent,
  which carries on from it, so nobody opens a conversation to approve
  something. Two decisions are two items. What the agent recommends is
  chosen already, and one button in the Inbox sends what's chosen in all
  of them.
  When no option will do, the item starts a conversation with its agent.
  A round of decisions is answered from the list, by mouse or keyboard,
  and an answer can be taken back for a few seconds.
- **Every item gives its context:** what started it, what it is about,
  why it needs you and why the agent did what it did. Nobody has to open
  the conversation to understand an item.
- **The agent keeps it up to date.** A later run updates an item, or
  withdraws it when nothing in it needs a person any more. If nobody looks
  between two runs of the email agent, the Inbox shows the replies that
  still wait, and not the one that was answered from a phone meanwhile. An
  updated item says what changed and when.
- **An update never undoes what a person did:** an item that was answered
  or marked done stays so.

Opening an item puts it in the middle, with the conversation about it
beside it. Items that are done leave the Inbox and stay in the agent's
activity; one that's done is never opened again, and news about it makes a
new item. Items sync, so they show the same on each device, whichever one
the run was on, and an item marked done on one device leaves the Inbox on
the others.

In a shared space everyone sees every item. Later an agent can give an item
to one person, and then only that person has it in their Inbox.

Where agents do the routine work, approving and answering is most of what
people do, so this is the screen to get right. When people join (step 7) it
also takes mentions, replies, changes to pages you follow and what others
ask you to approve.

### An agent's page

"Agents" opens the list of agents, and each agent opens as a page in the
middle. It says in plain words what the agent may do: what it does alone,
what it asks first, its connections, when it starts and where it runs, with
its skills, its recent activity and the feedback it was given
([agents-design.md](agents-design.md#the-agent-page)).

### Developer mode

Off by default. It adds a Files tab to an agent's page (the agent's folder,
with a view of the code) and shows the raw commands and file changes in the
conversation. With the files in the middle and the conversation beside
them, that is the layout T3 Code has, for whoever builds the agents.

## Chat

Channels belong to a space, and there are direct conversations between
people and with agents. Chat stays deliberately small: channels, threads,
direct messages and mentions. The value is in threads that do work, not in
matching Slack.

- **Git is the record.** Messages are files in the space, so an agent can
  read the discussion behind a request, and they're owned, searched and
  backed up like everything else. Proposed: an append-only log per device
  per day, so every file has one writer and messages never conflict, the
  rule folder remotes already follow
  ([sync-design.md](sync-design.md#cloud-folder-remotes)).
- **Delivery needs a relay.** GitHub recommends at most
  [6 pushes a minute per repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits),
  so a message can't be a push. Messages travel through the relay
  ([Servers](#servers)) and the existing sync writes them to Git in
  batches.
- **Before the relay exists,** threads on pages and tasks work with
  ordinary sync: a reply arrives with the next sync. That is enough for
  work with agents, not for chat.

## Servers

Decided: none for now. There are three separate jobs, and each arrives at
its own time:

| Job | What it does | When |
|---|---|---|
| Git hosting | Stores the repositories and decides who can open each | GitHub, built. Our own hosting with email accounts comes with a public release |
| Relay | Passes messages, presence and "sync now" between running apps | With chat |
| Runner | An always-on machine where agents run on a schedule | With triggers |

**The relay** is one small always-on program. It stays optional: without it
the app falls back to timed sync, and Git remains the only store, so losing
the relay loses nothing. It stores nothing and has no accounts: a key kept
in each space's repository lets anyone who can read that repository join
its channel and decrypt it.

**Hosted Git** is only needed for people without GitHub accounts. When the
app goes public, the relay's program gains email accounts, billing and Git
over HTTPS (a thin server of our own, or Forgejo behind our sign-in). The
app doesn't change, since it already syncs with any Git remote. GitHub's
guidance on pushes also means GitHub only stretches to a small team.

Rough costs, at prices of November 2026:

| Stage | What runs | Per month |
|---|---|---|
| Agent work from pages, spaces, inbox | GitHub, and each person's own Claude Code or Codex | Nothing |
| Internal chat | The relay on one small server | About €5 to €10 |
| Internal schedules | Agents on that server or an always-on computer at the office | No extra hosting, plus model usage |
| Public | Accounts, billing, hosted Git, relay, file storage, backups | Roughly €30 to €80 to start (an estimate) |

For large files, GitHub's large-file storage includes 10 GiB, then costs
$0.07 per GiB a month plus $0.0875 per GiB downloaded. A storage bucket is
about $7 to $15 per TB a month, which is cheaper for video.

The real costs are elsewhere:

- **Model usage** is billed by each person's Claude or Codex plan, not by a
  server of ours, and scheduled agents will cost more than all the hosting.
  A public version starts with customers bringing their own agent login, so
  their usage is never ours to pay.
- **Responsibility.** Holding other companies' data means owing them
  security, backups, uptime and GDPR paperwork. That is the main cost of
  going public.

## Where agents run

- **This device,** with the person's own agent login, for work they
  start and for schedules, each tied to one device that runs it while
  the app is open there ([agents-design.md](agents-design.md#schedules)). This is all there
  is until runners.
- **A team runner:** the app's core without a window, on an always-on
  machine the team owns, for schedules that must run while laptops are
  closed and for triggers. It needs agent
  credentials the company owns rather than someone's personal subscription,
  and a place to keep shared connections.
- **A hosted runner:** the same, run for the team, with a public release.

## What stays out of Git

- **Large files** such as video and audio. Git keeps a small pointer and
  the bytes go in a file store, fetched when someone opens the file. Not
  designed yet. GitHub's large-file storage follows repository access with
  nothing extra to build; a storage bucket is cheaper for video.
  Until then, a folder can sit outside the space, in a place set per
  device, and views show it ([views-design.md](views-design.md#views-over-content)).
- **Credentials.** In the system keychain, per person and device
  ([agents-design.md](agents-design.md#decided-so-far)).
- **Device-only state:** caches, run logs and the search index, in
  `.docsync/`.
- **Data that can be fetched again,** such as an inbox or raw statistics
  ([agents-design.md](agents-design.md#three-kinds-of-content)).

## Order

The build order is in the [roadmap](roadmap.md), steps 4 to 10. It starts
with asking an agent from a page: one person, Claude Code on this device,
no server. That is the smallest thing that tests the core claim,
that someone who has never heard of Git can hand real work to an agent and
approve the result. Our own team is the first customer, replacing its Slack
and Notion use one step at a time.

## Risks and open questions

- **Scope.** These are three mature product categories. Chat has to stay
  small, and every step has to be useful to our own team on its own.
- **Chat in Git** is the riskiest new piece: the volume, a sender going
  offline before their messages are synced, and deletion, since history
  keeps everything (which matters for privacy rules and for how long a
  company wants to keep messages). Prototype it before committing to it.
- **Two people in one page.** In a team tool two people will type in the
  same page at once, and conflict blocks won't be acceptable there. Live
  co-editing over the relay moves up from "Later"
  ([roadmap step 8](roadmap.md#8-channels-and-direct-messages)).
- **Direct messages and private channels** each need a space of their own,
  since access is per repository. That is cheap on our own hosting and
  awkward on GitHub.
- **A review someone else has to approve** must reach their device, so a
  draft's branch has to sync too. The first step, with one person on one
  device, doesn't need it.
- **How threads and tasks are stored:** the files, and how a thread stays
  attached to a selection in a page
  ([roadmap step 7](roadmap.md#7-spaces-people-and-the-inbox)).
- **Sandboxing.** How an agent's commands and file access are confined on a
  person's device (the harness's own sandbox, or one of ours), so that
  nobody has to judge a command.
- **Team credentials.** Where a runner keeps the credentials and
  connections the company owns, since the keychain is per person and
  device.
