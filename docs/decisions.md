# Decisions

Decisions that shaped the [roadmap](roadmap.md) or the product, newest
first, with the reason for each. Decisions about how something works go in
the design notes ([sync-design.md](sync-design.md),
[product-design.md](product-design.md), [agents-design.md](agents-design.md),
[views-design.md](views-design.md), [markdown.md](markdown.md)); this file is for the order of the work and the
choices behind it.

Add an entry when the plan changes: what was decided, why, and what moved.

## 2026-12-04: Tools on the device are per device, and "Asks first" waits

What Sawyer and an agent may use on the device (commands, the web) and the
folders they're given are kept on that device, not in the agent's
manifest: folders are local paths, and allowing the shell is a decision for
each device. Files need no switch: each has a folder of its own to work in,
and the folders it's given are where else it may write. Sawyer has the same
settings as an agent, in Settings › AI.

"Allow" is chosen beforehand, on the agent's page, for commands, the web
and each folder, rather than on a request in the conversation: a run is
one Claude Code process per question, so a rule given for the session
would be gone at the next one. The rest is asked in the conversation, one
request at a time.

"Asks first" stays a separate item. It is about the app's own actions with
side effects (sending an email), which come with connections and their
tools, and needs an approval that lasts (an Inbox item, "Always allow", a
list on the agent's page). None of those actions exists yet, and Claude
Code's permission requests, which this item answers, are a different
thing: its own tools on the device, asked while it runs.

## 2026-12-04: Views over tools, starting with the video draft viewer

Custom views were HTML in an agent's `ui/` folder, closed off and given
data by a report: for the odd thumbnail choice. The examples that came
up (a player for video drafts, a YouTube dashboard to explore, Stripe
invoices, a social media calendar) need much more: files in a local
folder, outside services and code that answers at once. So a view became
a frontend over tools, built on MCP Apps
([views-design.md](views-design.md)): it calls the same tools the agent
does, under the same permissions, with no network of its own and the
app's own confirmation for what asks first. It shows as a block or a
page, and opens on the content it matches.

The video draft viewer moved into step 5's "First", right after the video
pipeline, since it's used every day and proves the most at once. The
rest replaced "Custom views" in "Drafts, review and the rest", in the
order YouTube, Stripe, social media. "AI-built blocks" left "Later".

## 2026-12-03: Tools, files and a full-width chat before running agents

Building the email agent needs two things the chat lacks: Claude Code's
own tools (files, shell, web) and other tools on the device, with access
to folders outside the space, and room to read a long conversation. Both
became the next items in step 5's "First", ahead of "Running an agent".
The full-width chat moved there from "Look and feel".

## 2026-12-03: Backlinks before the link index

The roadmap had backlinks come with a reverse link index in `.docsync/`,
next to a search index that doesn't exist yet: that index is designed
after the company-size measurement. Until then, backlinks scan every page,
agent's notes and skill when one opens, as ⌘K's search does (#236), and the link index moved to
"Local search". "Update N links after a rename" was dropped: links already
follow a rename (#235). Unlinked mentions became an item of their own.

## 2026-12-02: Only database rows have properties

Any page could have typed properties of its own. Few pages need them, and
a page with properties is what a database row is for: its columns are
shared, sorted and filtered, a page's own were not. They're gone (#214):
the window, the agent's tools and docsync only know a row's properties.
Front matter fields still go in a page's `meta.json`, unshown, so nothing
another tool wrote is lost.

## 2026-12-01: An Inbox item belongs to its agent

The Inbox was planned as a list of runs, each shown with one fixed
approval queue. But what a person needs to see depends on the work: a
queue of replies, a question with two options, a few numbers. And a run
is over when it ends, while what it left for a person isn't: if nobody
looks before the email agent runs again, the item has to show both runs'
replies. Now ([agents-design.md](agents-design.md#inbox-items)):

- **An item is a file of its own, owned by the agent.** A later run
  updates it or withdraws it. A run's record stays the log of one run.
- **The agent writes it as a report made of blocks** the app draws, with
  the same context on every item: what started it, what it is about, why
  it needs a person, why the agent did what it did. Blocks before a
  custom HTML view, which comes later and never as new code with each run:
  blocks look at home, work on every device and can't act by themselves.
- **The agent decides whether to update an item or make a new one,**
  steered by its skill. A closed item is never opened again.
- **One decision per item, answered in the item.** Options to choose
  from, or something to agree to; the answer goes straight to the agent,
  which carries on from it. When no option will do, the item opened
  starts a conversation with its agent. Approving is most of what people
  do in the Inbox, so agreeing is one click, and an item with
  several things to answer can't be answered, or left, a part at a time.
  This replaced the approval queue as a block: the Inbox's own list is
  the queue.
- **A decision is answered on any device,** and that device asks the
  agent, with the item as its context. A run doesn't wait for an answer,
  so no answer waits for the device a run was on.

In the roadmap "Inbox, for agents" became four items (reports, one
decision per item, runs, the email agent's part), and "Custom views" was
added. The first, reports,
moved before "Running an agent": an agent in a chat can report already,
so the Inbox can be used and judged before runs and schedules exist.

## 2026-12-01: An agent is a page, rules are what it asks first

An agent had skills, notes, linked instructions and rules, each with a
place of its own, and a page with five tabs. That was more to learn than
the agent needed. Now it is built like a Notion page
([agents-design.md](agents-design.md#the-agent-page)):

- **Skills are pages under the agent** in the sidebar, opened and edited
  like any page, with "+" for a new one, and "Run" and the schedule at the
  top. Several skills share the agent's connections, approvals, notes and
  tables; a skill holds only the steps of its job.
- **Notes are the agent page's body,** edited in place. Links to the pages
  the agent must follow replace the manifest's `instructions`, and views of
  its tables replace the Data tab.
- **Rules became "Asks first",** a property on each action with side
  effects that the app enforces. Everything asks first by default, and
  "Always allow" on an approval changes it, so nobody writes rules up
  front. Rules are a guarantee, so they can't be text the agent reads. The
  `changes` switch moved to drafts, where it means something.
- **Agent data stays small:** store what the agent made and refer to what
  it read, and clear finished rows of queue tables after a set time, along
  with run records. Rewriting history to make a space smaller waits until
  a real space needs it.

In the roadmap, "Rules" became "Asks first", the agent page split into
"Skills as pages" and "The agent page", and "Agent data stays small" and
"A space's size" were added.

## 2026-12-01: What a person edits by hand on an agent

An agent's page is an overview. By hand a person changes its name and
icon, and edits its skills and notes: "Edit" opens one in the page editor,
where a skill's title is changed too. Asking the agent to change itself
stays the other way to do all of it. The lines on what the agent and each
skill do are always written by the AI and never edited by hand, so they
stay true to what the skills say: the agent writes them when it changes
itself, and after a person changes a skill the AI writes that skill's line
and the agent's again. The files beside a skill's `SKILL.md` are only read
for now.

## 2026-12-01: Agent settings before running agents

An agent can be made and changed by talking to it (#167), but what it
became can't be seen or corrected by hand: its name, icon and description,
and the skills it wrote for itself. So a settings page for each agent comes
next, before running agents, and the agent page (with its list, activity
and run records) later grows from it. Skills there are read the way the
open format writes them, which can be several files: a `SKILL.md` and the
files it points to.

## 2026-11-30: The window for agents, and several spaces sooner

How agents show in the window was worked out before building them
([product-design.md](product-design.md#the-window),
[agents-design.md](agents-design.md#in-the-window)): Inbox and Agents above
the page tree with every space listed below, the AI chat as the panel for
talking to any agent, skills as buttons, and feedback kept in an agent's
notes. Three things moved because of it:

- **A first Inbox, from step 7 to step 5.** Twice a day the email agent has
  some twenty emails to approve, which needs a queue rather than cards in a
  conversation. Mentions and replies stay in step 7.
- **Schedules on one device, from step 9 to step 5.** "Do my email twice a
  day" only needs the app to run it on the computer the schedule is tied
  to, while the app is open there, with no runner. Events, and schedules that run while laptops are
  closed, stay in step 9.
- **Several spaces at once, and reading across them, from step 7 to
  step 5.** One Inbox can only cover every space if all of them are open,
  and the first agent that needs two is already there: one that reads
  scripts and thumbnails in Content and writes posts in Marketing. An
  agent lives in one space and can read others; changing pages outside its
  own space was set aside until a case needs it.

Step 5 was split into three parts to show the order: the email agent and
the video pipeline first, then more than one space, then drafts and the
rest. "Agent profile" became the agent page and moved into the first part,
and workflows (a database whose Status options are the steps) were added to
the last.

## 2026-11-29: Permission requests wait for agents

The harness adapter was finished for the chat (#85) without permission
requests, which moved to "Running an agent" in step 5. The chat gives the AI
only the workspace's own tools, which can't delete and never ask, so there
was nothing to answer yet. Requests start when an agent's scripts need the
harness's tools for files and commands.

## 2026-11-29: AI providers, starting with Claude

The AI the app works with is connected in Settings, one provider at a time.
Claude came first, through Claude Code, as planned. Others are to follow:
ChatGPT, open-weight models and image generation models. So what was "one
adapter per harness" became a list of providers, each of which says whether
it can work on this computer and what it can be used for, and the first step
of the harness adapter (step 4) was done as "Connecting an AI" (#80).
"More AI providers" was added under "Later".

## 2026-11-29: What a shared knowledge base needs

Added what a company needs from a shared knowledge base that wasn't on the
roadmap yet: a test at company size and answers with sources (step 6),
protected pages (step 7), and embeds and admin basics under "Later".

The same day the roadmap was split: the plan stays in
[roadmap.md](roadmap.md), these decisions moved here, and the finished items
shrank to one line each, since the details are in their PRs and the design
notes.

## 2026-11-28: Agents before more editor polish

Moved the remaining editor and database polish (side peek, Trash, page
history, filters, more column types, page icons, favorites) out of step 3,
to "Editor and databases" under "Alongside", to pick up after the agents.
Step 3 finished with what was left, and then the agents start.

Step 4 became a simple AI integration: a chat window that reads and changes
the workspace, and writing commands on selected text. Drafts, review and
apply, undoing a draft and the sync changes agents need moved to step 5.

## 2026-11-27: Renamed to Sawmill

The product was renamed from Pagemesh to Sawmill (#41), including the
release identifier, `dev.sawmill.app`.

## 2026-11-26: Daily use as soon as possible

Start using the app for real work right away: an installed version for daily
use, with agents handling email and the video pipeline, while the rest is
built. Step 4 therefore starts with a release for one person, and step 5
starts with the parts of agents that those two jobs need (marked **First**).

The repository became public so the installed app can read GitHub Releases.
Without an Apple Developer account, macOS builds are signed with a self-made
certificate, so updates keep their keychain access; proper signing and
notarization wait for the internal release in step 7.

## 2026-11-25: From notes to the place a team works

The direction widened, from a note-taking app to the place a company's team
works, with agents doing much of the work
([product-design.md](product-design.md)). Steps 4 to 10 follow from that:

- Steps 4 to 7 need no server. The first server, a small relay, comes with
  chat in step 8.
- The app is for our own team until step 10.
- Bring AI in by being the place the agents people already use (Claude
  Code, Codex) can work in, rather than shipping our own agent.

## Earlier: the unknowns that could have changed the design

- **Sync first.** Sync was the riskiest part, so it came first and has a
  tested foundation ([sync-design.md](sync-design.md)).
- **Windows** behaviour is covered by CI (nightly).
- **Milkdown as the editor.** Tiptap, BlockNote and Milkdown were compared
  on 12 example pages (the comparison itself was removed on 2026-11-30;
  it is in the history as `spikes/editor-roundtrip`).
  Milkdown, with remark set to `-` bullets and unpadded tables, keeps raw
  HTML and footnotes, and after a page's first save a one-word edit changes
  one line. Crepe, Milkdown's ready-made editor, was ruled out because it
  brings in Vue; the menus are our own, in React.
- **A database view's sort is for everyone**, as in Notion: it is kept in
  the view, in the page's `meta.json`, and syncs. Which tab is open is per
  device.
