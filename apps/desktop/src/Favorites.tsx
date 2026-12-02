// "Favorites" at the top of the sidebar: the pages this person marked with
// the star in the title bar, from every open space, in one list. It folds
// away as a space does, and isn't there while there are none.
import { ChevronDown, ChevronRight, Star, StarOff } from "lucide-react";
import type { Favorite } from "./favorites.ts";
import { TreeIcon } from "./PageTree.tsx";
import { favoritesOpen } from "./preferences.ts";
import { SpaceContext } from "./space.ts";

interface FavoritesProps {
  favorites: Favorite[];
  /** The open page. */
  selected: { space: string; page: string } | null;
  /** Say which space each is in: there are several. */
  several: boolean;
  onSelect: (space: string, page: string) => void;
  onRemove: (space: string, page: string) => void;
}

export function Favorites({ favorites, selected, several, onSelect, onRemove }: FavoritesProps) {
  const expanded = favoritesOpen.use() === "on";
  if (!favorites.length) return null;
  return (
    <section className="favorites" aria-label="Favorites">
      <div className="space-header">
        <button
          className="space-toggle"
          aria-expanded={expanded}
          onClick={() => favoritesOpen.set(expanded ? "off" : "on")}
        >
          <span className="space-chevron" aria-hidden>
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
          <Star className="section-icon" size={18} aria-hidden />
          <span className="space-name">Favorites</span>
        </button>
      </div>
      {expanded && (
        <ul className="tree-level">
          {favorites.map(({ space, page, hasPages }) => {
            const on = selected?.space === space.path && selected.page === page.id;
            const title = page.title || "Untitled";
            return (
              <li key={`${space.path}\n${page.id}`}>
                <div className={"tree-row" + (on ? " selected" : "")}>
                  <button
                    className="row-button"
                    title={several ? `In “${space.name}”` : undefined}
                    aria-current={on ? "page" : undefined}
                    onClick={() => onSelect(space.path, page.id)}
                  >
                    {/* The page's own picture is a file in its space. */}
                    <SpaceContext.Provider value={space.path}>
                      <TreeIcon page={page} hasPages={hasPages} />
                    </SpaceContext.Provider>
                    <span className={"tree-title" + (page.title ? "" : " untitled")}>{title}</span>
                  </button>
                  <button
                    className="icon-button row-action"
                    title="Remove from favorites"
                    aria-label={`Remove ${title} from favorites`}
                    onClick={() => onRemove(space.path, page.id)}
                  >
                    <StarOff size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
