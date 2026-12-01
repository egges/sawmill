import type { ReactNode } from "react";
import { closeIconPicker, iconPicker, setCalloutType } from "../callouts.ts";
import type { PageEditor } from "../editor.ts";

export interface IconPickerProps {
  /** The callout's icon, to place the picker under. */
  anchor: HTMLElement;
  /** The callout's own icon (an emoji, `fluent:…`), or null while it has one of the five types. */
  icon: string | null;
  /** Sets the callout's icon; null goes back to a Note. */
  onPick: (icon: string | null) => void;
  /** Closes the picker without a change (a click outside it, Escape). */
  onClose: () => void;
}

/** The app's icon picker, as the editor asks for it. */
export type RenderIconPicker = (props: IconPickerProps) => ReactNode;

/** The app's icon picker for the callout whose menu asked for it (callouts.ts). */
export function CalloutIconPicker({ editor, render }: { editor: PageEditor; render: RenderIconPicker }) {
  const { view } = editor;
  const open = iconPicker(view.state);
  const anchor = open && (view.nodeDOM(open.pos) as HTMLElement | null)?.querySelector<HTMLElement>(".page-callout-icon");
  if (!open || !anchor) return null;
  const close = () => {
    closeIconPicker(view);
    view.focus();
  };
  return render({
    anchor,
    icon: open.icon,
    onPick: (icon) => {
      view.dispatch(setCalloutType(view.state, open.pos, icon ?? "NOTE"));
      close();
    },
    onClose: close,
  });
}
