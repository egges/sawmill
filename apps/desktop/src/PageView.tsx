import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { PageEditor, Reader, Writer } from "@sawmill/editor";
import { PageEditorView } from "@sawmill/editor/react";
import { type Ref, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type Conflict,
  type Page,
  type PageDisplay,
  type PageProperties as Properties,
  aiApi,
  errorText,
  failed,
} from "./api.ts";
import { ask } from "./Dialogs.tsx";
import { insideText, pagesInside } from "./pageTree.ts";
import { ConflictPanel } from "./ConflictPanel.tsx";
import { DatabasePageView } from "./DatabasePageView.tsx";
import { log } from "./devlog.ts";
import { PageIconControl, renderCalloutIconPicker, usePageIcon } from "./IconPicker.tsx";
import { PageProperties, type PropertyActions } from "./PageProperties.tsx";
import { PageSaver } from "./pageSaver.ts";
import { assetPath, imageUrl, isPageOpen, openPageView } from "./pageAssets.ts";
import { type Linkable, usePageLinks } from "./pageLinks.tsx";
import { Backlinks } from "./Backlinks.tsx";
import { useLinkPreview } from "./LinkPreview.tsx";
import { keepOpenToggles, readOpenToggles } from "./openToggles.ts";
import { iconPicture, useFindEmoji } from "./icons.ts";
import { SpaceContext, useSpace } from "./space.ts";
import { Waiting } from "./Waiting.tsx";
import { keepPlace } from "./pageScroll.ts";

export interface PageViewHandle {
  /** Write unsaved edits (title and body). */
  flush(): Promise<void>;
  /** Ask, then delete the page. */
  remove(): Promise<void>;
}

interface PageViewProps {
  id: string;
  /** Changes whenever files changed on disk. */
  diskVersion: number;
  /** Text to select and scroll to once the page loads (opened from a search). */
  reveal?: string | null;
  onOpenLink: (href: string) => void;
  onRenamed: () => void;
  /** The title as it's typed (or changed on disk), before the page list has it. */
  onTitleChange?: (title: string) => void;
  /** How the page is shown, as App has it (null until the page reports it). */
  display: PageDisplay | null;
  /** The page's display options as read from disk (on load, and when changed elsewhere). */
  onDisplay: (display: PageDisplay) => void;
  /** The page was read (or couldn't be). */
  onLoaded?: () => void;
  onDeleted: () => void;
  onError: (message: string) => void;
  /** Open another page: a database's row, from a database page. */
  onOpenPage: (id: string) => void;
  /** Open a database's row beside its database page (a side peek); without it, rows open in place. */
  onPeekPage?: (id: string) => void;
  /** Who is reading: their own versions in a conflict block say "You". */
  reader: Reader;
  /** What "[[" links to. */
  linkable: Linkable;
  ref?: Ref<PageViewHandle>;
}

/** Loads the page, then hands over to the editor once it has the body, or to the database page. */
export function PageView(props: PageViewProps) {
  const [page, setPage] = useState<Page | null>(null);
  const { id, onError, onRenamed, onLoaded } = props;
  const api = useSpace();
  useEffect(() => {
    let cancelled = false;
    api
      .readPage(id)
      .then((p) => {
        if (cancelled) return;
        setPage(p);
        // Front matter became the title: the sidebar should show it.
        if (p.metaChanged) onRenamed();
      })
      .catch((e) => onError(failed("open the page", e)))
      .finally(() => onLoaded?.());
    return () => {
      cancelled = true;
    };
    // Not on onRenamed: it only rereads the page list, so a new one needn't reload the page.
  }, [api, id, onError]);
  // The same object until the page is read again: the views redo their
  // setup when it changes.
  const database = useMemo(() => page?.database && { ...page, database: page.database }, [page]);
  if (!page)
    return (
      <div className="page">
        <Waiting />
      </div>
    );
  if (database) return <DatabasePageView {...props} initial={database} />;
  return <LoadedPage {...props} initial={page} />;
}

function LoadedPage({ id, initial, diskVersion, reveal, onOpenLink, onRenamed, onTitleChange, display, onDisplay, onDeleted, onError, reader, linkable, ref }: PageViewProps & { initial: Page }) {
  const [title, setTitle] = useState(initial.title);
  // The conflict blocks in the file, and how many the editor shows as blocks right now.
  const [conflicts, setConflicts] = useState<Conflict[]>(initial.conflicts);
  const [conflictsInPage, setConflictsInPage] = useState(0);
  // The file holds a conflict the editor can't show as a block (one inside
  // a code block, say): list them all above the page instead.
  const [listConflicts, setListConflicts] = useState(false);
  const [properties, setProperties] = useState<Properties | null>(initial.row?.properties ?? null);
  const pageIcon = usePageIcon(id, initial.icon, { onSaved: onRenamed, onError });
  const [notice, setNotice] = useState<string | null>(null);
  // A save problem the saver is retrying. Shown only if it lasts.
  const [problem, setProblem] = useState<string | null>(null);
  const [showProblem, setShowProblem] = useState(false);
  useEffect(() => {
    if (!problem) return setShowProblem(false);
    const timer = setTimeout(() => setShowProblem(true), 5000);
    return () => clearTimeout(timer);
  }, [problem]);
  const [busy, setBusy] = useState(false);
  const titleSaved = useRef(initial.title);
  const titleInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<PageEditor | null>(null);
  const api = useSpace();
  const article = useRef<HTMLElement>(null);
  // Where the page is scrolled to, noted while it shows (pageScroll.ts).
  const stopKeepingPlace = useRef<(() => void) | null>(null);
  // Before the next page replaces it: that moves the scroller.
  useLayoutEffect(() => () => stopKeepingPlace.current?.(), []);
  // The connected AI, for the editor's writing commands on selected text.
  // Without one a command says where to connect it.
  const writer = useMemo<Writer>(() => ({ rewrite: api.ai.write, stop: () => void aiApi.stop() }), [api]);
  const pageLinks = usePageLinks({ page: id }, linkable, onError);
  const linkPreview = useLinkPreview(linkable);
  const findEmoji = useFindEmoji();

  const [saver] = useState(
    () =>
      new PageSaver({
        base: initial.body,
        write: (base, body) => api.writePage(id, base, body),
        log: (message) => log("debug", "save", `Page ${id}: ${message}`),
        onEvent: (event) => {
          switch (event.kind) {
            case "conflicts": {
              // The page was just written or loaded, so the editor shows what the file holds.
              const editor = editorRef.current;
              setConflicts(event.conflicts);
              setListConflicts(!!editor && event.conflicts.length > editor.conflicts.length);
              break;
            }
            case "gone":
              log("warn", "save", `Page ${id} was deleted on another device while open`);
              setNotice("This page was deleted on another device. Your latest edits weren't saved.");
              break;
            case "saved":
              setProblem(null);
              break;
            case "problem":
              setProblem((now) => now ?? event.message);
              break;
          }
        },
      }),
  );

  const saveTitle = async () => {
    const next = titleInput.current?.value ?? title;
    if (next === titleSaved.current) return;
    titleSaved.current = next;
    try {
      await api.renamePage(id, next);
      onRenamed();
    } catch (e) {
      onError(failed("rename the page", e));
    }
  };

  useImperativeHandle(ref, () => ({
    flush: async () => {
      await Promise.all([saver.flush(), saveTitle()]);
    },
    remove,
  }));

  useEffect(() => {
    log("info", "ui", `Opened page ${id} (${initial.body.length} chars, ${initial.conflicts.length} conflicts)`);
    onDisplay(initial.display);
  }, [id, initial]);

  // Save edits when leaving the page. Once no view shows it any more, its
  // undo history is gone, so the files it no longer links to can go too.
  const space = useContext(SpaceContext);
  useEffect(() => {
    const key = `${space}\n${id}`;
    const close = openPageView(key);
    return () => {
      close();
      void saver
        .flush()
        .then(() => (isPageOpen(key) ? undefined : api.removeUnusedPageAssets(id)))
        .catch((e) => log("warn", "save", `Couldn't remove unused files of page ${id}: ${errorText(e)}`));
    };
  }, [saver]);

  // Files changed on disk: reread this page.
  const firstDiskVersion = useRef(diskVersion);
  useEffect(() => {
    if (diskVersion === firstDiskVersion.current) return;
    let cancelled = false;
    api
      .readPage(id)
      .then(async (page) => {
        if (cancelled) return;
        await saver.refresh(page);
        onDisplay(page.display);
        setProperties(page.row?.properties ?? null);
        pageIcon.reread(page.icon);
        if (document.activeElement !== titleInput.current && page.title !== titleSaved.current) {
          titleSaved.current = page.title;
          setTitle(page.title);
          onTitleChange?.(page.title);
        }
      })
      .catch(() => {}); // deleted: the page list update closes this view
    return () => {
      cancelled = true;
    };
  }, [diskVersion, id, saver]);

  // A new page starts with its title focused.
  useEffect(() => {
    if (!initial.title && !initial.body) titleInput.current?.focus();
  }, [initial]);

  const keep = async (index: number, version: number) => {
    setBusy(true);
    try {
      await saver.flush();
      await saver.loaded(await api.resolveConflict(id, index, version));
    } catch (e) {
      onError(failed("keep that version", e));
    } finally {
      setBusy(false);
    }
  };

  /** Show a property edit at once, save it, then read the properties back from disk. */
  const editProperties = async <T,>(local: ((p: Properties) => Properties) | null, save: () => Promise<T>) => {
    if (local) setProperties((p) => p && local(p));
    try {
      return await save();
    } catch (e) {
      onError(failed("save the properties", e));
      return null;
    } finally {
      await api
        .readPage(id)
        .then((page) => setProperties(page.row?.properties ?? null))
        .catch(() => {});
    }
  };

  const propertyActions: PropertyActions = {
    add: (name) => editProperties(null, () => api.addProperty(id, name, "text")),
    update: (key, change) =>
      void editProperties(
        (p) => ({ ...p, columns: p.columns.map((c) => (c.id === key ? { ...c, ...change } : c)) }),
        () => api.updateProperty(id, key, change),
      ),
    remove: (key) =>
      void editProperties(
        (p) => ({ ...p, columns: p.columns.filter((c) => c.id !== key) }),
        () => api.deleteProperty(id, key),
      ),
    set: (key, value) =>
      void editProperties(
        (p) => {
          const values = { ...p.values };
          if (value === null) delete values[key];
          else values[key] = value;
          return { ...p, values };
        },
        () => api.setProperty(id, key, value),
      ),
    onError,
  };

  const addImage = async (file: File) => {
    try {
      return await api.addPageAsset(id, file);
    } catch (e) {
      onError(failed("add the file", e));
      throw e;
    }
  };

  // An image in the page is copied where the person chooses; one on the web opens in the browser.
  const downloadImage = async (src: string) => {
    const path = assetPath(id, src);
    try {
      if (path === null) {
        if (/^https?:/i.test(src)) await openUrl(src);
        return;
      }
      const dest = await save({ title: "Download image", defaultPath: path.split("/").pop() });
      if (dest) await api.savePageAsset(`pages/${path}`, dest);
    } catch (e) {
      onError(`Couldn't download the image: ${errorText(e)}`);
    }
  };

  const remove = async () => {
    const question = initial.row
      ? `Delete “${title || "Untitled"}” from “${initial.row.name || "Untitled"}”?`
      : `Delete “${title || "Untitled"}”${insideText(pagesInside(await api.listPages(), id).length)}?`;
    const confirmed = await ask(question, {
      title: "Delete page",
      okLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deletePage(id);
      onDeleted();
    } catch (e) {
      onError(failed("delete the page", e));
    }
  };

  return (
    <article
      ref={article}
      className="page"
      data-width={(display ?? initial.display).width ?? undefined}
      data-text-size={(display ?? initial.display).textSize ?? undefined}
      onMouseDown={(e) => {
        // A click in the empty space below the last block: write on at the
        // end, as in Notion. Only on the page's background, never on text,
        // buttons or the editor's menus.
        const content = e.currentTarget.querySelector<HTMLElement>(".page-editor .ProseMirror");
        if (e.button !== 0 || !content || !editorRef.current) return;
        if (!isBackground(e.target as Element, e.currentTarget)) return;
        if (e.clientY <= content.getBoundingClientRect().bottom) return;
        e.preventDefault();
        editorRef.current.commands.continueAtEnd();
      }}
    >
      {notice && <div className="banner banner-warn">{notice}</div>}
      <PageIconControl page={id} icon={pageIcon.icon} onChange={pageIcon.change} />
      <header className="page-header">
        <input
          ref={titleInput}
          className="page-title"
          placeholder="Untitled"
          value={title}
          aria-label="Page title"
          onChange={(e) => {
            setTitle(e.target.value);
            onTitleChange?.(e.target.value);
          }}
          onBlur={() => void saveTitle()}
          onKeyDown={(e) => {
            // Enter or Esc: on to the text.
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              void saveTitle();
              (document.querySelector(".page-editor .ProseMirror") as HTMLElement | null)?.focus();
            }
          }}
        />
        {showProblem && (
          <span className="save-problem" title={problem ?? undefined}>
            Not saved yet
          </span>
        )}
      </header>
      {properties && <PageProperties properties={properties} database={initial.row?.name ?? ""} actions={propertyActions} />}
      <ConflictPanel
        conflicts={conflicts}
        inPage={conflictsInPage}
        listed={listConflicts}
        reader={reader}
        busy={busy}
        onKeep={(i, v) => void keep(i, v)}
        onShow={() => editorRef.current?.showConflict()}
      />
      <PageEditorView
        markdown={initial.body}
        reader={reader}
        onReady={(editor: PageEditor) => {
          editorRef.current = editor;
          setConflictsInPage(editor.conflicts.length);
          setListConflicts(initial.conflicts.length > editor.conflicts.length);
          // After those: a newer version that arrived meanwhile is shown now, and counts instead.
          saver.attach(editor);
          // Opened from a search: at what was found. Otherwise where it was left.
          const found = !!reveal && editor.commands.find(reveal);
          const scroller = article.current?.closest<HTMLElement>(".main-scroll, .page-peek-scroll");
          if (scroller) stopKeepingPlace.current = keepPlace(scroller, `${api.workspace}\n${id}`, !found);
          if (found) editor.view.focus();
        }}
        onChange={(editor: PageEditor) => {
          saver.changed();
          setConflictsInPage(editor.conflicts.length);
        }}
        onOpenLink={onOpenLink}
        openToggles={readOpenToggles(id)}
        onTogglesChange={(open) => keepOpenToggles(id, open)}
        imageSrc={(src) => imageUrl(api.workspace, id, src)}
        addImage={addImage}
        downloadImage={(src) => void downloadImage(src)}
        writer={writer}
        findEmoji={findEmoji}
        pageLinks={pageLinks}
        renderLinkPreview={linkPreview}
        renderIconPicker={renderCalloutIconPicker}
        iconPicture={iconPicture}
      />
      <Backlinks to={{ page: id }} diskVersion={diskVersion} linkable={linkable} onOpenLink={onOpenLink} />
    </article>
  );
}

/** Whether `target` is the page's empty background rather than something in it. */
function isBackground(target: Element, page: Element): boolean {
  return target === page || target.matches(".page-editor, .page-editor > div:not([class*='page-'])");
}
