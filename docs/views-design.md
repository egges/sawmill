# Views: frontends an agent builds

**Status: being designed.** Nothing here is built. This records the idea,
what was decided on 2026-12-04, how it fits what exists and the questions
still open. It replaces the "Custom views" sketch in
[agents-design.md](agents-design.md#custom-views); the agents it belongs to
are described there, the window in [product-design.md](product-design.md).

## The idea

An agent can build a person the interface their work needs, and keep it
working:

- a player for video drafts, with the subtitles shown and editable, the
  chapters beside it, the description below it and the thumbnail options
  to choose from;
- a YouTube dashboard to explore: pick a date range, compare videos, drill
  into one;
- a way to make and send invoices in Stripe;
- a calendar of social media posts, scheduled through a service that
  publishes them.

Each is a **view**: a frontend over backends of every kind, such as files
in a local folder, the space's own pages and databases, outside services
like Stripe and YouTube, and code the agent wrote itself. Seen from the
files, it's a file viewer that knows what it's looking at, like Finder if
Finder understood that a video, its subtitles and its description belong
together. Seen from the services, it's a frontend built to order.

What makes it different from a tool for building internal apps: the agent
builds and repairs the view on request, and the view lives next to the
pages, the Inbox and the agent that does the work. Features are weighed
against those two things, so this doesn't grow into a general app
platform.

## Decided so far

Decided on 2026-12-04:

- **A view shows as a block or as a page,** as a database view does in
  Notion: inline in a page, an agent's notes or an Inbox item, and full
  width when opened. Its manifest says which sizes it supports.
- **Standard parts first, code last.** Standard blocks, then composed
  views (data that arranges standard parts), and custom code only for
  what those can't do ([Three levels](#three-levels)).
- **Everything a view does is a tool call.** A view has no network. It
  calls tools, and the app forwards each call to what's behind it: files,
  the space, an MCP server or the agent's own scripts
  ([Everything is a tool call](#everything-is-a-tool-call)). The view and
  the agent use the same tools, under the same permissions.
- **A click in a view is not an approval.** An action that asks first is
  confirmed in the app's own window, outside the view, with the actual
  arguments ([Asks first in a view](#asks-first-in-a-view)).
- **Built on MCP Apps,** the MCP extension for interactive interfaces,
  rather than a protocol of our own ([MCP Apps](#mcp-apps)).
- **A view matches content.** It says what it's for (a video with its
  subtitles, a folder of invoices), and opens wherever that content is,
  not only on its agent's page ([Views over content](#views-over-content)).
- **A view's code changes only when a person asks for it.** Data changes
  with every run; the interface stays as it was. New code with every run
  would mean code going to every device, looking different each time and
  growing the history (kept from the earlier sketch).
- **Synced code runs only once it's approved on this device,** with the
  approval tied to its contents ([Trust](#trust)).

## Three levels

| Level | What it is | Written by the agent as | Example |
|---|---|---|---|
| **Standard blocks** | The app's blocks: tables, boards, charts, galleries, a choice between options | Rows and a report | The morning's numbers in an Inbox item |
| **Composed views** | Standard parts arranged and bound to databases, tools or files | Data: a JSON file | A YouTube dashboard of charts over a stats table; a calendar of posts |
| **Custom views** | HTML and JavaScript in a sandboxed frame | Code | A video player with editable subtitles; drilling into analytics |

Composed views look native, work on every device and can't do anything
by themselves, so they need no approval. The examples above suggest
they cover a lot: the social media calendar is a calendar view of a Posts
database with publishing as an action that asks first, and choosing a
thumbnail is a gallery with a decision. Custom views are for what's left,
and are what makes "the agent builds me a tool" possible at all.

## Where a view shows

- **As a block** in any page, an agent's notes or an Inbox item, with the
  data it's given: the item's draft, the folder the page links to.
- **As a page,** opened full width from its block, from a folder it
  matches, or from under its agent in the sidebar.
- **Beside it, the agent.** The agent panel next to an open view talks to
  the view's agent, which knows what the view shows ("make the intro
  chapter shorter").

## Views over content

Storage becomes a place in the window, as pages and databases are. A
**folder** is one: a local folder first, later Drive, S3 or R2 through a
connection.

- **Where a folder is, is per device.** "Video drafts" is
  `~/Movies/Drafts` on this Mac. The folder's entry and the views sync;
  the files don't. A device without the folder says it isn't there.
  This is a way of keeping large files out of Git
  ([product-design.md](product-design.md#what-stays-out-of-git)), until
  the large-file store gives every device the same files.
- **A view says what it matches.** Files grouped by name
  (`draft-03.mp4`, `draft-03.srt`, `draft-03.md`, `thumb-03a.png`) show
  as one item, not four files. A folder opens as a grid or list, with
  every view that matches it; when several do, the folder keeps the one
  chosen as its default.
- **Files are how the agent and the view talk.** The agent writes files
  beside the video (chapters, a description, thumbnail options) and the
  view shows them. Subtitles fixed in the view are saved to the `.srt`,
  and the agent sees them in its next run. No special format between
  them, and everything still opens in Finder or an editor.

```text
| Video drafts > draft-03                             [Approve] [...] |
| +-------------------------------+  Chapters                         |
| |                               |  00:00 Intro                      |
| |      player, with subtitles   |  01:12 The problem      <- here   |
| |      shown and editable       |  04:30 Refactoring                |
| +-------------------------------+                                   |
| [===|=========================]    Thumbnails                       |
|                                    [a] [b] [c]   Choose ->          |
| Description (draft-03.md, editable)                                 |
| In this video I show how to...                                      |
```

## Everything is a tool call

```text
  view (sandboxed frame, no network)
        |  call("stripe.create_invoice", {...})
        v
  the app: checks the manifest, asks first, adds credentials, logs
        |
        +-- files          a folder: local, later Drive or S3
        +-- the space      pages, databases, Inbox items
        +-- MCP servers    Stripe, YouTube, a posting service; local or remote
        +-- agent scripts  backend code the agent wrote, run as a local MCP server
```

The agent already works through tools, so a view is a frontend over the
same tools the agent uses, without the AI in between. That gives:

- **Views that are easy to build.** The agent writes HTML that calls tools
  it already knows, and can try those calls itself.
- **One set of permissions.** Connections, scopes and "Asks first" hold
  for a call from a view as for one from the agent.
- **A backend of its own where none exists.** When no MCP server fits,
  the agent writes one: a script in its folder, run on the device as a
  small MCP server, with the hosts and connections it may use declared in
  the manifest.
- **Credentials that stay in the keychain.** A view never holds a key; the
  app adds credentials when it forwards a call
  ([agents-design.md](agents-design.md#decided-so-far)).

What a view can do:

| Call | What happens | How fast |
|---|---|---|
| Read files | List and read the item or folder it was opened on, nothing outside it | At once |
| Stream a file | Video and audio, served by the app with range requests, so a 4 GB render plays without loading it | At once |
| Write files | In that item or folder, when the manifest says so and a person allowed it | At once |
| Read and write the space | Rows of the agent's tables, and of others it may read; data the view collects syncs and merges like any row | At once |
| Call a tool | An MCP server's tool or the agent's own script: fetch stats for another range | Seconds |
| Run a skill | Start the agent, with what the person chose as its input ("redo thumbnail b, brighter"); the result arrives in the view or the Inbox | Minutes |
| An action | A declared side effect, such as creating an invoice, through [Asks first](#asks-first-in-a-view) | Waits for a person |

Calling a tool and running a skill are different on purpose. Exploring a
dashboard can't wait for an AI: it needs code the agent wrote once and
that then runs by itself. A run is for work that needs judgment.

## Asks first in a view

An action with side effects asks first, as it does for the agent
([agents-design.md](agents-design.md#asks-first)). From a view, the
confirmation is the app's, drawn outside the frame, with the call's
actual arguments: "Create an invoice for €1,200 to Acme BV?" A view can
fake a click on its own button, but not on the app's. "Always allow"
there lets the view, and the agent, do that action alone from then on,
as it does in the Inbox.

## MCP Apps

MCP Apps ([SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp),
stable since 2026-01-26) is the MCP extension for interfaces a host shows.
What it has that fits:

- A view is an HTML resource with a `ui://` address (MIME type
  `text/html;profile=mcp-app`), and a tool points to it with
  `_meta.ui.resourceUri`.
- The host shows it in a sandboxed frame. Without a declared policy it
  gets no network at all (`connect-src 'none'`); a resource may declare
  the domains it needs, and the host may allow fewer.
- It talks to the host in JSON-RPC over `postMessage`: it calls
  `tools/call` and `resources/read`, can add a message to the
  conversation (`ui/message`) and asks to open links; the host sends it
  the tool's input and result, and its theme, colours and fonts.
- A tool can be for the view only (`_meta.ui.visibility: ["app"]`), so
  the agent doesn't see the many small tools a dashboard needs.

So views built in Sawmill can work in other MCP hosts, and an MCP server
that ships its own interface works in Sawmill unchanged. What Sawmill
adds on top:

- **No network for views an agent built.** The app grants their declared
  domains nothing; everything goes through tool calls. A view an outside
  MCP server ships gets what its server declares, as other hosts allow.
- **Consent.** MCP Apps leaves consent for a view's tool calls to the
  host. Here, "Asks first" decides, with the app's own confirmation.
- **Files and streaming,** matching content, showing as a block or a page,
  and the agent maintaining the view.

## The format

A view belongs to an agent, in its folder (this replaces the earlier
`ui/`):

```text
agents/<agent-id>/views/<view-id>/
  view.json      title, sizes, what it matches, what it reads and writes,
                 the tools and actions it may call
  index.html     with its scripts and styles, for a custom view
agents/<agent-id>/scripts/<name>/
                 a backend of its own, run as a local MCP server
```

A sketch of `view.json` for the video draft viewer:

```json
{
  "actions": ["approve_draft"],
  "kind": "custom",
  "matches": {
    "group_by": "stem",
    "needs": ["*.mp4"],
    "uses": ["*.chapters.txt", "*.md", "*.srt", "thumb-*.png"]
  },
  "sizes": ["block", "page"],
  "skills": ["make-chapters", "thumbnails"],
  "title": "Video draft",
  "writes": ["*.chapters.txt", "*.md", "*.srt"]
}
```

A composed view has `"kind": "composed"` and its layout in the same file,
with no HTML.

The view gets a small kit from the app: its colour tokens for light and
dark, its fonts and a few web components (button, table, chart), so a view
looks at home and the agent writes less code.

## Data

- **Live reads** (a Stripe balance, today's YouTube numbers) are tool
  calls, cached on the device in `.docsync/`, never synced.
- **What's worth keeping** (subscribers over time) is written to a
  database by the agent or a schedule. As elsewhere: store what the agent
  made, refer to what it read
  ([agents-design.md](agents-design.md#keeping-the-data-small)).
- **Indexes and thumbnails** of large folders are device-only too.

## Trust

A custom view and an agent's script are code that runs, and they can
reach your files and your services.

- **Approved on each device, tied to their contents.** A view or script
  written on another device or by another person waits for approval on
  this one ("Video pipeline changed its draft viewer. Allow?"). What you
  built on this device is trusted. This is the rule for
  [running synced code](agents-design.md#open-issues).
- **No more than its scope.** A view reaches the item or folder it was
  opened on, the tables and tools its manifest declares, and nothing
  else. Writing files needs the manifest to say so and a person to allow
  it.
- **Scripts declare their hosts and connections,** and the app runs them
  with only those.
- **Without credentials,** a view over Stripe shows "Connect Stripe" to
  someone who hasn't, and the rest of it still works.

## Keeping it working

APIs change and views break, and the person using one usually can't fix
it.

- **Errors go to the agent:** the view's console errors and failed calls
  are kept with it, and "Fix this" on a broken view starts the agent with
  them.
- **The agent can look at its view:** render it with test data and take a
  screenshot, to check its work before a person sees it.
- **The history keeps every version,** so a change that made things worse
  is undone in one step.

## Order

Each step adds one new thing:

1. **The video draft viewer.** One local folder and one custom view,
   built by the video pipeline agent on its own Mac, so no approval is
   needed yet. It proves the frame, the bridge, matching, grouping by
   name, streaming, writing files back and running a skill.
2. **YouTube analytics.** Reads through an MCP server, a cache on the
   device and snapshots in a database. It proves calling tools, the
   agent's own scripts and composed views.
3. **Stripe invoices.** The first write to an outside service. It proves
   the app's own confirmation and "Always allow".
4. **Social media scheduling.** A posting service through MCP, or a
   backend of our own once runners exist
   ([roadmap step 9](roadmap.md#9-triggers-and-runners)). Tried with
   standard parts first, to see how far composed views go.

Approval across devices, shared folders in cloud storage and views in
shared spaces come after the first works in daily use.

## Open issues

- **Composed views' format.** Which parts, how they bind to databases,
  tools and files, and how it relates to the database views a page
  already has.
- **Where a view shows by default.** On folders it matches across every
  space it can read, or only those its agent works on (`works_on`).
- **A view without an agent.** Every view belongs to an agent for now.
  Whether a space may have views of its own, built by Sawyer, is open.
- **The script runner.** What runs an agent's scripts (Node, Deno with its
  permissions, or the harness), and how a script is limited to its
  declared hosts.
- **Folders in the window.** Where they show in the sidebar, and how a
  folder is added and given its place on each device.
- **Cloud storage.** Drive, S3 or R2 as folders, through connections, and
  how that relates to the large-file store.
- **Many people, one view.** Two people editing the same subtitles from
  two devices: files in a local folder don't merge.
- **How MCP Apps evolves.** A draft version of the extension is in
  progress; we follow the stable one.
