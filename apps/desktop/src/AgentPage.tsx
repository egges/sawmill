// An agent's page, opened from the sidebar or the chat's picker: who it is
// and what people told it about its work (its notes, edited right here as a
// page is), with a button to talk to it. Its skills are listed under it in
// the sidebar and open in the editor from there (AgentDocView.tsx). Its name
// and icon are changed here by hand; the line on what it does is the AI's,
// never edited by hand (agents-design.md). What it may use on this device
// besides the pages is set here too (DeviceSettings.tsx).
import { type KeyboardEvent, useCallback, useEffect, useState } from "react";
import { MessageSquare } from "lucide-react";
import { type AgentDetails, type DeviceAccess, type WorkspaceInfo, failed } from "./api.ts";
import { Backlinks } from "./Backlinks.tsx";
import type { Linkable } from "./pageLinks.tsx";
import { AgentTextEditor } from "./AgentDocView.tsx";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { DeviceSettings } from "./DeviceSettings.tsx";
import { AgentIcon, IconControl } from "./IconPicker.tsx";
import { useSpace } from "./space.ts";
import { Waiting } from "./Waiting.tsx";

interface AgentPageProps {
  id: string;
  /** The space it lives in. */
  space: WorkspaceInfo;
  /** Goes up when files change on disk: the agent may have changed itself. */
  diskVersion: number;
  /** Start a new chat with it. */
  onChat: () => void;
  /** Its name or icon changed here: the sidebar shows them too. */
  onChanged: () => void;
  onOpenLink: (href: string) => void;
  onError: (message: string) => void;
  /** What "[[" in the notes links to. */
  linkable: Linkable;
}

export function AgentPage({ id, space, diskVersion, onChat, onChanged, onOpenLink, onError, linkable }: AgentPageProps) {
  const agents = useSpace().agents;
  const [agent, setAgent] = useState<AgentDetails | null>(null);
  useEffect(() => {
    agents.read(id).then(setAgent, (e) => onError(failed("read the agent", e)));
  }, [agents, id, diskVersion, onError]);
  // The notes as first read: the editor loads them once, and takes later versions as they come.
  const [initialNotes, setInitialNotes] = useState<string | null>(null);
  useEffect(() => {
    if (agent && initialNotes === null) setInitialNotes(agent.notes);
  }, [agent]);
  const [gone, setGone] = useState(false);
  // Stable, as the settings read again when they change.
  const loadDevice = useCallback(() => agents.device(id), [agents, id]);
  const saveDevice = useCallback((access: DeviceAccess) => agents.setDevice(id, access), [agents, id]);

  if (!agent || agent.id !== id || initialNotes === null)
    return (
      <div className="page">
        <Waiting />
      </div>
    );

  const change = async (field: "name" | "icon", value: string | null) => {
    const before = agent;
    setAgent({ ...agent, [field]: value });
    try {
      await agents.set(id, field, value);
      onChanged();
    } catch (e) {
      setAgent(before);
      onError(failed(field === "name" ? "rename the agent" : "change the agent's picture", e));
    }
  };

  return (
    <article className="page agent-page">
      <IconControl
        hasIcon={!!agent.icon}
        picture={<AgentIcon icon={agent.icon} agent={id} workspace={space.path} size={56} />}
        onChange={(icon) => change("icon", icon)}
        onSaveImage={(file) => agents.addAsset(id, file)}
      />
      <header className="page-header">
        <TextField className="page-title" label="Name" value={agent.name} onSave={(name) => void change("name", name)} />
      </header>
      {agent.description && <p className="agent-page-about">{agent.description}</p>}
      <p className="agent-page-home">
        <span className="muted">Lives in</span>
        <WorkspaceAvatar name={space.name} icon={space.icon} workspace={space.path} size={16} />
        <span>{space.name}</span>
      </p>
      <button className="button primary" onClick={onChat}>
        <MessageSquare size={15} aria-hidden /> Chat with {agent.name}
      </button>

      <h2>On this device</h2>
      <p className="agent-page-about">What {agent.name} may use here besides the pages. Each device has its own.</p>
      <DeviceSettings name={agent.name} load={loadDevice} save={saveDevice} onError={onError} />

      <h2>Notes</h2>
      <p className="agent-page-about">What {agent.name} reads before everything it does: how you like things done.</p>
      {gone && <div className="banner banner-warn">This agent was removed meanwhile. Your latest edits weren't saved.</div>}
      <AgentTextEditor
        agent={id}
        doc={{ kind: "notes" }}
        initial={initialNotes}
        latest={agent.notes}
        onChanged={onChanged}
        onGone={() => setGone(true)}
        onOpenLink={onOpenLink}
        onError={onError}
        linkable={linkable}
      />
      <Backlinks to={{ agent: id }} diskVersion={diskVersion} linkable={linkable} onOpenLink={onOpenLink} />
    </article>
  );
}

/**
 * A name edited in place, as a page's title is: saved when it loses focus or
 * with Enter, and put back with Escape or when emptied.
 */
export function TextField({
  className,
  label,
  value,
  autoFocus,
  onSave,
}: {
  className: string;
  label: string;
  value: string;
  autoFocus?: boolean;
  onSave: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => {
    const next = text.trim();
    if (!next) setText(value);
    else if (next !== value) onSave(next);
  };
  return (
    <input
      className={className}
      aria-label={label}
      placeholder={label}
      value={text}
      autoFocus={autoFocus}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        if (e.key === "Escape") setText(value);
        // Saves as it loses focus; after the render, so after Escape there's nothing to save.
        const field = e.currentTarget;
        setTimeout(() => field.blur());
      }}
    />
  );
}
