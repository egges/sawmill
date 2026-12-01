// An agent's page, opened from the sidebar or the chat's picker: an
// overview of who it is, the jobs it does (its skills) and what people told
// it about its work (its notes), with a button to talk to it. Its name and
// icon are changed here by hand; a skill or the notes open in the editor
// with "Edit" (AgentDocView.tsx), or are changed by asking it in a chat. The
// lines on what it and each skill do are the AI's, never edited by hand
// (agents-design.md).
import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { MessageSquare, Pencil } from "lucide-react";
import { type AgentDetails, type WorkspaceInfo, errorText } from "./api.ts";
import type { AgentDoc } from "./AgentDocView.tsx";
import { answerHtml } from "./chat.ts";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { AgentIcon, IconControl } from "./IconPicker.tsx";
import { useSpace } from "./space.ts";

interface AgentPageProps {
  id: string;
  /** The space it lives in. */
  space: WorkspaceInfo;
  /** Goes up when files change on disk: the agent may have changed itself. */
  diskVersion: number;
  /** Start a new chat with it. */
  onChat: () => void;
  /** Open a skill or the notes in the editor. */
  onEdit: (doc: AgentDoc) => void;
  /** Its name or icon changed here: the sidebar shows them too. */
  onChanged: () => void;
  onError: (message: string) => void;
}

export function AgentPage({ id, space, diskVersion, onChat, onEdit, onChanged, onError }: AgentPageProps) {
  const agents = useSpace().agents;
  const [agent, setAgent] = useState<AgentDetails | null>(null);
  useEffect(() => {
    agents.read(id).then(setAgent, (e) => onError(errorText(e)));
  }, [agents, id, diskVersion, onError]);
  const notes = useMemo(() => (agent?.notes.trim() ? answerHtml(agent.notes) : ""), [agent?.notes]);

  if (!agent || agent.id !== id) return <div className="page" />;

  const change = async (field: "name" | "icon", value: string | null) => {
    const before = agent;
    setAgent({ ...agent, [field]: value });
    try {
      await agents.set(id, field, value);
      onChanged();
    } catch (e) {
      setAgent(before);
      onError(errorText(e));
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

      <h2>Skills</h2>
      {agent.skills.length ? (
        <ul className="agent-skills">
          {agent.skills.map((skill) => (
            <li key={skill.id} className="agent-section-row">
              <span className="agent-skill-label">
                <strong>{skill.title}</strong>
                {skill.description && <span>{skill.description}</span>}
              </span>
              <EditButton what={skill.title} onClick={() => onEdit({ kind: "skill", id: skill.id })} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="agent-page-none">No skills yet. Ask it in a chat to learn a job.</p>
      )}

      <div className="agent-section-row agent-notes-header">
        <h2>Notes</h2>
        <EditButton what="the notes" onClick={() => onEdit({ kind: "notes" })} />
      </div>
      {notes ? (
        <div className="chat-answer" dangerouslySetInnerHTML={{ __html: notes }} />
      ) : (
        <p className="agent-page-none">Nothing yet. What you tell it about how you like things done is kept here.</p>
      )}
    </article>
  );
}

function EditButton({ what, onClick }: { what: string; onClick: () => void }) {
  return (
    <button className="button agent-edit" aria-label={`Edit ${what}`} onClick={onClick}>
      <Pencil size={13} aria-hidden /> Edit
    </button>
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
