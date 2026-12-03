import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { type PageEditor, createPageEditor } from "../editor.ts";
import type { ImageOptions } from "../images.ts";
import type { Reader } from "../conflicts.ts";
import type { Writer } from "../writing.ts";
import { BlockHandle } from "./BlockHandle.tsx";
import { CalloutIconPicker, type RenderIconPicker } from "./CalloutIconPicker.tsx";
import { ConflictFrames } from "./ConflictFrames.tsx";
import { type FindEmoji, PageEmojiMenu } from "./EmojiMenu.tsx";
import { FileDrop } from "./FileDrop.tsx";
import { ImageDialogs } from "./ImageDialogs.tsx";
import { LinkPopover, type RenderLinkPreview } from "./LinkPopover.tsx";
import { PageLinkMenu, type PageLinks } from "./PageLinkMenu.tsx";
import { SelectionToolbar } from "./SelectionToolbar.tsx";
import { SlashMenu } from "./SlashMenu.tsx";
import { SuggestionBar } from "./SuggestionBar.tsx";
import { TableHandles } from "./TableHandles.tsx";

export interface PageEditorViewProps extends ImageOptions {
  /** Contents of page.md. When this changes, the editor loads it (`load()`). */
  markdown: string;
  /** Called once the editor exists, with the editor to save from. */
  onReady?: (editor: PageEditor) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Called after every change to the document or the selection. */
  onChange?: (editor: PageEditor) => void;
  /**
   * Called when a link is clicked, with its address as written. Without it,
   * links open with `window.open`.
   */
  onOpenLink?: (href: string) => void;
  /**
   * Who is reading: the person signed in on this device (if anyone) and the
   * device's name. Their own versions in a conflict block are labelled "You".
   */
  reader?: Reader;
  /** The toggles open when the page opens (keys from `onTogglesChange`). Read once. */
  openToggles?: string[];
  /** Called when toggles open or close, with the keys of the open ones. */
  onTogglesChange?: (open: string[]) => void;
  /**
   * The app's AI. With it, the toolbar offers the writing commands
   * ("Improve writing", "Shorten", "Ask AI…"), and what the AI writes shows
   * in place as a suggestion to accept or discard.
   */
  writer?: Writer;
  /** The emoji to offer for a ":name" being typed. Without it, ":" offers nothing. */
  findEmoji?: FindEmoji;
  /**
   * What the box on resting the pointer on a link shows in place of its
   * address, Copy and Edit: a preview of the page it goes to, say. Null
   * (or without it) for the address.
   */
  renderLinkPreview?: RenderLinkPreview;
  /** The pages to offer for a "[[title" being typed. Without it, "[[" offers nothing. */
  pageLinks?: PageLinks;
  /**
   * The app's icon picker. With it, a callout's icon menu offers any emoji
   * or icon; without it, only the five types. Read once.
   */
  renderIconPicker?: RenderIconPicker;
  /** The picture of a callout's own icon (an emoji, `fluent:…`), as an address for an `<img>`; null for none. */
  iconPicture?: (icon: string) => Promise<string | null>;
  className?: string;
}

/** Handles a key press before the editor does; true means it was handled. */
export type KeyHandler = (event: KeyboardEvent) => boolean;

/**
 * The page editor with its toolbar (on selection, with the writing commands
 * and the bar over what they suggest), slash menu, emoji menu, page link
 * menu, block handle (drag to move, click for the block menu), table handles (insert
 * and delete rows and columns), the frames around conflict blocks and the
 * dialogs to crop or expand an image. Styles:
 * import "@sawmill/editor/style.css".
 */
export function PageEditorView({
  markdown,
  onReady,
  onDirtyChange,
  onChange,
  onOpenLink,
  reader,
  openToggles,
  onTogglesChange,
  writer,
  findEmoji,
  pageLinks,
  renderLinkPreview,
  renderIconPicker,
  iconPicture,
  className,
  imageSrc,
  addImage,
  downloadImage,
}: PageEditorViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<PageEditor | null>(null);
  // Re-render the menus on every editor update; they read the editor's state directly.
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // Latest callbacks, so the editor is created once but always calls the current ones.
  const callbacks = useRef({ onReady, onDirtyChange, onChange, onOpenLink, onTogglesChange, imageSrc, addImage, downloadImage, iconPicture });
  useLayoutEffect(() => {
    callbacks.current = { onReady, onDirtyChange, onChange, onOpenLink, onTogglesChange, imageSrc, addImage, downloadImage, iconPicture };
  });
  const [dropImage] = useState(() => (file: File) => (callbacks.current.addImage ?? addImage!)(file));
  // The slash, emoji and page link menus take over arrow keys, Enter and Escape while they're open.
  const slashKeys = useRef<KeyHandler>(() => false);
  const emojiKeys = useRef<KeyHandler>(() => false);
  const pageLinkKeys = useRef<KeyHandler>(() => false);

  useEffect(() => {
    let cancelled = false;
    let created: PageEditor | null = null;
    createPageEditor({
      root: root.current!,
      markdown,
      onDirtyChange: (dirty) => callbacks.current.onDirtyChange?.(dirty),
      onUpdate: () => {
        rerender();
        if (created) callbacks.current.onChange?.(created);
      },
      handleKeyDown: (event) => slashKeys.current(event) || emojiKeys.current(event) || pageLinkKeys.current(event),
      reader,
      openToggles,
      onTogglesChange: (open) => callbacks.current.onTogglesChange?.(open),
      imageSrc: (src) => (callbacks.current.imageSrc ?? ((s: string) => s))(src),
      // Whether images can be added at all is fixed when the editor is made.
      addImage: addImage && ((file) => (callbacks.current.addImage ?? addImage)(file)),
      downloadImage: downloadImage && ((src) => (callbacks.current.downloadImage ?? downloadImage)(src)),
      pickIcon: !!renderIconPicker,
      iconPicture: iconPicture && ((icon) => (callbacks.current.iconPicture ?? iconPicture)(icon)),
    }).then((ed) => {
      if (cancelled) {
        void ed.destroy();
        return;
      }
      created = ed;
      setEditor(ed);
      callbacks.current.onReady?.(ed);
    });
    return () => {
      cancelled = true;
      void created?.destroy();
      setEditor(null);
    };
    // The editor is created once; later `markdown` changes go through load().
  }, []);

  const loaded = useRef(markdown);
  useEffect(() => {
    if (editor && markdown !== loaded.current) {
      loaded.current = markdown;
      editor.load(markdown);
    }
  }, [editor, markdown]);

  const { person = null, personId = null, device = null, deviceId = null } = reader ?? {};
  useEffect(() => editor?.setReader({ person, personId, device, deviceId }), [editor, person, personId, device, deviceId]);

  // Focus changes don't change the editor state, but they show and hide the menus.
  useEffect(() => {
    const el = root.current!;
    el.addEventListener("focusin", rerender);
    el.addEventListener("focusout", rerender);
    return () => {
      el.removeEventListener("focusin", rerender);
      el.removeEventListener("focusout", rerender);
    };
  }, []);

  // Clicking a to-do's checkbox (drawn left of the item) ticks it.
  const onMouseDown = (event: React.MouseEvent) => {
    if (!editor) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>('li[data-item-type="task"]');
    if (item && event.clientX < item.getBoundingClientRect().left) {
      event.preventDefault();
      editor.commands.toggleTask(editor.view.posAtDOM(item, 0));
    }
  };

  // Clicking a link opens it, as in Notion. Resting the pointer on it shows a
  // box to copy, edit or remove it (LinkPopover). Dragging across one still
  // selects it, and Shift-click extends the selection.
  const onClick = (event: React.MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>(".ProseMirror a[href]");
    if (!link) return;
    // Never follow it in this window: that would replace the app.
    event.preventDefault();
    if (event.button !== 0 || event.shiftKey || event.altKey || !window.getSelection()?.isCollapsed) return;
    openLink(link.getAttribute("href")!);
  };
  const openLink = (href: string) => {
    if (callbacks.current.onOpenLink) callbacks.current.onOpenLink(href);
    else window.open(href, "_blank", "noopener");
  };

  return (
    <div ref={container} className={["page-editor", className].filter(Boolean).join(" ")}>
      <div ref={root} onMouseDown={onMouseDown} onClick={onClick} />
      {editor && <SelectionToolbar editor={editor} container={container} writer={writer} />}
      {editor && <SuggestionBar editor={editor} container={container} />}
      {editor && <LinkPopover editor={editor} container={container} onOpen={openLink} renderPreview={renderLinkPreview} />}
      {editor && (
        <SlashMenu
          editor={editor}
          container={container}
          keyHandler={slashKeys}
          images={!!addImage}
          emoji={!!findEmoji}
          pageLinks={pageLinks}
          onOpenLink={openLink}
        />
      )}
      {editor && findEmoji && <PageEmojiMenu editor={editor} find={findEmoji} keyHandler={emojiKeys} />}
      {editor && pageLinks && <PageLinkMenu editor={editor} links={pageLinks} keyHandler={pageLinkKeys} />}
      {editor && renderIconPicker && <CalloutIconPicker editor={editor} render={renderIconPicker} />}
      {editor && <BlockHandle editor={editor} container={container} />}
      {editor && <TableHandles editor={editor} container={container} />}
      {editor && <ConflictFrames editor={editor} container={container} />}
      {editor && (
        <ImageDialogs
          editor={editor}
          options={{
            imageSrc: (src) => (callbacks.current.imageSrc ?? ((s: string) => s))(src),
            downloadImage: callbacks.current.downloadImage,
          }}
        />
      )}
      {editor && addImage && <FileDrop view={editor.view} container={container} addImage={dropImage} />}
    </div>
  );
}
