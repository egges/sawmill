import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, FileText, Search as SearchIcon, Sheet, TextSearch } from "lucide-react";
import { type TextMatch, spaceApi } from "./api.ts";
import { PageIcon } from "./IconPicker.tsx";
import { SpaceContext } from "./space.ts";
import { log } from "./devlog.ts";
import { type SearchAction, type SearchResult, type SearchSpace, highlight, searchSections } from "./search.ts";

const ICONS = { page: FileText, database: Sheet, text: TextSearch, create: FilePlus };

/**
 * ⌘K: search page titles and page text in every open space; Enter opens the
 * result, or creates a page with the typed title in the current space.
 */
export function Search({
  spaces,
  onAction,
  onClose,
}: {
  /** Every open space, the current one first. */
  spaces: SearchSpace[];
  onAction: (action: SearchAction) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  // By key, so the highlighted result stays put when text matches arrive.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const paths = spaces.map((s) => s.path).join("\n");
  const text = useTextSearch(paths, query);
  const sections = useMemo(() => searchSections(spaces, query, text), [spaces, query, text]);
  const results = sections.flatMap((s) => s.results);
  const active = Math.max(0, results.findIndex((r) => r.key === activeKey));
  const setActive = (i: number) => setActiveKey(results[i]?.key ?? null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    list.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (result: SearchResult | undefined) => result && onAction(result.action);

  let index = 0;
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="dialog search" role="dialog" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <div className="search-field">
        <SearchIcon size={16} className="search-field-icon" aria-hidden />
        <input
          autoFocus
          className="search-input"
          placeholder="Search pages, or type a title for a new page"
          // No macOS typing suggestions: while one shows, the first click
          // on a result only closes it. (React's types don't know
          // `writingsuggestions` yet, hence the spread.)
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          {...{ writingsuggestions: "false" }}
          value={query}
          role="combobox"
          aria-expanded
          aria-controls="search-results"
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveKey(null);
          }}
          onKeyDown={(e) => {
            const n = results.length;
            if (e.key === "ArrowDown") setActive(n ? (active + 1) % n : 0);
            else if (e.key === "ArrowUp") setActive(n ? (active - 1 + n) % n : 0);
            else if (e.key === "Enter") choose(results[active]);
            else if (e.key === "Escape") onClose();
            else return;
            e.preventDefault();
          }}
        />
        </div>
        <ul className="search-list" id="search-results" role="listbox" ref={list}>
          {sections.map((section) => (
            <li key={section.label} role="presentation">
              <div className="search-section">{section.label}</div>
              <ul role="group" aria-label={section.label}>
                {section.results.map((result) => {
                  const i = index++;
                  return (
                    <ResultRow
                      key={result.key}
                      result={result}
                      query={query}
                      active={i === active}
                      onHover={() => setActive(i)}
                      onChoose={() => choose(result)}
                    />
                  );
                })}
              </ul>
            </li>
          ))}
          {results.length === 0 && <li className="search-empty">No pages yet. Type a title to create one.</li>}
        </ul>
      </div>
    </div>
  );
}

function ResultRow({
  result,
  query,
  active,
  onHover,
  onChoose,
}: {
  result: SearchResult;
  query: string;
  active: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const Icon = ICONS[result.icon];
  const parts = result.icon === "page" || result.icon === "database" ? highlight(result.title, query) : null;
  return (
    <li
      role="option"
      aria-selected={active}
      className={"search-result" + (active ? " active" : "")}
      onMouseMove={onHover}
      onClick={onChoose}
    >
      {result.pageIcon ? (
        <SpaceContext.Provider value={result.pageIcon.space}>
          <PageIcon icon={result.pageIcon.icon} page={result.pageIcon.page} size={16} />
        </SpaceContext.Provider>
      ) : (
        <Icon size={14} aria-hidden />
      )}
      <div className="search-result-text">
        <div className="search-result-title">
          <span className={result.title === "Untitled" ? "untitled" : ""}>
            {parts ? (
              <>
                {parts[0]}
                <mark>{parts[1]}</mark>
                {parts[2]}
              </>
            ) : (
              result.title
            )}
          </span>
          {result.detail && <span className="search-detail">{result.detail}</span>}
        </div>
        {result.snippet && (
          <div className="search-snippet">
            {result.snippet.before}
            <mark>{result.snippet.matched}</mark>
            {result.snippet.after}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Text matches for `query` in each space (`paths`, one per line), by path,
 * shortly after typing stops. Stale answers are dropped.
 */
function useTextSearch(paths: string, query: string): Record<string, TextMatch[]> {
  const [matches, setMatches] = useState<{ query: string; bySpace: Record<string, TextMatch[]> }>({
    query: "",
    bySpace: {},
  });
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let current = true;
    const timer = setTimeout(() => {
      for (const space of paths.split("\n")) {
        spaceApi(space)
          .searchText(q)
          .then(
            (found) =>
              current &&
              setMatches((now) => ({
                query: q,
                bySpace: { ...(now.query === q ? now.bySpace : {}), [space]: found },
              })),
          )
          .catch((e) => log("warn", "ui", `Text search in ${space} failed: ${String(e)}`));
      }
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [paths, query]);
  return matches.query === query.trim() ? matches.bySpace : NONE;
}

const NONE: Record<string, TextMatch[]> = {};
