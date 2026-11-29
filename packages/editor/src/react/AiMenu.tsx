import { type ReactNode, useRef, useState } from "react";
import { placeBeside } from "../placement.ts";
import { TONES, WRITING_COMMANDS, toneInstruction } from "../writing.ts";
import {
  ArrowRightIcon,
  AskIcon,
  BriefcaseIcon,
  ChevronRightIcon,
  CoffeeIcon,
  LongerIcon,
  ShorterIcon,
  SmileIcon,
  SpellCheckIcon,
  ToneIcon,
  WandIcon,
  ZapIcon,
} from "./icons.tsx";
import { useMenuPlacement } from "./position.ts";

const COMMAND_ICONS: Record<string, ReactNode> = {
  "Improve writing": <WandIcon />,
  "Fix spelling and grammar": <SpellCheckIcon />,
  Shorten: <ShorterIcon />,
  "Make longer": <LongerIcon />,
};

const TONE_ICONS: Record<string, ReactNode> = {
  Professional: <BriefcaseIcon />,
  Casual: <CoffeeIcon />,
  Friendly: <SmileIcon />,
  Confident: <ZapIcon />,
  Straightforward: <ArrowRightIcon />,
};

// Rows must not take focus from the editor, or the selection disappears.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/**
 * The toolbar's AI menu: the writing commands, "Change tone" with the tones
 * beside it (on pointing at it, or clicking), and "Ask AI…". Opens under the
 * button just before it, or above it, and the tones on whichever side has
 * room, so both stay inside the window.
 */
export function AiMenu({ onWrite, onAsk }: {
  onWrite: (label: string, instruction: string) => void;
  /** "Ask AI…": the toolbar asks for an instruction of the person's own. */
  onAsk: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const [tones, setTones] = useState(false);

  useMenuPlacement(menu, () => menu.current!.previousElementSibling!.getBoundingClientRect());
  useMenuPlacement(submenu, tones ? () => submenu.current!.parentElement!.getBoundingClientRect() : null, placeBeside);

  const row = (label: string, icon: ReactNode, run: () => void) => (
    <button key={label} type="button" role="menuitem" onMouseDown={keepFocus} onMouseEnter={() => setTones(false)} onClick={run}>
      <span className="page-ai-menu-icon">{icon}</span>
      <span className="page-menu-label">{label}</span>
    </button>
  );

  return (
    <div ref={menu} className="page-menu page-toolbar-menu page-ai-menu" role="menu" aria-label="Writing commands">
      {WRITING_COMMANDS.map(({ label, instruction }) => row(label, COMMAND_ICONS[label], () => onWrite(label, instruction)))}
      <div className="page-ai-menu-row">
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={tones}
          className={tones ? "active" : undefined}
          onMouseDown={keepFocus}
          onMouseEnter={() => setTones(true)}
          onClick={() => setTones(true)}
        >
          <span className="page-ai-menu-icon">
            <ToneIcon />
          </span>
          <span className="page-menu-label">Change tone</span>
          <ChevronRightIcon />
        </button>
        {tones && (
          <div ref={submenu} className="page-menu page-ai-submenu" role="menu" aria-label="Tones">
            {TONES.map((tone) => (
              <button key={tone} type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => onWrite("Change tone", toneInstruction(tone))}>
                <span className="page-ai-menu-icon">{TONE_ICONS[tone]}</span>
                <span className="page-menu-label">{tone}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {row("Ask AI…", <AskIcon />, onAsk)}
    </div>
  );
}
