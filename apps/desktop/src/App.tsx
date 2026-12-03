import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Plus, X } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type AgentSummary,
  type InboxItem,
  type PageDisplay,
  type PageDisplayKey,
  type PageSummary,
  type SyncStatus,
  type WorkspaceEntry,
  type WorkspaceInfo,
  api,
  errorText,
  events,
  failed,
  spaceApi,
  updates,
} from "./api.ts";
import { type AgentDoc, AgentDocView } from "./AgentDocView.tsx";
import { AgentPage } from "./AgentPage.tsx";
import { ChatButton, ChatPanel, answers } from "./ChatPanel.tsx";
import { NEW_AGENT, newChatId } from "./chat.ts";
import { DevPanel, useDevPanel } from "./DevPanel.tsx";
import { ask, message } from "./Dialogs.tsx";
import { PagesArt } from "./Graphics.tsx";
import { favoritePages } from "./favorites.ts";
import { type Place, NO_HISTORY, step as stepHistory, visit } from "./history.ts";
import { importNotice } from "./importing.ts";
import { type ItemAnswer, type ItemRef, Held, allItems, byAgent, chatAbout, sameItem } from "./inbox.ts";
import { InboxView } from "./InboxView.tsx";
import { TrashView } from "./TrashView.tsx";
import { agentInstead } from "./navigation.ts";
import { log } from "./devlog.ts";
import { PagePeek } from "./PagePeek.tsx";
import type { Linkable } from "./pageLinks.tsx";
import { PageView, type PageViewHandle } from "./PageView.tsx";
import { linkTarget } from "./links.ts";
import type { PageMove } from "./pageMoves.ts";
import { displayOrder, trail } from "./pageTree.ts";
import { chatLayout, chatOpen } from "./preferences.ts";
import { Search } from "./Search.tsx";
import { Settings, type SettingsSection } from "./Settings.tsx";
import type { SearchAction } from "./search.ts";
import { inCodeBlock, useModHeldMark, useShortcuts } from "./shortcuts.ts";
import { ShortcutsHelp } from "./ShortcutsHelp.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { CHAT_WIDTH, useChatWidth, useSidebarLayout } from "./sidebarLayout.ts";
import { notesSeen, unseenRelease } from "./releaseNotes.ts";
import { SendingNote } from "./SendingNote.tsx";
import { useSlide } from "./slide.ts";
import { SpaceContext } from "./space.ts";
import { PageTitleBar, SidebarToggle } from "./TitleBar.tsx";
import { Welcome } from "./Welcome.tsx";
import { WhatsNew } from "./WhatsNew.tsx";
import {
  keepCollapsed,
  keepLastAgent,
  keepLastPage,
  keepLastSpace,
  readCollapsed,
  readLastAgent,
  readLastPage,
  readLastSpace,
} from "./windowPlace.ts";

/** The least room the page keeps when the chat beside it is widened. */
const PAGE_ROOM = 420;

// The same empty lists every time, so what depends on them isn't redone.
const NO_PAGES: PageSummary[] = [];
const NO_AGENTS: AgentSummary[] = [];

/** The page open in the middle, and the space it's in. */
interface Selected {
  space: string;
  page: string;
}

export function App() {
  // Every space on this device, opened at start; null until then.
  const [spaces, setSpaces] = useState<WorkspaceEntry[] | null>(null);
  // A space just added on the welcome screen, to show (a new object each time).
  const [added, setAdded] = useState<{ path: string } | null>(null);

  // Saves the open page before a restart into an update; set while one is open.
  const beforeRestart = useRef(async () => {});
  // "Check for Updates…" in the app menu, also over the welcome screen.
  useEffect(() => {
    const unlisten = events.onUpdateChecked(async (report) => {
      if (!report.restart) return message(report.text, { title: report.title });
      if (!(await ask(report.text, { title: report.title, okLabel: "Restart now", cancelLabel: "Later" }))) return;
      try {
        await beforeRestart.current();
        await updates.restart();
      } catch (e) {
        log("error", "ui", `Couldn't restart to update: ${errorText(e)}`);
      }
    });
    return () => void unlisten.then((f) => f());
  }, []);

  useEffect(() => {
    api.openWorkspaces().then(setSpaces, (e) => {
      log("error", "ui", `Couldn't open the workspaces: ${errorText(e)}`);
      setSpaces([]);
    });
  }, []);

  const refresh = useCallback(async () => {
    const list = await api.listWorkspaces();
    setSpaces(list);
    return list;
  }, []);

  const opened = useCallback(
    (w: WorkspaceInfo) => {
      setAdded({ path: w.path });
      void refresh();
    },
    [refresh],
  );

  if (!spaces) return <div className="splash" />;
  if (!spaces.some((s) => s.info)) return <Welcome onOpened={opened} />;
  return (
    <WorkspaceView
      spaces={spaces}
      setSpaces={setSpaces}
      refresh={refresh}
      added={added}
      onAdded={opened}
      beforeRestart={beforeRestart}
    />
  );
}

function WorkspaceView({
  spaces,
  setSpaces,
  refresh,
  added,
  onAdded,
  beforeRestart,
}: {
  /** Every space on this device, in the sidebar's order; at least one is open. */
  spaces: WorkspaceEntry[];
  setSpaces: (update: (now: WorkspaceEntry[] | null) => WorkspaceEntry[] | null) => void;
  /** List the spaces again. */
  refresh: () => Promise<WorkspaceEntry[]>;
  /** A space just added, to show. */
  added: { path: string } | null;
  /** A space was added (on the welcome screen over this one). */
  onAdded: (w: WorkspaceInfo) => void;
  /** Set to what a restart into an update waits for. */
  beforeRestart: { current: () => Promise<void> };
}) {
  const open = spaces.flatMap((s) => (s.info ? [s.info] : []));
  const [pages, setPages] = useState<Record<string, PageSummary[]>>({});
  const [statuses, setStatuses] = useState<Record<string, SyncStatus | null>>({});
  const [selected, setSelected] = useState<Selected | null>(null);
  // Each open space's agents, and the one whose page is open in place of a page.
  const [agents, setAgents] = useState<Record<string, AgentSummary[]>>({});
  // With `doc`, one of its skills is open in the editor instead.
  const [openAgent, setOpenAgent] = useState<{ space: string; agent: string; doc?: AgentDoc } | null>(null);
  // Each open space's Inbox items, and the Inbox when it's open in place of a page: its list, or one item.
  const [inboxItems, setInboxItems] = useState<Record<string, InboxItem[]>>({});
  const [inbox, setInbox] = useState<{ item: ItemRef | null } | null>(null);
  // The open page's space, or with none open the space last worked in.
  const [chosenSpace, setChosenSpace] = useState(() => readLastSpace());
  const current = open.find((w) => w.path === chosenSpace) ?? open[0]!;
  const [collapsed, setCollapsed] = useState(readCollapsed);
  // "Add workspace…": the welcome screen over the window.
  const [adding, setAdding] = useState(false);
  // The current space's page list has arrived, and with it the page that was open last.
  const [listed, setListed] = useState(false);
  // The open page's title while it's typed, for the title bar.
  const [draftTitle, setDraftTitle] = useState<{ id: string; title: string } | null>(null);
  // The open page's display options (text size, width), for the page and its menu.
  const [display, setDisplay] = useState<{ id: string; display: PageDisplay } | null>(null);
  // Text to select once the open page loads, when it was opened from a search.
  const [reveal, setReveal] = useState<string | null>(null);
  const sidebar = useSidebarLayout();
  const [error, setErrorState] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"search" | "shortcuts" | "settings" | "whatsNew" | "trash" | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>();
  // The space Settings shows: the current one unless it was opened from another's menu.
  const [settingsSpace, setSettingsSpace] = useState<string | null>(null);
  const openSettings = (section?: SettingsSection, space?: string) => {
    setSettingsSection(section);
    setSettingsSpace(space ?? null);
    setDialog("settings");
  };
  const settingsWorkspace = open.find((w) => w.path === settingsSpace) ?? current;
  // The AI chat: floating over the page or beside it. Once shown it stays in
  // the window, hidden when closed, so an answer in the making isn't lost.
  const chatShown = chatOpen.use() === "on";
  const chatBeside = chatLayout.use() === "sidebar";
  const chatWidth = useChatWidth();
  const [chatUsed, setChatUsed] = useState(chatShown);
  useEffect(() => {
    if (chatShown) setChatUsed(true);
  }, [chatShown]);
  const [chatOpened, setChatOpened] = useState(0);
  const showChat = () => {
    chatOpen.set("on");
    setChatOpened((n) => n + 1);
  };
  // A new chat with an agent (or one making an agent), until the chat has started it.
  const [chatWith, setChatWith] = useState<{ agent: string; draft?: string } | null>(null);
  const clearChatWith = useCallback(() => setChatWith(null), []);
  // Another AI may have been connected in Settings.
  const [aiVersion, setAiVersion] = useState(0);
  useEffect(() => {
    if (dialog === "settings") return () => setAiVersion((n) => n + 1);
  }, [dialog]);
  const setError = useCallback((message: string | null) => {
    if (message) log("error", "ui", `Shown to the user: ${message}`);
    setErrorState(message);
  }, []);
  const dev = useDevPanel();
  const devSlide = useSlide<HTMLElement>(dev.open);
  // Who is reading: in a conflict block, their own versions say "You".
  const reader = {
    person: current.person,
    personId: current.personId,
    device: current.device,
    deviceId: current.deviceId,
  };
  // Bumped when files change on disk, so the open page rereads its file.
  const [diskVersion, setDiskVersion] = useState(0);
  const page = useRef<PageViewHandle>(null);
  const currentRef = useRef(current.path);
  currentRef.current = current.path;

  /** A space's info changed: a rename, a move, who is signed in. */
  const updateInfo = useCallback(
    (w: WorkspaceInfo) =>
      setSpaces((now) => now?.map((s) => (s.info?.path === w.path ? { ...s, name: w.name, info: w } : s)) ?? now),
    [setSpaces],
  );

  const reload = useCallback(
    async (space: string) => {
      // Files changed: an agent may have been made, changed or removed too.
      spaceApi(space)
        .agents.list()
        .then((list) => setAgents((now) => ({ ...now, [space]: list })), () => {});
      // Or reported something, or an item was marked done on another device.
      spaceApi(space)
        .inbox.list()
        .then((list) => setInboxItems((now) => ({ ...now, [space]: list })), () => {});
      try {
        const list = await spaceApi(space).listPages();
        setPages((now) => ({ ...now, [space]: list }));
        return list;
      } catch (e) {
        setError(failed("read the pages of this workspace", e));
        return [];
      }
    },
    [setError],
  );

  // Every open space's pages and sync status, as spaces open.
  const openPaths = open.map((w) => w.path).join("\n");
  useEffect(() => {
    for (const space of openPaths.split("\n")) {
      void reload(space);
      void spaceApi(space)
        .syncStatus()
        .then((s) => s && setStatuses((now) => (now[space] ? now : { ...now, [space]: s })), () => {});
    }
  }, [openPaths, reload]);

  // Start on the page that was open last, if it's still there, or the
  // agent's page, once the agents are listed.
  const currentPages = pages[current.path];
  const lastAgent = useRef<string | null>(null);
  useEffect(() => {
    if (listed || !currentPages) return;
    lastAgent.current = readLastAgent(current.path);
    const last = readLastPage(current.path);
    if (!lastAgent.current && last && currentPages.some((p) => p.id === last))
      setSelected((now) => now ?? { space: current.path, page: last });
    setListed(true);
  }, [listed, currentPages, current.path]);
  const currentAgents = agents[current.path];
  useEffect(() => {
    const last = lastAgent.current;
    if (!last || !currentAgents) return;
    lastAgent.current = null;
    if (selected || openAgent) return;
    if (currentAgents.some((a) => a.id === last)) setOpenAgent({ space: current.path, agent: last });
    else {
      // It's gone: the last page, then.
      keepLastAgent(current.path, null);
      const page = readLastPage(current.path);
      if (page && currentPages?.some((p) => p.id === page)) setSelected({ space: current.path, page });
    }
  }, [listed, currentAgents]);

  useEffect(() => {
    const unlisten = [
      events.onSyncStatus((space, status) => setStatuses((now) => ({ ...now, [space]: status }))),
      events.onWorkspaceChanged((space) => {
        log("debug", "ui", `Workspace changed on disk: reloading ${space}`);
        void reload(space);
        if (space === currentRef.current) setDiskVersion((n) => n + 1);
        // Another device may have renamed it.
        void refresh();
      }),
      events.onWorkspaceInfo((w) => {
        log("info", "ui", w.movedTo ? `Moved to ${w.movedTo.label}; not followed yet` : `Kept in ${w.keptIn}`);
        updateInfo(w);
      }),
      // Signing in or out can change who new edits are by.
      events.onAccountChanged(() => void refresh()),
    ];
    return () => unlisten.forEach((u) => void u.then((f) => f()));
  }, [reload, refresh, updateInfo]);

  // A newer version installed in the background (release builds only).
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  useEffect(() => {
    void updates.ready().then(setUpdateVersion, () => {});
    const unlisten = events.onUpdateReady(setUpdateVersion);
    return () => void unlisten.then((f) => f());
  }, []);
  // This version's release notes, pointed out until they've been seen.
  const [running, setRunning] = useState<string | null>(null);
  useEffect(() => void getVersion().then(setRunning, () => {}), []);
  const seen = notesSeen.use();
  const newNotes = running ? unseenRelease(running, seen) : null;
  const showWhatsNew = () => {
    if (running) notesSeen.set(running);
    setDialog("whatsNew");
  };
  const flush = async () => {
    await page.current?.flush();
  };
  beforeRestart.current = flush;
  useEffect(() => () => void (beforeRestart.current = async () => {}), [beforeRestart]);
  const restartToUpdate = async () => {
    await flush();
    await updates.restart();
  };

  // The app menu's "Settings…" and "What's New…".
  const coveredNow = useRef(adding);
  coveredNow.current = adding;
  useEffect(() => {
    const unlisten = [
      events.onOpenSettings(() => {
        if (!coveredNow.current) openSettings();
      }),
      events.onOpenWhatsNew(() => {
        if (!coveredNow.current) showWhatsNew();
      }),
    ];
    return () => unlisten.forEach((u) => void u.then((f) => f()));
    // openSettings and showWhatsNew only set state and use refs.
  }, []);

  // An AI agent shows a page: it may have just made it, so the list first.
  const showPage = useRef<(space: string, id: string) => void>(() => {});
  showPage.current = (space, id) => void reload(space).then(() => select(space, id));
  useEffect(() => {
    const unlisten = events.onShowPage((space, id) => showPage.current(space, id));
    return () => void unlisten.then((f) => f());
  }, []);

  // Save before the window goes away or loses focus (and so before a sync on refocus).
  useEffect(() => {
    const flush = () => void page.current?.flush();
    window.addEventListener("blur", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("blur", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  // If the open page disappears (deleted here or by a sync, or its space
  // closed), close it.
  useEffect(() => {
    if (!selected) return;
    const list = pages[selected.space];
    const gone = !open.some((w) => w.path === selected.space) || (list?.length && !list.some((p) => p.id === selected.page));
    if (gone) setSelected(null);
  }, [pages, selected, openPaths]);

  useEffect(() => {
    if (selected) keepLastPage(selected.space, selected.page);
    // A page opened, however it was: in place of an agent's page or the Inbox.
    if (selected) {
      setOpenAgent(null);
      setInbox(null);
      keepLastAgent(selected.space, null);
    }
  }, [selected]);
  useEffect(() => {
    if (!openAgent) return;
    setInbox(null);
    keepLastAgent(openAgent.space, openAgent.agent);
  }, [openAgent]);

  // If the open agent disappears (deleted, or its space closed), close its page.
  useEffect(() => {
    if (!openAgent) return;
    const list = agents[openAgent.space];
    const gone = !open.some((w) => w.path === openAgent.space) || (list && !list.some((a) => a.id === openAgent.agent));
    if (gone) setOpenAgent(null);
  }, [agents, openAgent, openPaths]);
  useEffect(() => keepLastSpace(current.path), [current.path]);

  // A space just added shows, open, with nothing selected yet.
  useEffect(() => {
    const space = added?.path;
    if (!space || !open.some((w) => w.path === space)) return;
    void page.current?.flush();
    setSelected(null);
    setChosenSpace(space);
    setCollapsed((now) => (now.has(space) ? new Set([...now].filter((s) => s !== space)) : now));
  }, [added, openPaths]);

  const select = async (space: string, id: string | null, find: string | null = null) => {
    await page.current?.flush();
    setPeek(null);
    setReveal(find);
    setChosenSpace(space);
    setSelected(id ? { space, page: id } : null);
  };

  // An agent's page, or with `doc` one of its skills or a new one.
  const selectAgent = async (space: string, id: string, doc?: AgentDoc) => {
    await page.current?.flush();
    setPeek(null);
    setChosenSpace(space);
    setSelected(null);
    setOpenAgent({ space, agent: id, doc });
  };

  // The Inbox, in place of a page: its list, or with `item` one item, in
  // its space, so its links and the chat beside it are that space's.
  const openInbox = async (item: ItemRef | null = null) => {
    await page.current?.flush();
    setPeek(null);
    setSelected(null);
    setOpenAgent(null);
    if (item) setChosenSpace(item.space);
    // Only what says which item it is: the history compares places.
    setInbox({ item: item && { space: item.space, agent: item.agent, id: item.id } });
  };
  const openItem = useCallback((item: ItemRef | null) => void openInbox(item), []);

  // Done or answered: gone from the list right away, and from the file a moment later.
  const dropItem = (item: ItemRef) =>
    setInboxItems((now) => ({
      ...now,
      [item.space]: (now[item.space] ?? []).filter((i) => i.agent !== item.agent || i.id !== item.id),
    }));
  const doneItem = async (item: ItemRef) => {
    dropItem(item);
    try {
      await spaceApi(item.space).inbox.done(item.agent, item.id);
    } catch (e) {
      setError(failed("take it out of the Inbox", e));
      void reload(item.space);
    }
  };

  // Items' decisions answered, one or several at once: each agent carries
  // on from its answers in a chat of its own, which nobody has to open. If
  // they don't get through, the items are back and the window says why.
  const relays = useRef(new Set<string>());
  const sendAnswers = (given: ItemAnswer[]) => {
    for (const group of byAgent(given)) {
      const { space, agent } = group[0];
      group.forEach(dropItem);
      const chat = newChatId();
      relays.current.add(`${space}\n${chat}`);
      const said = group.map((one) => one.said).join("\n");
      void answers.ask(
        (chat, _agent, _question, _page, onProgress) =>
          spaceApi(space).inbox.answer(
            chat,
            agent,
            group.map((one) => ({ id: one.id, options: one.options })),
            said,
            onProgress,
          ),
        { workspace: space, chat, agent },
        said,
        null,
      );
    }
  };
  // An answer waits a moment before it goes, out of the list already, so it can be taken back.
  const sending = useRef(sendAnswers);
  sending.current = sendAnswers;
  const held = useMemo(() => new Held((given) => sending.current(given)), []);
  const heldAnswers = useSyncExternalStore(held.subscribe, held.all);
  useEffect(
    () =>
      answers.onEnded((answered) => {
        if (!relays.current.delete(`${answered.workspace}\n${answered.chat}`)) return;
        const problem = "turn" in answered ? answered.turn.problem : answered.problem;
        if (problem) setError(`Your answer didn't get through. ${problem}`);
        // The item is back then; or the agent left something new.
        void reload(answered.workspace);
      }),
    [reload, setError],
  );

  // The chat that makes an agent is the space's own: chats belong to a space.
  const newAgent = async (space: string) => {
    if (space !== current.path) {
      await select(space, null);
      setOpenAgent(null);
    }
    setChatWith({ agent: NEW_AGENT });
    showChat();
  };

  const create = async (space: string, parent: string | null, title = "", kind: "page" | "database" = "page") => {
    try {
      await page.current?.flush();
      const at = spaceApi(space);
      const id = kind === "database" ? await at.createDatabasePage(title, parent) : await at.createPage(title, parent);
      await reload(space);
      setReveal(null);
      setChosenSpace(space);
      setSelected({ space, page: id });
      setCollapsed((now) => (now.has(space) ? new Set([...now].filter((s) => s !== space)) : now));
    } catch (e) {
      setError(failed(kind === "database" ? "make the database" : "make the page", e));
    }
  };

  const movePage = async (space: string, id: string, move: PageMove) => {
    try {
      await spaceApi(space).movePage(id, move.parent, move.positions);
    } catch (e) {
      setError(failed("move the page", e));
    }
    await reload(space);
  };

  const importPages = async (space: string, sources: string[]) => {
    try {
      await page.current?.flush();
      const result = await spaceApi(space).importMarkdown(sources, null);
      await reload(space);
      if (result.pages.length) {
        setReveal(null);
        setChosenSpace(space);
        setSelected({ space, page: result.pages[0] });
      }
      const notice = importNotice(result);
      if (notice) await message(notice, { title: "Import" });
    } catch (e) {
      setError(failed("import the files", e));
    }
  };

  // Closing, moving, deleting or locating a space: save the open page
  // first, so its last edits land where they belong, then list the spaces
  // again (with none open, the welcome screen shows).
  const changeSpaces = async (change: () => Promise<unknown>) => {
    try {
      await page.current?.flush();
      await change();
    } catch (e) {
      setError(failed("make that change", e));
    }
    await refresh().catch((e) => setError(failed("read the workspaces", e)));
  };

  // Shown in the new order at once, then saved.
  const reorderSpaces = (order: string[]) => {
    setSpaces((now) => now && order.flatMap((p) => now.filter((s) => s.path === p)));
    api.reorderWorkspaces(order).catch((e) => setError(failed("keep the workspaces in that order", e)));
  };

  const setFavorite = (space: string, id: string, favorite: boolean) =>
    void api
      .setFavorite(space, id, favorite)
      .then(updateInfo, (e) => setError(failed(favorite ? "add it to Favorites" : "take it out of Favorites", e)));

  const toggleSpace = (space: string) =>
    setCollapsed((now) => {
      const next = new Set(now);
      if (!next.delete(space)) next.add(space);
      keepCollapsed(next);
      return next;
    });

  // Stable for the open page: its views reread when these change.
  const selectedPage = selected?.page ?? null;
  const onDisplay = useCallback(
    (d: PageDisplay) => selectedPage && setDisplay({ id: selectedPage, display: d }),
    [selectedPage],
  );
  const onTitleChange = useCallback(
    (title: string) => selectedPage && setDraftTitle({ id: selectedPage, title }),
    [selectedPage],
  );
  const reloadCurrent = useCallback(() => void reload(currentRef.current), [reload]);
  // An agent changed from its page or the editor: the sidebar, and the open view, read it again.
  const agentChanged = useCallback(() => {
    reloadCurrent();
    setDiskVersion((n) => n + 1);
  }, [reloadCurrent]);
  // The skill that's open, to the Trash; its agent's page shows in its place,
  // first, so nothing reads the skill once it's gone.
  const openSkill = openAgent && openAgent.space === current.path && openAgent.doc?.kind === "skill" ? openAgent : null;
  const deleteSkill = async () => {
    if (!openSkill || openSkill.doc?.kind !== "skill") return;
    const { space, agent, doc } = openSkill;
    await selectAgent(space, agent);
    try {
      await spaceApi(space).agents.deleteSkill(agent, doc.id);
      agentChanged();
    } catch (e) {
      void selectAgent(space, agent, doc);
      setError(failed("move the skill to the Trash", e));
    }
  };
  // The agent whose page is open, to the Trash, with its skills and its own
  // databases: asked first. Another agent shows in its place (the Inbox when
  // there's none), first, so its page doesn't try to read it once it's gone.
  const shownAgent = openAgent && openAgent.space === current.path && !openAgent.doc ? openAgent : null;
  const deleteAgent = async () => {
    if (!shownAgent) return;
    const { space, agent } = shownAgent;
    const name = agents[space]?.find((a) => a.id === agent)?.name || "Untitled agent";
    const confirmed = await ask(
      `Move “${name}” to the Trash, with its skills, notes and its own databases? It can be restored from there.`,
      { title: "Delete agent", okLabel: "Move to Trash", danger: true },
    );
    if (!confirmed) return;
    const instead = agentInstead(agents, [space, ...open.map((w) => w.path)], space, agent);
    if (instead) await selectAgent(instead.space, instead.agent);
    else await openInbox();
    try {
      await spaceApi(space).agents.remove(agent);
      // Its space may not be the one shown now.
      void reload(space);
    } catch (e) {
      void selectAgent(space, agent);
      setError(failed("move the agent to the Trash", e));
    }
  };
  // What the title bar's Trash button and ⌘⇧⌫ move to the Trash: the open page, skill or agent.
  const removeShown = selectedPage
    ? () => void page.current?.remove()
    : openSkill
      ? () => void deleteSkill()
      : shownAgent
        ? () => void deleteAgent()
        : undefined;
  // A database's row open beside its database page (a side peek), shown
  // only while that page is: opening another page puts it away.
  const [peek, setPeek] = useState<{ space: string; host: string; row: string } | null>(null);
  const shownPeek = peek && peek.space === selected?.space && peek.host === selected.page ? peek.row : null;
  const closePeek = useCallback(() => setPeek(null), []);
  // Put away, it slides out over its database page. Opening another page
  // (the row itself, with "Open as page") takes it away at once.
  const peekSlide = useSlide<HTMLElement>(!!shownPeek);
  const lastPeek = useRef(peek);
  if (shownPeek) lastPeek.current = peek;
  const leaving = peekSlide.closing ? lastPeek.current : null;
  const peekRowShown = shownPeek ?? (leaving && leaving.space === selected?.space && leaving.host === selected.page ? leaving.row : null);
  const peekRow = (row: string) => selected && setPeek({ space: selected.space, host: selected.page, row });
  /** Open a row as the page itself; its title may be new, so the page list is read first. */
  const openRow = (row: string) => void reload(current.path).then(() => select(current.path, row));
  // The first page is on screen (or there's none to show): the first syncs
  // wait for that, so they don't hold up reading the page.
  const shown = useRef(false);
  const onShown = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    void api.workspaceShown();
  }, []);
  useEffect(() => {
    if (listed && !selected) onShown();
  }, [listed, selected, onShown]);
  const changeDisplay = async <K extends PageDisplayKey>(key: K, value: PageDisplay[K]) => {
    if (!selectedPage || display?.id !== selectedPage) return;
    const before = display.display;
    setDisplay({ id: selectedPage, display: { ...before, [key]: value } });
    try {
      await spaceApi(current.path).setPageDisplay(selectedPage, key, value);
    } catch (e) {
      setDisplay((now) => (now?.id === selectedPage ? { id: selectedPage, display: before } : now));
      setError(failed("change how the page is shown", e));
    }
  };
  const openDisplay = display && display.id === selectedPage ? display.display : null;
  const shownPages = currentPages ?? NO_PAGES;
  // Every open space's Inbox items in one list, without those whose answer is on its way.
  const shownInbox = allItems(inboxItems, open.map((w) => w.path)).filter(
    (item) => !heldAnswers.some((answer) => sameItem(answer, item)),
  );
  // The row on show as a page, if it is one, and the database page it belongs to.
  const shownRow = shownPages.find((p) => p.id === selectedPage && p.kind === "row" && p.parent);

  // Back and forward through the places shown in the middle. A skill being
  // made isn't one: going back to it would start another.
  const shownPlace: Place | null = inbox
    ? { kind: "inbox", item: inbox.item }
    : openAgent && openAgent.space === current.path
      ? openAgent.doc?.kind === "new"
        ? null
        : { kind: "agent", space: openAgent.space, agent: openAgent.agent, ...(openAgent.doc && { doc: openAgent.doc }) }
      : selected && { kind: "page", space: selected.space, page: selected.page };
  const [history, setHistory] = useState(NO_HISTORY);
  const shownKey = JSON.stringify(shownPlace);
  useEffect(() => {
    if (shownPlace) setHistory((now) => visit(now, shownPlace));
  }, [shownKey]);
  const stillThere = (place: Place) =>
    place.kind === "page"
      ? !!pages[place.space]?.some((p) => p.id === place.page)
      : place.kind === "agent"
        ? !!agents[place.space]?.some((a) => a.id === place.agent)
        : !place.item || shownInbox.some((item) => sameItem(item, place.item!));
  const backTo = stepHistory(history, -1, shownPlace, stillThere);
  const forwardTo = stepHistory(history, 1, shownPlace, stillThere);
  const goTo = (at: number | null) => {
    if (at === null) return;
    const place = history.places[at];
    setHistory((now) => ({ ...now, at }));
    if (place.kind === "page") void select(place.space, place.page);
    else if (place.kind === "agent") void selectAgent(place.space, place.agent, place.doc);
    else void openInbox(place.item);
  };
  // The mouse's back and forward buttons.
  const goBy = useRef((_by: -1 | 1) => {});
  goBy.current = (by) => goTo(by < 0 ? backTo : forwardTo);
  useEffect(() => {
    const onMouse = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      goBy.current(event.button === 3 ? -1 : 1);
    };
    window.addEventListener("mouseup", onMouse);
    return () => window.removeEventListener("mouseup", onMouse);
  }, []);

  const step = (by: 1 | -1) => {
    const order = displayOrder(shownPages.filter((p) => p.kind !== "row"));
    if (!order.length) return;
    const at = order.findIndex((p) => p.id === selectedPage);
    const next = at < 0 ? (by > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + by));
    void select(current.path, order[next].id);
  };

  // Every open space for ⌘K, the current one first: a new page goes there.
  const searchSpaces = [current, ...open.filter((w) => w !== current)].map((w) => ({
    path: w.path,
    name: w.name,
    pages: pages[w.path] ?? [],
  }));

  const runSearch = (action: SearchAction) => {
    setDialog(null);
    if (action.kind === "openPage") void select(action.space, action.id, action.reveal ?? null);
    else void create(current.path, null, action.title);
  };

  // What "[[" links to in the current space. One object, as the editors read it once per change.
  const shownAgents = currentAgents ?? NO_AGENTS;
  const linkable = useMemo<Linkable>(
    () => ({ pages: shownPages, agents: shownAgents, onPageCreated: reloadCurrent }),
    [shownPages, shownAgents, reloadCurrent],
  );

  const openLink = async (href: string) => {
    let target = linkTarget(href, shownPages, shownAgents);
    // A page made a moment ago ("/page" in the editor, or by an agent) that the list doesn't have yet.
    if (target.kind === "none" && /\/page\.md([?#]|$)/.test(href)) target = linkTarget(href, await reload(current.path), shownAgents);
    log("info", "ui", `Link clicked: ${href} (${target.kind})`);
    if (target.kind === "page") void select(current.path, target.id);
    else if (target.kind === "agent") void selectAgent(current.path, target.agent, target.skill ? { kind: "skill", id: target.skill } : undefined);
    else if (target.kind === "external") openUrl(target.url).catch((e) => setError(`Couldn't open ${target.url}: ${errorText(e)}`));
  };

  useModHeldMark();
  useShortcuts(adding ? {} : {
    search: () => setDialog((d) => (d === "search" ? null : "search")),
    toggleSidebar: sidebar.toggle,
    // In a code block, ⌘/ comments lines out, as in a code editor.
    showShortcuts: () => (inCodeBlock() ? false : setDialog((d) => (d === "shortcuts" ? null : "shortcuts"))),
    openSettings: () => (dialog === "settings" ? setDialog(null) : openSettings()),
    toggleChat: () => (chatShown ? chatOpen.set("off") : showChat()),
    newPage: () => void create(current.path, null),
    newSubpage: selectedPage ? () => void create(current.path, selectedPage) : undefined,
    previousPage: () => step(-1),
    nextPage: () => step(1),
    back: dialog ? undefined : () => goTo(backTo),
    forward: dialog ? undefined : () => goTo(forwardTo),
    deletePage: removeShown,
    syncNow: () => {
      log("info", "ui", "Save and sync requested from the keyboard");
      void page.current?.flush().then(() => open.forEach((w) => void spaceApi(w.path).syncNow()));
    },
    // A row beside its database ⇄ the row as the page.
    togglePeek: shownPeek
      ? () => openRow(shownPeek)
      : shownRow
        ? () => {
            const { space } = selected!;
            void select(space, shownRow.parent!).then(() => setPeek({ space, host: shownRow.parent!, row: shownRow.id }));
          }
        : undefined,
    toggleDevPanel: dev.enabled ? dev.toggle : undefined,
    toggleDevPanelSize: dev.enabled ? dev.toggleSize : undefined,
  });

  // The chat beside the page gets the width asked for, as long as the page
  // keeps room to read (but never less than the chat's minimum).
  const sidebarWidth = sidebar.hidden ? 0 : sidebar.width;
  const chatColumn = `clamp(${CHAT_WIDTH.min}px, calc(100vw - ${sidebarWidth + PAGE_ROOM}px), ${chatWidth.width}px)`;

  return (
    <SpaceContext.Provider value={current.path}>
      <div
        inert={adding}
        className={"layout" + (sidebar.hidden ? " sidebar-hidden" : "")}
        // The chat's column is always there, so it slides open and closed
        // as the sidebar's does.
        style={
          {
            "--chat-width": chatColumn,
            gridTemplateColumns: `${sidebarWidth}px 1fr ${chatShown && chatBeside ? "var(--chat-width)" : "0px"}`,
          } as CSSProperties
        }
      >
        <Sidebar
          spaces={spaces}
          pages={pages}
          statuses={statuses}
          current={current.path}
          selected={selected}
          favorites={favoritePages(open, pages)}
          onRemoveFavorite={(space, id) => setFavorite(space, id, false)}
          agents={agents}
          openAgent={openAgent}
          onSelectAgent={(space, id, doc) => void selectAgent(space, id, doc)}
          onNewAgent={(space) => void newAgent(space)}
          inboxCount={shownInbox.length}
          inboxOpen={!!inbox}
          onOpenInbox={() => void openInbox()}
          collapsed={collapsed}
          onToggleSpace={toggleSpace}
          onReorder={reorderSpaces}
          onSelect={(space, id) => void select(space, id)}
          onCreate={(space, parent) => void create(space, parent)}
          onMove={(space, id, move) => void movePage(space, id, move)}
          onCreateDatabase={(space) => void create(space, null, "", "database")}
          onImport={(space, sources) => void importPages(space, sources)}
          onWorkspaceChange={updateInfo}
          onSpacesChange={changeSpaces}
          onAddWorkspace={() => void Promise.resolve(page.current?.flush()).then(() => setAdding(true))}
          onError={setError}
          onOpenSettings={(space) => openSettings(space ? "workspace" : undefined, space)}
          onSearch={() => setDialog("search")}
          onOpenTrash={() => void Promise.resolve(page.current?.flush()).then(() => setDialog("trash"))}
          width={sidebar.width}
          hidden={sidebar.hidden}
          onResize={sidebar.setWidth}
          onOpenDevPanel={dev.enabled ? dev.toggle : undefined}
          updateVersion={updateVersion}
          newNotes={newNotes?.version ?? null}
          onShowWhatsNew={showWhatsNew}
          onRestartToUpdate={() => void restartToUpdate().catch((e) => setError(failed("restart to update", e)))}
        />
        <main className="main">
          <PageTitleBar
            onBack={backTo === null ? undefined : () => goTo(backTo)}
            onForward={forwardTo === null ? undefined : () => goTo(forwardTo)}
            trail={selectedPage ? trail(shownPages, selectedPage) : []}
            draftTitle={draftTitle && draftTitle.id === selectedPage ? draftTitle.title : null}
            sidebarHidden={sidebar.hidden}
            onSearch={() => setDialog("search")}
            onSelect={(id) => id !== selectedPage && void select(current.path, id)}
            onDelete={removeShown}
            favorite={!!selectedPage && current.favorites.includes(selectedPage)}
            onFavorite={(favorite) => selectedPage && setFavorite(current.path, selectedPage, favorite)}
            display={openDisplay}
            onDisplayChange={(key, value) => void changeDisplay(key, value)}
          />
          {error && (
            <div className="banner banner-error" role="alert">
              <span>{error}</span>
              <button className="icon-button" aria-label="Dismiss" title="Dismiss" onClick={() => setError(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <SendingNote held={heldAnswers} onUndo={() => held.undo()} />
          <div className="main-scroll">
            {inbox ? (
              <InboxView
                items={shownInbox}
                spaces={open}
                agents={agents}
                pages={pages}
                open={inbox.item}
                onOpen={openItem}
                onDone={(item) => void doneItem(item)}
                onAnswer={(given) => held.hold(given)}
                onUndo={heldAnswers.length ? () => held.undo() : undefined}
                onChat={(item) => {
                  // In its space, where the agent and its chats are.
                  setChosenSpace(item.space);
                  setChatWith({ agent: item.agent, draft: chatAbout(item) });
                  showChat();
                }}
                onOpenPage={(id) => void select(current.path, id)}
                onOpenLink={openLink}
              />
            ) : openAgent && openAgent.space === current.path && openAgent.doc ? (
              <AgentDocView
                key={`${openAgent.space}\n${openAgent.agent}\n${JSON.stringify(openAgent.doc)}`}
                agent={openAgent.agent}
                doc={openAgent.doc}
                diskVersion={diskVersion}
                onBack={() => setOpenAgent({ space: openAgent.space, agent: openAgent.agent })}
                onChanged={agentChanged}
                onOpen={(doc) => setOpenAgent({ ...openAgent, doc })}
                onOpenLink={openLink}
                onError={setError}
                linkable={linkable}
              />
            ) : openAgent && openAgent.space === current.path ? (
              <AgentPage
                key={`${openAgent.space}\n${openAgent.agent}`}
                id={openAgent.agent}
                space={current}
                diskVersion={diskVersion}
                onChat={() => {
                  setChatWith({ agent: openAgent.agent });
                  showChat();
                }}
                onChanged={agentChanged}
                onOpenLink={openLink}
                onError={setError}
                linkable={linkable}
              />
            ) : selectedPage ? (
              <PageView
                key={`${current.path}\n${selectedPage}`}
                ref={page}
                id={selectedPage}
                diskVersion={diskVersion}
                reveal={reveal}
                onOpenLink={openLink}
                onRenamed={reloadCurrent}
                onTitleChange={onTitleChange}
                display={openDisplay}
                onDisplay={onDisplay}
                onLoaded={onShown}
                onDeleted={async () => {
                  setSelected(null);
                  await reload(current.path);
                }}
                onError={setError}
                onOpenPage={openRow}
                onPeekPage={peekRow}
                reader={reader}
                linkable={linkable}
              />
            ) : listed && (
              <div className="empty">
                <PagesArt />
                <h2>{shownPages.length ? "Pick up where you left off" : "A fresh, empty workspace"}</h2>
                <p>{shownPages.length ? "Choose a page on the left, or start a new one." : "Start your first page: notes, plans, anything."}</p>
                <button className="button primary" onClick={() => void create(current.path, null)}>
                  <Plus size={15} aria-hidden /> New page
                </button>
              </div>
            )}
          </div>
          {peekRowShown && (
            <PagePeek
              id={peekRowShown}
              slide={peekSlide}
              diskVersion={diskVersion}
              reader={reader}
              linkable={linkable}
              onOpenLink={openLink}
              onRenamed={reloadCurrent}
              onError={setError}
              onOpenPage={openRow}
              onClose={closePeek}
            />
          )}
        </main>
        {chatUsed && (
          <ChatPanel
            // Chats belong to a space: another space shows its own.
            key={current.path}
            hidden={!chatShown}
            opened={chatOpened}
            layout={chatBeside ? "sidebar" : "overlay"}
            width={chatWidth.width}
            onResize={chatWidth.setWidth}
            onLayout={chatLayout.set}
            pages={shownPages}
            page={selectedPage}
            spaceName={current.name}
            aiVersion={aiVersion}
            onBeforeAsk={async () => void (await page.current?.flush())}
            onOpenLink={openLink}
            onOpenPage={(id) => void select(current.path, id)}
            onOpenAgent={(id) => void selectAgent(current.path, id)}
            onConnect={() => openSettings("ai")}
            onClose={() => chatOpen.set("off")}
            startWith={chatWith}
            onStarted={clearChatWith}
          />
        )}
        {!chatShown && <ChatButton onOpen={showChat} />}
        <SidebarToggle hidden={sidebar.hidden} onToggle={sidebar.toggle} />
        {devSlide.mounted && (
          <DevPanel
            slide={devSlide}
            maximized={dev.maximized}
            tab={dev.tab}
            onTab={dev.setTab}
            onToggleSize={dev.toggleSize}
            onClose={dev.toggle}
          />
        )}
        {dialog === "search" && (
          <Search spaces={searchSpaces} onAction={runSearch} onClose={() => setDialog(null)} />
        )}
        {dialog === "whatsNew" && <WhatsNew onClose={() => setDialog(null)} />}
        {dialog === "trash" && (
          <TrashView spaces={open} onRestored={(space) => void reload(space)} onError={setError} onClose={() => setDialog(null)} />
        )}
        {dialog === "shortcuts" && <ShortcutsHelp devPanel={dev.enabled} onClose={() => setDialog(null)} />}
        {dialog === "settings" && (
          <SpaceContext.Provider value={settingsWorkspace.path}>
            <Settings
              section={settingsSection}
              workspace={settingsWorkspace}
              onWorkspaceChange={updateInfo}
              onSpacesChange={changeSpaces}
              onShowShortcuts={() => setDialog("shortcuts")}
              onClose={() => setDialog(null)}
            />
          </SpaceContext.Provider>
        )}
      </div>
      {adding && (
        <Welcome
          onOpened={(w) => {
            setAdding(false);
            onAdded(w);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
    </SpaceContext.Provider>
  );
}
