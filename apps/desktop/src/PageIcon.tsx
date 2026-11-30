// A page's icon: an emoji or an image of the page's own, kept as `icon` in
// its meta.json. Shown in the sidebar, the breadcrumb, search and above the
// title, where it's picked.
import { type CSSProperties, type RefObject, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ImageUp, SmilePlus } from "lucide-react";
import { errorText } from "./api.ts";
import { type Emoji, isImageIcon, searchEmoji, useEmoji, useEmojiList } from "./emoji.ts";
import { useDismiss } from "./menu.ts";
import { imageUrl } from "./pageAssets.ts";
import { SpaceContext, useSpace } from "./space.ts";

/** Bigger files would weigh on every device's copy of the space. */
const MAX_UPLOAD = 5 * 1024 * 1024;

/** The icon of page `page`, `size` pixels square. */
export function PageIcon({ icon, page, size }: { icon: string; page: string; size: number }) {
  const workspace = useContext(SpaceContext);
  if (!isImageIcon(icon)) return <EmojiIcon emoji={icon} size={size} />;
  if (!workspace) return null;
  return (
    <img
      className="page-icon page-icon-image"
      src={imageUrl(workspace, page, icon)}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}

function EmojiIcon({ emoji, size }: { emoji: string; size: number }) {
  const picture = useEmoji(emoji);
  if (!picture) {
    return (
      <span className="page-icon page-icon-text" style={{ "--icon-size": `${size}px` } as CSSProperties}>
        {emoji}
      </span>
    );
  }
  return <img className="page-icon" src={picture.src} width={size} height={size} alt="" draggable={false} />;
}

/**
 * A page's icon as its view shows it: `reread` takes the one a reread of
 * the page found, `change` sets a new one (null removes it) and saves it.
 */
export function usePageIcon(
  page: string,
  initial: string | null,
  { onSaved, onError }: { onSaved: () => void; onError: (message: string) => void },
) {
  const api = useSpace();
  const [icon, setIcon] = useState(initial);
  const change = async (next: string | null) => {
    const before = icon;
    setIcon(next);
    try {
      await api.setPageIcon(page, next);
      onSaved();
    } catch (e) {
      setIcon(before);
      onError(errorText(e));
    }
  };
  return { icon, reread: setIcon, change };
}

/**
 * Above a page's title: its icon, which opens the picker, or "Add icon",
 * shown while the pointer is over the title.
 */
export function PageIconControl({
  page,
  icon,
  onChange,
}: {
  page: string;
  icon: string | null;
  onChange: (icon: string | null) => Promise<void>;
}) {
  const api = useSpace();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  useDismiss(root, open, () => setOpen(false));

  const pick = (next: string | null) => {
    setOpen(false);
    void onChange(next);
  };
  const upload = async (file: File) => {
    if (!file.type.startsWith("image/")) throw new Error("That file isn't an image.");
    if (file.size > MAX_UPLOAD) throw new Error("That image is over 5 MB. Choose a smaller one.");
    const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
    const link = await api.addPageAsset(page, new File([file], `icon${ext.toLowerCase()}`, { type: file.type }));
    pick(link);
  };

  return (
    <div ref={root} className={"page-icon-bar" + (icon ? "" : " empty")}>
      {icon ? (
        <button
          ref={anchor}
          className="page-icon-button"
          title="Change icon"
          aria-label="Change icon"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <PageIcon icon={icon} page={page} size={64} />
        </button>
      ) : (
        <button ref={anchor} className="page-icon-add" aria-expanded={open} onClick={() => setOpen(!open)}>
          <SmilePlus size={14} aria-hidden /> Add icon
        </button>
      )}
      {open && <IconPicker anchor={anchor} hasIcon={!!icon} onPick={pick} onUpload={upload} />}
    </div>
  );
}

type Tab = "emoji" | "upload";

/** Emoji to choose from, by category or by name, and a tab to upload an image. */
function IconPicker({
  anchor,
  hasIcon,
  onPick,
  onUpload,
}: {
  anchor: RefObject<HTMLElement | null>;
  hasIcon: boolean;
  onPick: (icon: string | null) => void;
  onUpload: (file: File) => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("emoji");
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Under the icon, kept inside the window.
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(380, window.innerWidth - 16);
    const top = r.bottom + 6;
    setPlace({
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      top,
      width,
      maxHeight: Math.max(200, Math.min(420, window.innerHeight - top - 8)),
    });
  }, [anchor]);

  if (!place) return null;
  return (
    <div className="menu icon-picker" role="dialog" aria-label="Page icon" style={place}>
      <div className="icon-picker-tabs" role="tablist">
        {(["emoji", "upload"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className="icon-picker-tab" onClick={() => setTab(t)}>
            {t === "emoji" ? "Emoji" : "Upload"}
          </button>
        ))}
        <div className="spacer" />
        {hasIcon && (
          <button className="icon-picker-tab" onClick={() => onPick(null)}>
            Remove
          </button>
        )}
      </div>
      {tab === "emoji" ? <EmojiTab onPick={onPick} /> : <UploadTab onUpload={onUpload} />}
    </div>
  );
}

function EmojiTab({ onPick }: { onPick: (emoji: string) => void }) {
  const list = useEmojiList();
  const [query, setQuery] = useState("");
  const sections = useMemo(() => {
    if (!list) return [];
    const found = searchEmoji(list, query);
    if (query.trim()) return [{ category: null, emoji: found }];
    const byCategory = new Map<string, Emoji[]>();
    for (const e of found) byCategory.set(e.category, [...(byCategory.get(e.category) ?? []), e]);
    return [...byCategory].map(([category, emoji]) => ({ category, emoji }));
  }, [list, query]);
  const first = sections[0]?.emoji[0];

  return (
    <>
      <input
        className="input icon-picker-search"
        placeholder="Search emoji"
        aria-label="Search emoji"
        value={query}
        autoFocus
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        {...{ writingsuggestions: "false" }}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && first) {
            e.preventDefault();
            onPick(first.emoji);
          }
        }}
      />
      <div className="icon-picker-scroll">
        {!list && <p className="icon-picker-note">Loading…</p>}
        {list && !first && <p className="icon-picker-note">No emoji called “{query.trim()}”.</p>}
        {sections.map(({ category, emoji }) => (
          <section key={category ?? "found"}>
            {category && <h3 className="icon-picker-heading">{category}</h3>}
            <div className="icon-picker-grid">
              {emoji.map((e) => (
                <button key={e.emoji} className="icon-picker-emoji" title={e.name} aria-label={e.name} onClick={() => onPick(e.emoji)}>
                  <img src={e.src} width={24} height={24} alt="" draggable={false} loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function UploadTab({ onUpload }: { onUpload: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      await onUpload(file);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : errorText(e));
      setBusy(false);
    }
  };
  return (
    <div className="icon-picker-upload">
      <button className="button" disabled={busy} onClick={() => input.current?.click()}>
        <ImageUp size={14} aria-hidden /> {busy ? "Uploading…" : "Choose an image"}
      </button>
      <p className="icon-picker-note">A square image looks best.</p>
      {problem && <p className="icon-picker-note icon-picker-problem">{problem}</p>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
