# Agents: doing work in a space

**Status: being designed.** Of what is here, the files an agent is made
of ([The format](#the-format)) and the agent panel, where an agent is
talked to, made and changed, are built. This records the format of an agent, how agents
show in the window, what has been decided so far, and the questions still
open, so the discussion can continue later. The direction it belongs to is
in [product-design.md](product-design.md).

Until 2026-11-25 this document called the bundle it describes a "task". It
is now an **agent**, and a **task** is a piece of work owned by a person or
an agent ([product-design.md](product-design.md#the-model)).

## The idea

Pages and databases stay central, as in Notion, but agents also do actual
work: handle email, analyse a YouTube channel, show the state of the
business' finances, track a team's KPIs.

The unit for that is an **agent**: a teammate with a profile, defined by
files in a space, that bundles

- skills: the jobs it can do, one procedure each;
- notes: what holds for all its work, the feedback it was given and links
  to the ordinary pages it should follow;
- what it asks first: the actions that wait for a person, enforced by the
  app;
- connections to outside services;
- views: interfaces built for its work, mostly from standard components
  the app supplies ([views-design.md](views-design.md));
- a folder with the code, settings and assets it needs.

A harness (the user's own Claude Code or Codex) runs the agent and develops
it further.

The app provides the structure, so agents fit into the interface: a page
per agent, its skills as buttons beside the pages it works on, an Inbox for
what needs a person, and a lower-level view of the agent's files in
developer mode ([In the window](#in-the-window)).

## Decided so far

- **The app is always responsible for syncing.** Agent folders sync like
  pages, invisibly. Nobody using the app deals with branches, pull requests
  or merges. (A run does use a hidden branch underneath, see
  [Drafts](#drafts).) Real software projects stay in their own repos,
  outside the spaces (see "Docs in code repos" in the
  [roadmap](roadmap.md#later)).
- **An agent lives in one space and can read others** (the reading was
  decided on 2026-11-30). It lives in the space the user puts it in, and
  everyone with access to that space sees it, its files and its synced data
  (a space is the unit of sharing, see
  [product-design.md](product-design.md#spaces)). A personal agent lives in
  the person's private space. It writes only where it lives, and nothing is
  published or copied between spaces: what it makes links to what it read
  ([product-design.md](product-design.md#access-across-spaces)).
- **Credentials are never synced.** They stay in the system keychain, per
  person and device. An agent that needs credentials the user doesn't have
  shows that it can't run for them and offers to connect; everything else
  about the agent still works.
- **Schedules start small** (changed on 2026-11-30; before, every run
  started from a person until runners existed). A run starts from a person,
  with a skill's button or a message to the agent, or on a schedule. A
  schedule is tied to one device, runs only while that device is on with
  the app open, and every device shows which one it is
  ([Schedules](#schedules)).
  Events, and runs while every laptop is closed, come with runners
  ([roadmap step 9](roadmap.md#9-triggers-and-runners)).
- **A skill is both the instruction and the button** (2026-11-30): a
  Markdown file to read, and what starts the job. It has an id that never
  changes and a title, which is the label used everywhere
  ([Skills](#skills)).
- **Every run leaves a record that syncs** (2026-11-30), so each device
  shows what happened, not only the one the run was on, and the Inbox is
  the same on all of them. How long records are kept is a setting, and one
  can be deleted by hand. A run finishes on the device it started on, and
  any device can cancel it
  ([Runs and the Inbox](#runs-and-the-inbox)).
- **An Inbox item belongs to its agent** (2026-12-01). It is a file of its
  own, which the agent writes as a report made of blocks the app draws: no
  code. A later run updates or withdraws it, so it shows the latest state.
  It carries at most one decision, answered in the item by choosing or in
  a few words, which go straight to the agent
  ([Inbox items](#inbox-items)).
- **Feedback goes into the agent's notes** (2026-11-30), which it reads at
  the start of every run, so it works from the next run. Folding the notes
  into the skills happens later, with the person ([Notes](#notes)).
- **An agent is a page with its skills under it** (2026-12-01), the way a
  Notion page has properties, a body and pages under it. Its properties say
  what it may do, its body is its notes, and its skills are pages under it
  in the sidebar ([The agent page](#the-agent-page)).
- **Rules are what it asks first** (2026-12-01): a property on each action
  with side effects, which the app enforces, not text the agent reads.
  Every such action asks first until a person allows it
  ([Asks first](#asks-first)).
- **Agent data stays small** (2026-12-01): store what the agent made and
  refer to what it read, and clear finished rows after a set time
  ([Keeping the data small](#keeping-the-data-small)).
- **One conversation with any agent** (2026-11-30). The AI chat becomes the
  agent panel, and what it is today becomes the built-in assistant,
  Sawyer ([product-design.md](product-design.md#the-agent-panel)).
- **Workflows are databases** (2026-11-30, to build later): the options of
  a Status column are the steps, and a step can have a skill attached
  ([Workflows](#workflows)).
- **Agents run on the user's own Claude Code or Codex**, connected the way
  T3 Code does it, not an agent we ship. Which harness runs an agent is a
  setting on it, so others can follow.

## Example agents

Four real agents, used to work out the format. Each stresses something
different.

| Agent | What it does | What it adds to the format |
|---|---|---|
| **Email** | Triages the inbox, drafts replies, sends them after approval | Actions with side effects, approval, sending exactly once, mail that must not land in git |
| **YouTube** | Channel stats and recommendations for what to do next | Time series, charts, the agent producing structured rows (recommendations with a status), not just prose |
| **Moneybird** | An overview of the business' finances | Read-only access enforced by the app, sensitive data |
| **Team KPIs** | A dashboard of the team's KPIs, updated by the team | Several people writing at once, values coming from other agents |

None of the four needs a custom UI. Between them they need an approval queue,
a table or board, a chart, metric tiles, a recommendation list and a report.
So standard components come first, and a custom view is the exception.

The first one to build is **email**: it forces connections, an action that
needs approval, device-only data and a standard view early. The others mostly
reuse that.

## The format

Built on 2026-11-30 in the `docsync` crate (`crates/docsync/src/agent.rs`):
reading and writing agents, skills, notes and run records. Nothing writes
run records yet.

```text
agents/<agent-id>/
  agent.json                     manifest: name, description, icon, ...
  skills/<skill-id>/SKILL.md     agent instructions, one job each, with
                                 the files they point to beside them
  notes.md                       feedback, read at the start of every run
  runs/<run-id>.json             what each run did, one file per run
  inbox/<item-id>.json           what it has for a person, one file per
                                 item, updated by later runs
  views/<view-id>/               its views (views-design.md)
  scripts/  assets/              the agent's own; an uploaded icon goes in
                                 assets/
databases/<db-id>/schema.json    its own tables: "agent": "<agent-id>"
.docsync/agents/<agent-id>/      this device's own, never synced
```

- **An agent's id is random,** like a page's, so renaming it edits one
  field, and two agents made on two devices never share a folder.
- **An agent is an entity,** like a page or a database: deleted on one
  device while something in it changed on another, it comes back whole.
- **Its own tables are ordinary databases** (decided on 2026-11-30), rows
  and all, whose `schema.json` names the agent. So they read, merge and
  show like any other, and the MCP tools already work on them. The earlier
  sketch kept them in the agent's folder with rows as JSON files there,
  the row format from before rows were pages.
- **Device-only state** (caches, a run's raw output, temp files, downloaded
  mail) goes in `.docsync/agents/<agent-id>/`, which never syncs. Data that
  can be fetched again, such as the inbox, is kept there, so no table needs
  a sync setting.
- **No new workspace format.** The folder is new, and an older version
  syncs its files as it does any other; it just doesn't restore a deleted
  agent whole.

A run's record, written by the device it runs on; any device may later
cancel it, a field of its own, so those writes merge:

```json
{
  "device": "<device-id>",
  "id": "<run-id>",
  "person": "<person-id>",
  "skill": "triage",
  "started": 1764489600,
  "status": "needs-you",
  "summary": "23 new: 14 archived, 6 drafts, 3 for you"
}
```

`status` is `working`, `needs-you`, `done`, `failed`, `stopped` or
`cancelled`; `ended` comes with the end; `asked` holds what a person asked
when no skill was named; no `person` means a schedule started it. Times are
seconds since 1970, as commits have. Fields this version doesn't know stay
when a record is written again, so the steps, closing answer and changed
pages can join when running agents need them. Whether a person has dealt
with it isn't in the record: that is on the Inbox item
([Inbox items](#inbox-items)).

The manifest for the email agent, as a sketch. Of its fields, the app reads
`name`, `description` and `harness` so far; the rest stay as written until
the steps that use them:

```json
{
  "actions": {
    "send": {"asks_first": true, "connection": "mail"}
  },
  "changes": "apply",
  "connections": {
    "mail": {"kind": "mcp", "scopes": ["read", "draft", "send"], "server": "gmail"}
  },
  "description": "Triages the inbox and drafts replies",
  "harness": "claude-code",
  "id": "<agent-id>",
  "keep_finished": "90d",
  "name": "Email",
  "schedule": [
    {
      "days": "weekdays",
      "device": "<device-id>",
      "skill": "triage",
      "times": ["08:00", "16:00"]
    }
  ],
  "views": [
    {"database": "<drafts-db-id>", "filter": {"status": "draft"}, "type": "approval-queue"}
  ]
}
```

What the parts are for:

| Part | Purpose |
|---|---|
| `name`, `description` | Who the agent is, with a picture in `assets/` |
| `harness` | Which harness runs it: `claude-code` or `codex` |
| skills | `SKILL.md` files in the open Agent Skills format, so they also work in Claude Code and Codex outside the app. Each is one job, with an id and a title, and shows as a button ([Skills](#skills)) |
| notes | `notes.md`, in plain Markdown: what holds for all its work, the feedback people gave, and links to the ordinary pages it must follow. A handbook page on refunds is then documentation for people and an instruction for the agent at once ([Notes](#notes)) |
| runs | A record of each run, written by the device it ran on ([Runs and the Inbox](#runs-and-the-inbox)) |
| inbox | Its Inbox items: what it has for a person, as a report it keeps up to date ([Inbox items](#inbox-items)) |
| `connections` | External services and the scopes the agent may use. MCP servers are the likely mechanism. Credentials live in the keychain, never here |
| tables | Its data: databases whose `schema.json` has `"agent"` set to its id, not listed in the manifest |
| `actions` | Anything with side effects, with whether it asks first (`asks_first`, true until a person allows it, [Asks first](#asks-first)) |
| `changes` | Whether the agent's changes to the space apply themselves (`apply`) or wait for a person (`review`). Comes with drafts ([Drafts](#drafts)) |
| `reads` | Other spaces the agent may read, by id. Not used by this one |
| `keep_finished` | How long finished items are kept: run records and the finished rows of its queue tables. `7d`, `30d`, `90d`, `1y` or `always` ([Keeping the data small](#keeping-the-data-small)) |
| `schedule` | When it starts by itself: a skill by its id, days and times, and the device that runs it. Shown on the skill's page ([Schedules](#schedules)) |
| `works_on` | The pages and databases where its skills show as buttons, in its own space or one it reads. Not used by this one |
| `views` | Standard components bound to the agent's databases. Its own views are in `views/` ([views-design.md](views-design.md)) |

`harness`, `changes` and `reads` were added on 2026-11-25 with the
profile, the rules and the reading list, and `schedule` and `works_on` on
2026-11-30 with the window. On 2026-12-01 `instructions` (a list of linked
pages) went into the notes, `keep_runs` became `keep_finished`, and an
action's `approval` became `asks_first`. All of these are sketches, and the
least settled.

### Three kinds of content

This split decides whether sync stays invisible:

| | What | Synced? | How it merges |
|---|---|---|---|
| **Definition** | manifest, skills, notes, UI, scripts, settings, template assets | Yes | Line merge for text; agent edits reviewable |
| **Data** | what the agent produces and works on: drafts, recommendations, KPIs, a record of each run and its Inbox items | Yes, as rows of its tables; a run's record and an Inbox item are one small file each | Field by field, one file per row, run or item |
| **Runtime** | caches, a run's raw output, temp files, downloaded inputs | No, in `.docsync/` | Never merged |

Without it, runs write logs and output into the agent's folder, which means
churn and conflicts on every run. Data that can be fetched again (the inbox,
raw YouTube stats, Moneybird figures) is runtime, not data. A run's record
is data, but small and written by one device, so it adds one file per run
and nothing to merge.

An email draft, for instance, is a row in the agent's own Drafts table
(To, Subject, Reply, Message id, Status: draft, sent or skipped). The
approval queue is the Inbox itself: an item for each draft, with sending
it as its decision ([Inbox items](#inbox-items)). Editing a draft is
editing the row, and the run's record links to the rows it made. The email it answers is never
copied in: the queue fetches sender, text and thread from the mailbox when
it shows the row.

### Keeping the data small

Decided on 2026-12-01. Two different things grow: the files in the space
now, which the app loads, shows and merges, and the history, which keeps
every file the space ever had. Deleting helps the first, never the second.

- **Store what the agent made, refer to what it read.** A row holds the
  reply the agent wrote and the message's id, not the message. What can be
  fetched again is runtime. So the history holds the agent's own output,
  and what it read never lands in git.
- **Queue tables clear their finished rows.** A table says which of its
  statuses are finished (sent, skipped), and finished rows are deleted
  after the agent's `keep_finished` time, along with its finished run
  records. Rows still waiting are never deleted. A table without finished
  statuses, such as KPIs over time, is the agent's product and is kept.
  This also keeps every commit small: a row is a file, and git writes a
  folder's whole listing again with each change in it.
- **A size limit and a secrets check** on what an agent commits, with the
  [sync changes](#what-it-changes-in-the-sync-engine), stop a run that
  puts a large export or a list of customers into a row.
- **The space's size is shown in its settings,** split into pages, media,
  agent data and history, and an agent whose data grows fast is pointed
  out, so a misbehaving one is noticed within days.
- **History is accepted as it is.** Text rows are small: an email agent
  with 20 drafts a day writes about 10 MB a year before git compresses it.
  If a real space ever needs more, agent data can move to a ref of its own
  that the app squashes now and then, which is safe because nobody edits it
  by hand. That breaks "the shared repo is never rewritten", so it waits
  until a space shows the need.
- **Folder remotes gain a pack with every sync** (#181), with or without
  agents, but agents that sync often make it grow faster.

## In the window

Decided on 2026-11-30. The window as a whole is in
[product-design.md](product-design.md#the-window): where things are on the
left, the thing itself in the middle, the conversation about it on the
right. This is the agent's part of it.

### Skills

A skill is one job, such as "Check the hook". It is a Markdown file, and it
is also what shows as a button.

- **An id and a title.** The id is the skill's folder name (`check-hook`),
  made when the skill is and never changed, so a schedule or a workflow
  step that names the skill keeps working. The title ("Check the hook") is
  the label used everywhere: on the button, in the agent's page, the
  activity and the Inbox. Changing it changes nothing else.
- **A page under its agent** (decided on 2026-12-01). In the sidebar each
  agent's skills are listed under it, like pages under a page. One click
  opens the skill as a page: its title, and the body of its `SKILL.md`
  without the frontmatter, to read and edit like any page. "+" beside the
  agent makes a new one; its id comes from the first title. The files
  beside a `SKILL.md` (scripts, templates) don't show in the sidebar, only
  in developer mode. Built on 2026-12-01: the sidebar lists the skills by
  title and folds them away as a page's are, and a new skill is given its
  title first, from which its id is made (`check-the-hook`, with a number
  after when that's taken); its instructions are written after.
- **Readable by any harness** (2026-12-01, #191). A `SKILL.md` is a valid
  skill in the open Agent Skills format (agentskills.io), so Codex or
  another harness can use it as well as Claude Code, in the app or outside
  it. `name` is the id; `description` is what it does and when to use it,
  at most 1,024 characters, and the title stands in for it until one is
  written, since the format requires one (the app then shows none). The
  title is in `metadata.title`, as the format has no field for a label.
  Fields the app doesn't use (`license`, `compatibility`, `allowed-tools`,
  other `metadata`) stay when the app rewrites the file:

  ```text
  ---
  name: check-hook
  description: "Checks a script's first lines: do they make someone keep watching?"
  metadata:
    title: "Check the hook"
  ---

  Read the script...
  ```
- **Its own properties.** At the top of a skill's page: "Run", which starts
  it, and its schedule, if it has one ("Runs: weekdays 8:00 and 16:00, on
  Anna's Mac mini"). A schedule always names one skill, so it shows there
  rather than on the agent.
- **Changing one.** By hand, or by asking the agent while its page is open.
  What the agent changes shows as a suggestion to accept or discard, the
  way a writing command's result does.
- **Starting one.** An agent says where it works (`works_on`: the Videos
  database, say). On those pages its skills are buttons in the panel, and
  one click starts the job on the open page. Anywhere else the agent is
  picked in the panel or with `@`, and asked in words. A schedule or a
  workflow step starts a skill too.
- **From another space.** An agent that only reads the open page's space
  shows its skills there too, marked with where the result goes ("adds to
  Marketing"), since it can't change that page
  ([product-design.md](product-design.md#access-across-spaces)).

The top of a skill's file:

```markdown
---
name: check-hook
description: Checks whether a script's first lines make someone keep
  watching. Use on a video's script.
metadata:
  title: Check the hook
---
```

Why an agent has several skills, when a skill already holds the steps of a
job: a skill holds only the procedure. What the job runs with belongs to the
agent, and every one of its skills shares it: the connections, what it asks
first, the notes, its tables, its name in the Inbox and History, and the
chat for what no skill covers. Triage, drafting replies and a weekly summary
use the same mailbox, approval, drafts and lessons. What holds for one job
goes in that skill, what holds for all of them in the notes or a property,
and work that needs other access or another audience is another agent. Many
agents will have one skill, and that's fine.

The title can't be the format's own `name`. The
[open format](https://agentskills.io/specification) requires `name` to
equal the folder's name, in lowercase letters, digits and hyphens, and has
no field for a label. It does give `metadata` to an app for properties of
its own, so the title goes there and the file still works in other tools. A
skill without a title shows its id, made readable ("Check hook").

### The agent page

"Agents" in the sidebar, above the spaces, lists every open space's agents
in one list, by name, each with its skills under it; it folds away as a
space does. Pointing at one says
which space it lives in, as its page does. One opens its page in the
middle, with a button that starts a new chat with it in the agent panel.
"+" there makes a new agent: it first asks which space the agent lives in,
then starts the same conversation as "New agent" in the panel (which makes
it in the panel's space). Later the list also shows its next scheduled run
with the device it runs on, and its state. The states
are idle, working, needs you, and can't run, with the reason: mail isn't
connected, or it needs access to a space.

Built on 2026-12-01 as an overview, with what a person edits by hand
(decided the same day): its icon (the page icons' picker; an uploaded one
goes in the agent's `assets/`) and name are changed in place, its notes
are edited right on its page and a skill (from the sidebar) in the page
editor, both saved as they're typed and merged with a change made
meanwhile as a page is (the page's list of skills went once the sidebar
had them, the same day); a skill's title is changed there too, and the files beside its `SKILL.md` are listed under
it, to read (Markdown as it reads, other text as it is, the rest by name).
The lines on what the agent and each skill do are the AI's and never
edited by hand: after a skill is left changed, the AI writes its line and
the agent's again (`src-tauri/src/agents/summary.rs`). The name at the top
of the agent panel leads to the page too ("Agent settings" in its picker),
and the icon shows wherever the agent does.

Where it is going (decided on 2026-12-01): an agent opens as a page in
the middle, built the way a Notion page is, with properties at the top, a
body to edit in place and its skills under it in the sidebar. It has no
tabs.

```text
Agents                  | [pic] Email                       [Run v]  [...] |
  v Email          +    | Triages the inbox and drafts replies             |
      Triage the inbox  |                                                  |
      Draft replies     | Lives in      Private                            |
  > Video pipeline +    | Asks first    Sending an email         [Change]  |
                        | Connections   Gmail, connected on this Mac       |
                        | Keep          Finished items for 90 days         |
                        |                                                  |
                        | Don't draft replies to recruiters, archive them. |
                        | Follow [Refund policy] for anything about money. |
                        | [Drafts: table view]                             |
                        |                                                  |
                        | Activity                                         |
                        | Today 8:00  14 archived, 6 drafts      Needs you |
                        | Yesterday   12 archived, 5 sent        Done      |
                        |                                All activity ->   |
```

| Part | What it holds |
|---|---|
| **Header** | Its picture, name and the one-line description that lists and pickers show |
| **Properties** | What the app enforces, in plain words: where it lives and what it can read, what it asks first ([Asks first](#asks-first)), its connections and whether they work on this device, how long finished items are kept. Later `changes` with drafts |
| **Body** | Its notes (`notes.md`), edited in place like any page: what holds for all its work, links to the pages it follows, and views of its own tables, such as the drafts ([Notes](#notes)). The tables aren't in the page tree |
| **Activity** | The latest runs, on whichever device they ran; "All activity" lists every one. Opening one shows its record, and its conversation on the device it ran on |
| **Under it** | Its skills, in the sidebar ([Skills](#skills)) |

The agent's folder, with a view of the code, is in the `...` menu in
developer mode only.

- **Adding an agent** is a conversation, not a form. "New agent" asks which
  space it lives in (the one you're in by default) and what it should do,
  then writes the first skill and asks for the connections it needs. Built
  on 2026-12-01 in the agent panel, in the open space and without
  connections: Sawyer asks, makes the agent with its name, description and
  first skills, and the chat is with the new agent from then on.
- **Improving an agent** happens in the same conversation as its work,
  with the same message box (decided on 2026-12-01): asked to, the agent
  changes its own name, description, skills and notes, and nothing of
  another agent's. The MCP server gives it those tools only for itself
  (`sawmill mcp <folder> --agent <id>`). Its changes go straight in for
  now; as suggestions to accept, as [Skills](#skills) has it, once drafts
  exist.
- **Removing one.** Pause (its schedules stop), Duplicate and Delete are in
  the `...` menu. Delete asks first, and moves the agent to the Trash with
  its skills, notes, runs, Inbox items and its own databases, to restore
  from there. For now Delete is the title bar's Trash button on its page;
  the `...` menu is still to come.

### Runs and the Inbox

A run is one piece of work by an agent: a conversation, and what it changed.

- **Started from a page,** it shows in the panel beside that page, and
  carries on when you go elsewhere.
- **Every run leaves a record,** a small file in the agent's folder that
  syncs, so every device shows what happened, not only the one the run was
  on. The device it runs on writes it when the run starts, and again when
  it ends or stops to wait for a person. So the other devices also show a
  run that is still going: "Working, on Anna's Mac mini".

| In the record | |
|---|---|
| When and where | Start and end, and the device it ran on |
| What started it | A person, or a schedule; and the skill, or what was asked |
| Where it stands | Working, needs you, done, failed, stopped or cancelled |
| What it did | A line to show in lists ("23 new: 14 archived, 6 drafts, 3 for you"), the steps in plain words, and the agent's closing answer |
| What it changed | The pages and rows, as links, and the Inbox items it made or updated |

- **A run finishes on the device it started on.** The conversation as it
  went, the provider's raw output and the harness's own session stay
  there: they hold far more text than the record, and the session can't be
  carried on elsewhere.
- **A question is answered on any device** (changed on 2026-12-01; before,
  only on the run's device). A run doesn't wait for an answer: it ends by
  leaving an Inbox item with its decision, and the answer starts the agent
  again, on the device where it is given, with the item as its context
  ([Inbox items](#inbox-items)). So that device needs the AI and the
  agent's connections.
- **Any device can cancel a run that hasn't finished,** for when its
  device is gone for good or the run is stuck. Cancel is written on the
  record. If the device does come back, it stops the run when it sees the
  record. What the run already changed stays.
- **An agent's activity is made from the records, the Inbox from its
  items** ([Inbox items](#inbox-items)). Both sync, so they are the same
  on every device.
- **How long records are kept is a setting on the agent,** its "Keep"
  property: finished items for the last 7 days, 30 days, 90 days, a year,
  or never clear. It covers run records, closed Inbox items and the
  finished rows of its queue tables
  ([Keeping the data small](#keeping-the-data-small)). It syncs, so
  every device clears the same records. Without a choice it is 90 days. A
  record of a run that hasn't finished is never cleared; cancelling it
  ends that.
- **A record can be deleted by hand,** from its `...` menu in the activity.
  It goes on every device, with the conversation on the device that ran
  it. What the run changed stays: the pages, the rows, the emails sent.
- **Cleared and deleted records are gone from the app, not from the
  history,** which keeps every file a space ever had. So clearing keeps
  the lists short; it doesn't erase anything for good or make the space
  smaller.
- **In a shared space everyone can read the records,** and sees every
  Inbox item. Limits come later: an agent could give an item to one
  person, and then only that person has it in their Inbox.
- **Sawyer leaves no record** and no Inbox item. It has no folder; its
  chats stay on the device, as today.
- **Until drafts exist,** a run's changes to pages go straight in, as the
  chat's do, and only actions with an effect outside the space wait for a
  person ([Drafts](#drafts)).

### Inbox items

Decided on 2026-12-01. Before, an Inbox item was a run's record, shown
with one fixed approval queue.

Built the same day (#201, #205): the item's file
(`crates/docsync/src/inbox.rs`), the tools an agent reports with, `report`
and `withdraw` (`src-tauri/src/mcp/tools/inbox.rs`), with text and facts as
blocks and one decision, and the Inbox in the window, with its list of
cards, an item, its decision to answer in either and "Done"
(`src/InboxView.tsx`). An agent
reports from a chat, when a skill says to or it is asked. What needs runs
comes with them: an item for every run, what started it, the steps, and
the conversation about the open item
([roadmap](roadmap.md#first-the-email-agent-and-the-video-pipeline)).

An Inbox item is what an agent has for a person: something to decide, or
work that's done and worth reading. It belongs to the agent. The agent
writes it as a short report, and keeps it up to date in later runs.

- **A file of its own,** `agents/<agent-id>/inbox/<item-id>.json`, beside
  the runs' records. A run's record is the log of one run and lists the
  items it touched; an item lives on across runs.
- **Data, not code.** A report is a title, the context, a list of blocks
  and at most one decision. The agent picks what fits the work it did, and
  the app draws it, so every item looks at home, works on every device and
  can't do anything by itself.
- **Every run gets one.** A run that reports nothing still gets an item,
  made by the app from its closing answer and the pages it changed. A run
  that failed gets one from the app too, since the agent couldn't.

```text
| < Inbox                              [Chat with Email]  [Done]     |
| Email in Private                                                   |
| Reply to Anna de Vries                                             |
| Sponsorship Q1: she asks whether the March slot is still open      |
|                                                                    |
| About      [Sponsorship rules]                                     |
| Needs you  Sending an email asks first                             |
| Reported   8:00                                                    |
|                                                                    |
| 12 March is free, and the rules allow one sponsor a month. I'd     |
| write: "Hi Anna, yes, 12 March is still free. ..."                 |
|                                                                    |
| Send this reply?                                                   |
| [Send it]   As drafted                                             |
| [Skip]      Leave her email for you                                |
| [ Or say what should change                          ]  [Send]     |
| Your answer goes to Email, which carries on from it.               |
```

**The context** is the same on every item, so nobody has to open the
conversation to understand it:

| | |
|---|---|
| What started it | The skill, and the schedule or the person and page it was started from. From the run's record |
| What it is about | Links to the pages and rows, which open from the item |
| Why it needs you | One line: "Sending an email asks first" |
| Why it did what it did | In its text, where it isn't obvious, and the run's steps folded away below |

**The decision.** Decided on 2026-12-01: an item carries at most one
decision, and it is answered in the item itself, without opening a
conversation.

- **Options, and nothing to type.** A question with up to five options,
  each with a line on what it means when that helps; one alone is
  something to agree to ("Send it"). Several can be chosen when the agent
  says so.
- **Chosen, then sent.** Several options are radio buttons, or checkboxes
  where several can be chosen, with a small "Send" below them. Choosing
  sends nothing, so a choice can be changed first. One option alone is a
  button, and a click on it is the answer.
- **When no option will do, a chat.** A quiet "Chat" beside "Send" on the
  card, and "Chat with …" in the item opened, start a conversation with
  the item's agent that begins with the item's title, so the agent knows
  what it's about. The agent knows its open items in every conversation,
  and updates or withdraws the item once it's settled there. An item
  never asks for an answer to type: that is what the conversation is
  for.
- **The agent says what it would choose.** Where there is a choice, the
  agent marks the option it recommends (each of them, where several can
  be chosen). It shows with a green "Recommended" label and is chosen
  when the item comes in, for the person to change or send as it is.
  Where the agent recommends nothing, nothing is chosen.
- **All of them, at once.** Below the cards that need you, "Send all"
  sends what's chosen in every card that has a choice. While those cards
  run off the window it stays at the window's bottom. It waits until
  something is chosen in each of them, so nothing is sent that nobody
  chose or was advised. An agent gets its answers as one message, in one
  conversation, all of them or none: if they don't arrive, every one of
  its items is back. A lone button to agree with isn't pressed by it.
- **One thing per item.** Two questions are two items, so each can be
  answered, or left, by itself. And an item that asks something is about
  that one thing in all it says: its title names it ("Reply to Anna de
  Vries", never "6 replies to approve") and its text shows it. The
  Inbox's list is the queue: the email agent makes an item for each reply
  to approve, not one item with a list in it, and puts the morning's
  numbers in an item of their own that's only to read. The agent is told
  so with the tool; the app can't check it.
- **Answered from the list, too.** In the Inbox's list an item is a card
  with its question and its options, so a round of decisions needs no
  item opened (#206). The card shows the start of the item's first text,
  so what is decided on (the reply to send, the two openings) can be
  read there; the card's top row, or that text, opens the item for all
  of its context. So a question is written to be understood with the
  title, the summary and the start of the text. A card that asks nothing
  has "Done" on it.
- **From the keyboard.** While nothing is being typed: J and K (or the
  arrows) move between cards, a number chooses that option, Enter sends
  the card's answer and ⌘Enter all of them, O opens the item and Esc
  goes back, C chats with its agent, and D marks an item that's only to
  read done. The keys show in the keyboard shortcuts overview.
- **A moment to take it back.** An answer leaves the list at once and
  goes to its agent a few seconds later; until then a small box at the
  bottom of the window says so, with "Undo" (⌘Z), which puts the item back with what was
  chosen. An answer taken back never reaches the agent. This is what
  makes one key, or one "Send all", safe to press. If the window closes
  in those seconds the answer was never given, and the item is still in
  the Inbox.
- **The answer goes to the agent.** Answering closes the item, with the
  answer on it, and hands the answer to the agent, which carries on from
  it in a conversation of its own. Nobody has to open that conversation:
  what the agent has to show for it goes in the Inbox again.
- **On the device where it's answered.** That device asks the agent, with
  the item as its context, so an answer never waits for another device to
  be on. The item is written to hold all the agent needs to carry on.
- **An answer that doesn't arrive isn't one.** If no AI is connected, or
  the provider fails, the item is back in the Inbox, unanswered, and the
  window says why.
- **A button never runs the agent's code.** It gives the agent an answer;
  what the agent then does is under [Asks first](#asks-first) like
  anything else it does.
- **"Done" without answering** takes the item away and tells the agent
  nothing.

**The blocks:**

| Block | For | When |
|---|---|---|
| Text | Markdown, with links to pages | Built |
| Facts | A few numbers, or labels with a value | Built |
| Page | A page the agent wrote, read in place | With the email agent |
| Table or board | Rows with a status, such as recommendations | With the standard views |
| Changes | Pages with their changes marked | With drafts |
| Chart | Numbers over time | With the standard views |

- **The agent reports with one tool,** `report`: a name for the item, its
  title, the context, the blocks and the decision. The tool refuses what
  doesn't fit (a block it doesn't know, a page that isn't there, a
  decision with nothing to answer it with, a report that's too long) and
  says why, so the agent corrects itself.
- **A skill says how to report,** in plain words: "ask before sending,
  one item for each reply". There is no setting for it.
- **An item stays small.** It refers to pages and rows and never copies
  them, and its blocks hold at most 8,000 characters.
- **An older version of the app** shows a block it doesn't know as one
  line saying so, and leaves it in the file.

**Keeping it up to date.** The agent is responsible for its items:

- **It sees its open items when a run starts,** as it does its notes:
  what each one shows and asks.
- **It names its items,** with a name of its own choosing, such as
  `weekly-numbers` or `reply-anna-sponsorship`. Reporting under the name
  of an item that is still open updates that item; otherwise it makes a
  new one.
- **Updating or a new item is the agent's choice,** steered by the skill.
  One standing item suits the weekly numbers; each reply to approve is an
  item of its own.
- **It can withdraw one,** when nothing in it needs a person any more. The
  item leaves the Inbox with the reason, and stays in the agent's
  activity.
- **Only that agent changes it.** No other agent can, and a person only
  answers it or marks it done.

The email agent at 8:00 makes six items, one for each reply it drafted. At
16:00 it finds four new emails, and sees that the person answered one of
the earlier ones from their phone. It makes four more items and withdraws
the one that no longer holds, so the Inbox shows the nine that still wait.
Where one of the earlier emails got a follow-up, it reports under that
item's name again with a new draft:

```text
[✉] Reply to Anna de Vries                           Updated 16:00
    Email · Private · She wrote again: now asks for two slots
```

What an update can't do:

- **Undo what a person did.** An item that was answered or marked done is
  closed, and never written again.
- **Go unnoticed.** An updated item moves to the top and says what
  changed and when.
- **Break it by failing.** A run that fails halfway leaves the item as it
  was.

**Done.** An item leaves the Inbox when its decision is answered, the
person marks it done, or the agent withdraws it.

- **Done stays done.** A closed item is never opened again; news under
  its name makes a new item, and the activity shows both. The one
  exception is an answer that didn't reach the agent.
- **Done covers what the person saw.** The item records which update was
  closed. An update made on another device at the same moment, which the
  person hadn't seen, brings the item back, without the answer that was
  given to what it said before.
- **It syncs.** Closing is written on the item, each kind of change a
  field of its own, so the device that reported and the device that
  closed never conflict ([sync-design.md](sync-design.md#conflict-rules)).

An item's file:

```json
{
  "about": [{"page": "<page-id>"}],
  "answer": {"options": ["Send it"]},
  "blocks": [
    {"facts": [{"label": "Waiting since", "value": "Monday"}], "type": "facts"},
    {"text": "12 March is free, and the rules allow one sponsor a month.", "type": "text"}
  ],
  "changed": "She wrote again: now asks for two slots",
  "closed": {"at": 1764520000, "by": "person", "updated": 1764518400},
  "decision": {
    "options": [{"detail": "As drafted", "label": "Send it", "recommended": true}, {"label": "Skip"}],
    "question": "Send this reply?"
  },
  "id": "<item-id>",
  "made": 1764489600,
  "name": "reply-anna-sponsorship",
  "needs": "Sending an email asks first",
  "summary": "Sponsorship Q1: she asks whether the March slot is still open",
  "title": "Reply to Anna de Vries",
  "updated": 1764518400
}
```

`needs` says why the item waits for a person; one without it and without a
`decision` is only to read. `decision` has a `question`, and `options`
(several can be chosen when `multiple` is true; one the agent would
choose is `recommended`). `answer` is what a person answered: the
`options` they chose, by their labels. `changed` is
what the last update changed, in the agent's words. `closed` is there once
the item is: by a `person` or the `agent` (then with `why`), with the
`updated` it covers, so the item is open again when its `updated` is
newer.

### Custom views

Moved to [views-design.md](views-design.md) on 2026-12-04, where it grew
from HTML in a closed-off `ui/` folder into views over files, the space
and outside services, which an agent builds and keeps working. What
holds from the first sketch: a view's code changes only when a person
asks for it, never with every run, and the app confirms an action itself.

### Asks first

Decided on 2026-12-01. What an agent may do without a person is not
written in its notes or skills, which the agent reads but could ignore. It
is a property of each action with side effects (sending an email,
publishing, paying), and the app enforces it: the action's tool never acts,
it makes something to approve ([Harnesses](#harnesses-claude-code-and-codex)).

- **Every action asks first by default.** Nobody has to think up rules
  before an agent can work.
- **It's changed where approvals happen.** "Always allow" on an approval in
  the Inbox lets the agent do that action alone from then on, the way
  Claude Code learns permissions. "Asks first" on the agent's page lists
  the actions that still ask, and puts one back.
- **No rule language.** A finer rule, such as a refund over €50 asking
  first, waits until a real agent needs one ([Open issues](#open-issues)).
- **Changes to the space come with drafts.** Whether a run's changes to
  pages apply themselves or wait for review (`changes`) is the same kind of
  property, and comes with [Drafts](#drafts).

### Notes

The agent page's body is its notes: what holds for all its work, edited in
place like any page. It can link to the pages the agent must follow (a
handbook page on refunds), with `[[` as in a page; so can a skill's
instructions. The agent is told to read a linked page when it applies. The
other way works too: `[[` in a page offers the space's agents (a link to
their notes, `agents/<id>/notes.md`) and skills (their `SKILL.md`), which
open the agent's page or the skill. Renaming a page, an agent or a skill
(in the app or by an agent) changes the links that still read its old name,
in pages, notes and skills alike; a link reworded by hand keeps its text
(`crates/docsync/src/links.rs`). The notes can also show views of the
agent's tables. "Tell it
why", on any item in a queue or any run, adds a line to it: "Don't draft
replies to recruiters, archive them."

- **Notes work from the next run.** `notes.md` is a Markdown page the agent
  reads at the start of every run. Nothing is reviewed and no skill is
  rewritten for it.
- **Tidy up, later.** A skill doesn't change by itself, so a long list of
  notes grows beside skills that no longer say what the agent does. "Tidy
  up" on the agent's page asks the agent to move the notes that are about
  one job into that skill, as suggestions the person accepts, and clears
  the ones it moved. Notes that hold for all its work stay.
- **Notes can be read and edited** like any page, so a wrong one is simply
  removed.
- **The agent reads the whole body every run,** so long notes cost every
  run. A view in it is only a reference and costs nothing; "Tidy up" keeps
  the rest short.

### Schedules

A schedule names a skill, days and times, and the device that runs it. It is
in the manifest, so it syncs and every device knows it, and it shows as a
property on the skill's page.

- **A schedule is tied to one device.** It runs only while that device is
  on with the app open, so a scheduled run never happens once per device.
  A new schedule belongs to the device it is made on.
- **Every device shows which one.** The skill's page and the list of
  agents say it with each schedule: "Weekdays 8:00 and 16:00, on Anna's Mac
  mini", or "on this Mac" on that device itself. The device is recorded by
  the id sync already gives it, so renaming it changes the name shown and
  nothing else ([sync-design.md](sync-design.md#conflict-rules)).
- **Moving one.** "Run on this device instead" on any device moves the
  schedule there, which also covers a device that is gone for good.
- **A missed time is caught up once.** When the app opens after one or
  more scheduled times passed, the skill runs once, not once per time
  missed.
- **A run that didn't happen shows everywhere.** The other devices see from
  the records that there is none for 8:00, and say so with the device that
  should have run it, instead of showing nothing.
- **The result is an Inbox item,** like any run's, on every device.
- **Pausing the agent** stops its schedules.
- **The limit:** nothing runs while that device is off or the app is
  closed, and it runs on that person's own AI login and keychain. A runner
  lifts both ([roadmap step 9](roadmap.md#9-triggers-and-runners)).

### Workflows

To build later. A workflow, such as the video pipeline, is a database whose
Status options are the steps. Each step can have a skill attached, or be a
person's to do.

- **Where everything is:** the board view, with a column per step.
- **Moving on:** a row's page gets a step bar with the current step's
  action.

```text
Idea ✓ · Script ✓ · Hook check ● · Record · Edit · Thumbnail · Publish
Hook check: Script coach is ready         [Check the hook]  [Skip step]
```

- **A finished step moves the row on:** when the person says so, or by the
  agent itself where its rules allow.
- **No separate builder.** Steps are set in the Status column's menu: which
  agent and skill go with an option.

Until then the video pipeline works with skill buttons on the videos'
pages.

## Harnesses: Claude Code and Codex

The app runs the user's installed `claude` or `codex` with their own login
and subscription, and shows the session as a conversation in the agent
panel.

- **One adapter per tool, over stdio, in the Rust backend.** Codex has
  `codex app-server` (JSON-RPC). Claude Code has `--input-format stream-json
  --output-format stream-json`, which the Agent SDK is built on, so no Node
  runtime is needed. Both stream messages, tool calls and permission
  requests, which the panel shows as a conversation with the steps folded
  away. Claude Code's was checked against version 2.1 and is in use for
  the chat (`apps/desktop/src-tauri/src/ai/claude_code.rs`): each question
  starts `claude --print` with stream-json both ways and resumes the
  session of the one before, so nothing runs between questions. The
  question goes in as a JSON line, and stdin stays open until the result,
  so the app can answer what Claude Code asks meanwhile: with
  `--permission-prompt-tool stdio`, a permission request comes as a
  `control_request` (`can_use_tool`), and the person's yes or no goes back
  as a `control_response` (since 2026-12-04, for an agent's tools on the
  device, [roadmap](roadmap.md)). Sawyer has only the workspace's tools,
  which never ask, and a writing command has no tools at all. Codex's
  protocol still needs checking.
- **Tools on the device are the device's** (2026-12-04). Sawyer and
  every agent read and write files in a folder of their own. Which folders
  outside the spaces they may work in too, and whether they may use
  commands and the web, is set on the agent's page (Sawyer's in Settings ›
  AI) and kept on the device, never synced: the folders are paths on one
  device, and trusting the AI with the shell there is that device's
  decision. Each of commands and the web is "Block", "Ask first" or
  "Allow", and each folder asks before a file is changed or doesn't; "Allow"
  becomes a Claude Code permission rule (`Bash`, `WebFetch`,
  `Edit(//<folder>/**)`). It works in its own folder, not in a space, so
  pages still change only through the MCP server, which commits them.
  What isn't allowed always is asked in the conversation, one request at a
  time, and so is what Claude Code asks of its own accord (a file outside
  the folders), until [Asks first](#asks-first) covers actions with side
  effects.
- **An adapter is a provider** (since 2026-11-29): one entry in the list
  that Settings › AI shows, which says whether it's on this device and
  signed in, and which the person connects before the app uses it
  ([apps/desktop/README.md](../apps/desktop/README.md#ai)). The same list
  will hold what isn't a harness: open-weight models and image generation
  models. An agent's `harness` names a provider.
- **The working directory is a draft of the agent's space** (below), with
  the agent's own folder in it. The harness writes skills, scripts and
  assets there. Access to pages and databases goes through the app's own
  MCP server ([roadmap step 4](roadmap.md#4-release-for-daily-use-and-an-ai-chat--done)),
  passed to the session, along with the agent's declared actions. Spaces on
  its reading list are there to read only: the server then serves several
  spaces, with tools that read for those on the list and tools that write
  only for the space the agent lives in.
- **Sawyer, the built-in assistant, is the chat as it was:** the
  workspace's tools, with no skills or notes, and what it was given on the
  device (above). It belongs to no space and works in the space of the
  open page.
- **Several runs at once.** Agents need runs side by side: a scheduled run
  while the person asks Sawyer something, a run that carries on
  while they open another page. The agent panel has it for chats: each
  chat answers on its own, and the writing commands meanwhile
  ([apps/desktop/README.md](../apps/desktop/README.md#ai-chat)).
- **The app enforces approval, not the harness.** The MCP `send` tool never
  sends: it creates a draft and returns "awaiting approval". Only the
  approve button sends. Approval then holds whatever the harness does and
  whichever tool it is. The harness's own permission modes (Claude Code's
  permission modes, Codex's sandbox) cover files and shell commands in the
  folder.

## Drafts

Each run works in a **draft**: a hidden branch of the space with its own
working copy on this device (a Git worktree), apart from the files people
are editing.

- **Nothing changes for anyone else until the draft is applied.** The space
  keeps syncing and people keep editing meanwhile, and other devices never
  see a half-finished run.
- **Several agents can run at once,** each in its own draft, and a run that
  went wrong is discarded without a trace.
- **A run ends with changes to review,** which reach the person through
  the Inbox ([product-design.md](product-design.md#drafts-and-review)). A
  reply that asks for changes continues the same draft.
- **Applying is a merge with the sync engine's rules**
  ([sync-design.md](sync-design.md#conflict-rules)), so pages that changed
  while the agent worked merge the way two devices' edits do. It shows in
  History as one change credited to the agent, and Undo reverts it.
- **A property on the agent decides who applies.** With `"changes":
  "apply"` a draft applies itself when the run ends; with `"review"` it
  waits for a person. Actions with side effects ask first either way
  ([Asks first](#asks-first)).

This replaces the earlier plan of "one session is one commit", with
auto-commit held back for the agent's folder while a session runs. That
couldn't isolate a run that edits pages and tables as well as its own
folder, and couldn't let two agents run at once.

## What it changes in the sync engine

The engine's core doesn't care what's in the files: the sync loop, the lock,
merging in the object database, crash safety, folder remotes and auth all
work as they are. What assumes notes:

- **Code merges like an image.** `layout::file_kind` knows Markdown, JSON
  and "other". A script is "other": edits to different lines on two devices
  become a whole-file pick instead of a clean line merge, and the conflict
  copy (`deploy.conflict-laptop-ab12.sh`) keeps the code extension, so build
  tools and test runners pick it up. Add a plain-text kind: line merge; on
  overlapping edits, newest at the original path and the other in a copy
  that doesn't end in a code extension (`deploy.sh.conflict-laptop-ab12`).
  Never conflict markers in code.
- **Everything in the folder gets committed.** `commit_local` runs
  `git add -A`, and the default `.gitignore` only knows `.docsync/`. Code
  brings `node_modules/`, `.venv/`, `target/` and build output, and a `.env`
  would be pushed silently. Needed: a broader default ignore list, a size
  limit before committing, and a secrets check that refuses to commit and
  says why (one of the few times a visible warning is right).
- **The file watcher syncs on every change.** An `npm install` would cause a
  storm of syncs. The watcher should use the same ignore rules as commits.
- **Agents are entities** (done on 2026-11-30): `layout::dir_entity` knows
  `agents/` as well as `pages/` and `databases/`, so an agent deleted on
  one device and edited on another comes back whole, not as a single stray
  file.
- **Drafts.** Creating a working copy on a hidden branch, applying it
  through the same `merge-tree` path a sync uses, and discarding it. The
  sync loop leaves draft branches alone, and the file watcher and the
  search index ignore draft working copies.
- **Tests.** The simulation should generate code files and agent folders
  too, and apply drafts while devices edit and sync.

## Open issues

- **Personal versus shared agents.** Mostly settled by spaces: a personal
  agent lives in the person's private space, which only their devices sync
  ([product-design.md](product-design.md#spaces)). Git has no per-file
  permissions, so an agent can only be private by living outside the shared
  repo, not by being hidden in the UI. Still open: a private agent that
  works on shared pages, which means changing pages outside its own space
  (set aside on 2026-11-30, with the idea that it only proposes there, see
  [product-design.md](product-design.md#access-across-spaces)), and a
  shared definition with personal data (a team email assistant where
  everyone connects their own mailbox).
- **Where a skill shows.** `works_on` is per agent, so all of an agent's
  skills show on the same pages; whether a skill needs a place of its own
  isn't settled.
- **Who sees a record or an Inbox item.** For now everyone in the space.
  Later an agent can give an Inbox item to one person. That decides whose
  Inbox shows it, not who can read it: the record is still a file in a
  space everyone there syncs, and what only some may read belongs in
  another space. Whether "done" then becomes per person isn't settled.
- **Many items of one kind.** With one decision per item, twenty replies
  to approve are twenty items. "Send all" sends what's chosen in each;
  whether the Inbox also groups them, and whether that button should
  cover the lone buttons to agree with ("Send it"), waits for the email
  agent to show what's needed.
- **An answer when the app closes.** The item is closed as soon as it's
  answered, and reopened if the agent can't be reached. If the app quits
  while the agent is working on the answer, the item stays closed and the
  work may be half done; nothing says so yet.
- **What changed since you last saw an item.** An updated item says what
  its last update changed, in the agent's words, for everyone alike. What
  one person has seen isn't recorded, so two updates in a row show only
  the second.
- **Notes in a shared space.** Everyone's notes steer the same agent, and
  two people can give it opposite ones.
- **Values from one agent in another.** The team KPI dashboard wants
  revenue from Moneybird and subscribers from YouTube. A view can show
  another agent's table, from another space too if the viewer can read it
  ([product-design.md](product-design.md#access-across-spaces)). Whether an
  agent may write rows into another agent's database (declared in the
  manifest, approved by the user) isn't settled.
- **How fine the rules are.** "Asks first" is one switch per action, and
  `changes` one switch for the whole space. Real rules may need to be
  finer: an agent's own tables apply themselves while pages wait, or a
  refund over €50 asks first. How those are written down isn't settled,
  and waits for an agent that needs one.
- **The lines on what each skill does.** The AI writes a line for each
  skill and for the agent after every change, and nobody edits them by
  hand. Now that a skill is a page that's easy to read and edit, that line
  may not be needed, or the agent's description may be enough.
- **Files or tools in a draft.** Nothing else writes a draft's files, so
  the harness could edit pages there as plain files, which is what
  harnesses are best at. But new pages and rows need ids and the exact JSON
  layout, which the MCP tools guarantee. Probably both, with a draft
  checked before it can be applied.
- **Reviews on another device.** A draft someone else has to approve must
  reach their device, so its branch has to sync too. With one person on
  one device it stays local.
- **Sending exactly once.** Sync is asynchronous, so an approved draft
  reaches every device. Sending happens only on the device where the user
  presses approve. A scheduled action that sends by itself needs the one
  device that runs it, and must survive a crash: mark the draft "sending"
  with its Message-ID first, and check the Sent folder for that ID before
  retrying.
- **Triggers while the app is closed.** A schedule on one device with the
  app open comes first ([Schedules](#schedules)). Events, and schedules
  that must run regardless, need something that runs while the app is
  closed (a runner on an always-on machine, later a hosted one,
  [step 9](roadmap.md#9-triggers-and-runners)).
- **Team credentials.** A schedule on a runner needs agent credentials and
  connections the company owns, not one person's subscription and
  keychain. Where they're kept isn't settled.
- **Running synced code.** Skills, scripts and UI written on another device
  or by another person are code that runs. They must not run until approved
  on this device, with approval tied to their contents
  ([roadmap step 7](roadmap.md#7-spaces-people-and-the-inbox)). Plus
  per-agent permissions from the manifest: which databases, network access,
  which connections.
- **Sandboxing.** Most people can't judge a shell command, so a run should
  be confined by rules set up front rather than ask. Whether the harness's
  own sandbox is enough isn't settled.
- **Synced data is visible to everyone in the space.** An agent in a shared
  space that syncs sensitive data (financial figures, email drafts) shows
  it to everyone with access, in the history too. That goes for its run
  records as well, which say what it did and to what. For now that's the user's
  responsibility; the app should at least say so when an agent with `space`
  databases sits in a shared space.
- **Where the agent's output goes.** Rows in the agent's databases, pages,
  or both. Recommendations as rows with a status make them something to work
  through; a report as a page makes it something to read and share.
- **Standard components.** The blocks of an Inbox item are the first
  ([Inbox items](#inbox-items)). Still open: how the table, board and
  chart bind to databases, on an agent's page as well as in an item
  ([views-design.md](views-design.md#open-issues)).
- **Large and binary files** stay out of Git: a pointer in the repo and the
  bytes in a file store
  ([product-design.md](product-design.md#what-stays-out-of-git)). Not
  designed yet.
