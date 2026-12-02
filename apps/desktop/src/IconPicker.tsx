// Icons for pages, workspaces and agents: an emoji, one of the Fluent UI
// icons or an uploaded image, kept as `icon` in the page's meta.json, the
// workspace's workspace.json or the agent's agent.json. A page's is shown in
// the sidebar, the breadcrumb, search and above its title, where it's
// picked; a workspace's in place of its letter, and picked in Settings or
// its menu; an agent's in the sidebar, the chat's picker and on its page,
// where it's picked. A callout's icon in a page is picked here too, without
// the upload (it's kept in the Markdown, as its type).
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Bot, ImageUp, SmilePlus } from "lucide-react";
import type { IconPickerProps, RenderIconPicker } from "@sawmill/editor/react";
import { errorText, failed } from "./api.ts";
import { type IconChoice, isImageIcon, isNamedIcon, searchIcons, useIconList, useIconPicture } from "./icons.ts";
import { useDismiss } from "./menu.ts";
import { fileUrl, imageUrl } from "./pageAssets.ts";
import { SpaceContext, useSpace } from "./space.ts";
import { useLongWait } from "./Waiting.tsx";

/** Bigger files would weigh on every device's copy of the space. */
const MAX_UPLOAD = 5 * 1024 * 1024;

/** The icon of page `page`, `size` pixels square. */
export function PageIcon({ icon, page, size }: { icon: string; page: string; size: number }) {
  const workspace = useContext(SpaceContext);
  return <Icon icon={icon} size={size} image={workspace && imageUrl(workspace, page, icon)} />;
}

/** The icon of the space in folder `workspace`, `size` pixels square. */
export function WorkspaceIcon({ icon, workspace, size }: { icon: string; workspace: string; size: number }) {
  return <Icon icon={icon} size={size} image={fileUrl(workspace, icon)} />;
}

/** The icon of agent `agent` of the space in folder `workspace`, or a robot when it has none. */
export function AgentIcon({
  icon,
  agent,
  workspace,
  size,
}: {
  icon: string | null;
  agent: string;
  workspace: string;
  size: number;
}) {
  if (!icon) return <Bot size={size} aria-hidden />;
  return <Icon icon={icon} size={size} image={fileUrl(workspace, `agents/${agent}/${icon}`)} />;
}

/** `image`: where an uploaded image (`assets/<file>`) loads from. */
function Icon({ icon, size, image }: { icon: string; size: number; image: string | null }) {
  if (!isImageIcon(icon)) return <PictureIcon icon={icon} size={size} />;
  if (!image) return null;
  return <img className="page-icon page-icon-image" src={image} width={size} height={size} alt="" draggable={false} />;
}

function PictureIcon({ icon, size }: { icon: string; size: number }) {
  const picture = useIconPicture(icon);
  if (!picture) {
    // An emoji is a character too; an icon's name isn't worth showing, so its place stays empty.
    return (
      <span className="page-icon page-icon-text" style={{ "--icon-size": `${size}px` } as CSSProperties}>
        {isNamedIcon(icon) ? null : icon}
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
      onError(failed("change the icon", e));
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
  return (
    <IconControl
      hasIcon={!!icon}
      picture={icon && <PageIcon icon={icon} page={page} size={64} />}
      onChange={onChange}
      onSaveImage={(file) => api.addPageAsset(page, file)}
    />
  );
}

/**
 * Above a title: `picture`, which opens the picker, or "Add icon" without
 * one. `onSaveImage` saves an uploaded image, returning its link.
 */
export function IconControl({
  hasIcon,
  picture,
  onChange,
  onSaveImage,
}: {
  hasIcon: boolean;
  picture: ReactNode;
  onChange: (icon: string | null) => Promise<void>;
  onSaveImage: (file: File) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  useDismiss(root, open, () => setOpen(false));

  const pick = (next: string | null) => {
    setOpen(false);
    void onChange(next);
  };

  return (
    <div ref={root} className={"page-icon-bar" + (picture ? "" : " empty")}>
      {picture ? (
        <button
          ref={anchor}
          className="page-icon-button"
          title="Change icon"
          aria-label="Change icon"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {picture}
        </button>
      ) : (
        <button ref={anchor} className="page-icon-add" aria-expanded={open} onClick={() => setOpen(!open)}>
          <SmilePlus size={14} aria-hidden /> Add icon
        </button>
      )}
      {open && (
        <IconPicker anchor={anchor} hasIcon={hasIcon} onPick={pick} onSaveImage={onSaveImage} />
      )}
    </div>
  );
}

/** The picker for a callout's icon (PageEditorView's `renderIconPicker`): no upload; it closes on a click outside. */
export const renderCalloutIconPicker: RenderIconPicker = (props) => <CalloutIconPicker {...props} />;

function CalloutIconPicker({ anchor, icon, onPick, onClose }: IconPickerProps) {
  const root = useRef<HTMLDivElement>(null);
  const anchorRef = useMemo(() => ({ current: anchor }), [anchor]);
  useDismiss(root, true, onClose);
  return (
    <div ref={root}>
      <IconPicker anchor={anchorRef} hasIcon={!!icon} onPick={onPick} />
    </div>
  );
}

type Tab = "pick" | "upload";

/**
 * Icons and emoji to choose from, by section or found by name, and, with
 * `onSaveImage`, a tab to upload an image, which it saves, returning its
 * link (`assets/<file>`). Placed under `anchor`; the caller closes it on a
 * click outside (`useDismiss` on an element holding both).
 */
export function IconPicker({
  anchor,
  hasIcon,
  onPick,
  onSaveImage,
}: {
  anchor: RefObject<HTMLElement | null>;
  hasIcon: boolean;
  onPick: (icon: string | null) => void;
  onSaveImage?: (file: File) => Promise<string>;
}) {
  const [tab, setTab] = useState<Tab>("pick");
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
    <div className="menu icon-picker" role="dialog" aria-label="Icon" style={place}>
      <div className="icon-picker-tabs" role="tablist">
        {(onSaveImage ? (["pick", "upload"] as const) : (["pick"] as const)).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className="icon-picker-tab" onClick={() => setTab(t)}>
            {t === "pick" ? "Icons & emoji" : "Upload"}
          </button>
        ))}
        <div className="spacer" />
        {hasIcon && (
          <button className="icon-picker-tab" onClick={() => onPick(null)}>
            Remove
          </button>
        )}
      </div>
      {tab === "pick" || !onSaveImage ? (
        <PickTab onPick={onPick} />
      ) : (
        <UploadTab onUpload={async (file) => onPick(await onSaveImage(iconFile(file)))} />
      )}
    </div>
  );
}

/** One field searches both sets; what it finds is listed as "Icons", then "Emoji". */
function PickTab({ onPick }: { onPick: (icon: string) => void }) {
  const list = useIconList();
  // The pictures are usually ready in a moment: "Loading…" only when they aren't.
  const loading = useLongWait(!list);
  const [query, setQuery] = useState("");
  const sections = useMemo(() => {
    const searching = !!query.trim();
    const bySection = new Map<string, IconChoice[]>();
    for (const c of searchIcons(list ?? [], query)) {
      const section = searching && !isNamedIcon(c.value) ? "Emoji" : c.section;
      bySection.set(section, [...(bySection.get(section) ?? []), c]);
    }
    return [...bySection];
  }, [list, query]);
  const first = sections[0]?.[1][0];

  return (
    <>
      <input
        className="input icon-picker-search"
        placeholder="Search icons and emoji"
        aria-label="Search icons and emoji"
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
            onPick(first.value);
          }
        }}
      />
      <div className="icon-picker-scroll">
        {loading && <p className="icon-picker-note">Loading…</p>}
        {list && !first && <p className="icon-picker-note">Nothing called “{query.trim()}”.</p>}
        {sections.map(([section, choices]) => (
          <section key={section}>
            <h3 className="icon-picker-heading">{section}</h3>
            <div className="icon-picker-grid">
              {choices.map((c) => (
                <button key={c.value} className="icon-picker-choice" title={c.name} aria-label={c.name} onClick={() => onPick(c.value)}>
                  <img src={c.src} width={24} height={24} alt="" draggable={false} loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

/** An uploaded image as it's saved: `icon.<ext>`; refused when it isn't an image or is too big. */
function iconFile(file: File): File {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't an image.");
  if (file.size > MAX_UPLOAD) throw new Error("That image is over 5 MB. Choose a smaller one.");
  const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
  return new File([file], `icon${ext.toLowerCase()}`, { type: file.type });
}

function UploadTab({ onUpload }: { onUpload: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const uploading = useLongWait(busy);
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
        <ImageUp size={14} aria-hidden /> {uploading ? "Uploading…" : "Choose an image"}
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
