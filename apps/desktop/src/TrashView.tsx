// The Trash, from the bottom of the sidebar: what was deleted in every open
// space, by a person or an agent, the last first. Restore brings an item
// back where it was (a page with the pages inside it, its database and
// files; an agent with its skills and own databases); "Delete forever"
// takes it out of the Trash on every device, and "Empty Trash" all of it.
import { useEffect, useMemo, useState } from "react";
import { Bot, FileText, RotateCcw, Search as SearchIcon, Sheet, Table2, Trash2, Zap } from "lucide-react";
import { type TrashItem, type WorkspaceInfo, failed, spaceApi } from "./api.ts";
import { ask } from "./Dialogs.tsx";
import { PageIcon } from "./IconPicker.tsx";
import { SpaceContext } from "./space.ts";
import { type SpaceTrashItem, allDeleted, keysBySpace, matches, trashLine } from "./trash.ts";
import { Waiting } from "./Waiting.tsx";

const KIND_ICONS = { page: FileText, row: FileText, database: Sheet, table: Table2, skill: Zap, agent: Bot };

export function TrashView({
  spaces,
  onRestored,
  onError,
  onClose,
}: {
  /** The open spaces. */
  spaces: WorkspaceInfo[];
  /** Something came back in `space`: its pages and agents are to be read again. */
  onRestored: (space: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const [bySpace, setBySpace] = useState<Record<string, TrashItem[]>>({});
  const [query, setQuery] = useState("");
  // Restored or deleted forever: gone from the list right away.
  const [done, setDone] = useState<Set<string>>(new Set());
  const paths = spaces.map((s) => s.path);
  const pathKey = paths.join("\n");

  // Each space's Trash, read again when its files change (a sync, an agent).
  useEffect(() => {
    const unlisten: Promise<() => void>[] = [];
    for (const space of paths) {
      const read = () =>
        spaceApi(space)
          .trash()
          .then(
            (items) => setBySpace((now) => ({ ...now, [space]: items })),
            (e) => onError(failed("read the Trash", e)),
          );
      void read();
      unlisten.push(spaceApi(space).onChanged(() => void read()));
    }
    return () => unlisten.forEach((u) => void u.then((stop) => stop()));
  }, [pathKey]);

  const loaded = paths.every((space) => bySpace[space]);
  const all = useMemo(() => allDeleted(bySpace, paths).filter((item) => !done.has(item.key)), [bySpace, pathKey, done]);
  const items = all.filter((item) => matches(item, query));
  const spaceName = (path: string) => spaces.find((s) => s.path === path)?.name ?? "";

  const restore = async (item: SpaceTrashItem) => {
    setDone((now) => new Set(now).add(item.key));
    try {
      await spaceApi(item.space).restore(item.key);
      onRestored(item.space);
    } catch (e) {
      setDone((now) => new Set([...now].filter((key) => key !== item.key)));
      onError(failed("restore it", e));
    }
  };

  // Out of the list at once; back in it if a space couldn't do it.
  const forget = async (going: SpaceTrashItem[], what: string) => {
    setDone((now) => new Set([...now, ...going.map((item) => item.key)]));
    for (const [space, keys] of keysBySpace(going)) {
      try {
        await spaceApi(space).deleteForever(keys);
      } catch (e) {
        setDone((now) => new Set([...now].filter((key) => !keys.includes(key))));
        onError(failed(what, e));
      }
    }
  };

  const deleteForever = async (item: SpaceTrashItem) => {
    const confirmed = await ask(
      `Delete “${item.title || "Untitled"}” forever? It leaves the Trash on every device, and can't be restored after that.`,
      { title: "Delete forever", okLabel: "Delete forever", danger: true },
    );
    if (confirmed) await forget([item], "delete it forever");
  };

  const empty = async () => {
    const going = all.length === 1 ? "Its one item leaves" : `All ${all.length} items leave`;
    const confirmed = await ask(
      `Delete everything in the Trash forever? ${going} the Trash on every device, and can't be restored after that.`,
      { title: "Empty Trash", okLabel: "Empty Trash", danger: true },
    );
    if (confirmed) await forget(all, "empty the Trash");
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="dialog search trash"
        role="dialog"
        aria-label="Trash"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="search-field">
          <SearchIcon size={16} className="search-field-icon" aria-hidden />
          <input
            autoFocus
            className="search-input"
            placeholder="Search the Trash"
            aria-label="Search the Trash"
            // No macOS typing suggestions: while one shows, the first click only closes it.
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            {...{ writingsuggestions: "false" }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul className="search-list" aria-label="Deleted">
          {!loaded && (
            <li className="search-empty">
              <Waiting />
            </li>
          )}
          {items.map((item) => {
            const Icon = KIND_ICONS[item.kind];
            return (
              <li key={`${item.space}\n${item.key}`} className="search-result trash-item">
                <span className="trash-icon" aria-hidden>
                  {item.icon ? (
                    <SpaceContext.Provider value={item.space}>
                      <PageIcon icon={item.icon} page={item.id} size={16} />
                    </SpaceContext.Provider>
                  ) : (
                    <Icon size={15} />
                  )}
                </span>
                <div className="search-result-text">
                  <div className="search-result-title">
                    <span className={item.title ? undefined : "untitled"}>{item.title || "Untitled"}</span>
                    {spaces.length > 1 && <span className="search-detail">{spaceName(item.space)}</span>}
                  </div>
                  <div className="search-snippet">{trashLine(item)}</div>
                </div>
                <div className="trash-actions">
                  <button
                    className="icon-button"
                    title="Restore"
                    aria-label={`Restore “${item.title || "Untitled"}”`}
                    onClick={() => void restore(item)}
                  >
                    <RotateCcw size={14} />
                  </button>
                  <button
                    className="icon-button"
                    title="Delete forever"
                    aria-label={`Delete “${item.title || "Untitled"}” forever`}
                    onClick={() => void deleteForever(item)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
          {loaded && items.length === 0 && (
            <li className="search-empty">{query.trim() ? "Nothing in the Trash matches." : "The Trash is empty."}</li>
          )}
        </ul>
        {all.length > 0 && (
          <div className="trash-footer">
            <span className="muted">
              {all.length} {all.length === 1 ? "item" : "items"}
            </span>
            <button className="button" onClick={() => void empty()}>
              Empty Trash
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
