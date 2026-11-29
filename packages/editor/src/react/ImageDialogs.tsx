import { useEffect, useRef } from "react";
import type { PageEditor } from "../editor.ts";
import type { ImageOptions } from "../images.ts";
import { readAlt, readCrop } from "../imageView.ts";
import { closeImageDialog, imageDialog } from "../images.ts";
import { Cropper, WHOLE } from "./ImageCropper.tsx";
import { ImageViewer } from "./ImageViewer.tsx";

/**
 * The image dialogs the buttons on an image open (imageView.ts): the image
 * across the window (ImageViewer.tsx), or a frame to crop it with
 * (ImageCropper.tsx). Cropping only changes the part of the file shown, so
 * the whole image is there to crop again.
 */
export function ImageDialogs({ editor, options }: { editor: PageEditor; options: ImageOptions }) {
  const { view } = editor;
  const dialog = imageDialog(view.state);
  if (!dialog) return null;
  const src = dialog.node.attrs.src as string;
  const { file, crop } = readCrop(src);
  const url = (options.imageSrc ?? ((s: string) => s))(file);
  const close = () => {
    closeImageDialog(view);
    view.focus();
  };
  if (dialog.kind === "expand") {
    const { caption } = readAlt(dialog.node.attrs.alt ?? "");
    return (
      <ImageViewer key={dialog.pos} view={view} pos={dialog.pos} url={url} crop={crop} caption={caption} options={options} onClose={close} />
    );
  }
  return <Cropper key={`${dialog.pos} ${src}`} view={view} url={url} crop={crop ?? WHOLE} onClose={close} />;
}

/** Takes focus from the page while open, so keys don't edit it, and closes on Escape. */
export function useDialogFocus(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => ref.current?.focus(), []);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    close.current();
  };
  return { ref, onKeyDown, tabIndex: -1 };
}

