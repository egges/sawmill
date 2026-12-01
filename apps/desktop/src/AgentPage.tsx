// An agent's page, opened from the sidebar or the chat's picker: who it is
// (its name, icon and the line on what it does, changed here by hand), the
// jobs it does (its skills, each opened to its instructions and the files
// beside them) and what people told it about its work (its notes), with a
// button to talk to it. Skills and notes are changed by asking it in a chat
// (agents-design.md).
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, MessageSquare } from "lucide-react";
import { type AgentDetails, type SkillDetails, type WorkspaceInfo, errorText } from "./api.ts";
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
  /** Its name, icon or line changed here: the sidebar shows them too. */
  onChanged: () => void;
  onError: (message: string) => void;
}

type Field = "name" | "description" | "icon";

export function AgentPage({ id, space, diskVersion, onChat, onChanged, onError }: AgentPageProps) {
  const agents = useSpace().agents;
  const [agent, setAgent] = useState<AgentDetails | null>(null);
  useEffect(() => {
    agents.read(id).then(setAgent, (e) => onError(errorText(e)));
  }, [agents, id, diskVersion, onError]);
  const notes = useMemo(() => (agent?.notes ? answerHtml(agent.notes) : ""), [agent?.notes]);

  if (!agent || agent.id !== id) return <div className="page" />;

  const change = async (field: Field, value: string | null) => {
    const before = agent;
    setAgent({ ...agent, [field]: value ?? (field === "icon" ? null : "") });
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
        <TextField
          className="page-title"
          label="Name"
          placeholder="Name"
          value={agent.name}
          required
          onSave={(name) => void change("name", name)}
        />
      </header>
      <TextField
        className="agent-page-about"
        label="What it does"
        placeholder="Add a line on what it does"
        value={agent.description}
        multiline
        onSave={(description) => void change("description", description || null)}
      />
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
            <Skill key={skill.id} skill={skill} />
          ))}
        </ul>
      ) : (
        <p className="agent-page-none">No skills yet. Ask it in a chat to learn a job.</p>
      )}

      <h2>Notes</h2>
      {notes ? (
        <div className="chat-answer" dangerouslySetInnerHTML={{ __html: notes }} />
      ) : (
        <p className="agent-page-none">Nothing yet. What you tell it about how you like things done is kept here.</p>
      )}
      <p className="agent-page-hint">To change its skills or notes, tell it in a chat.</p>
    </article>
  );
}

/**
 * A field edited in place, saved when it loses focus or with Enter, and put
 * back with Escape. A `required` one goes back to what it was when emptied.
 */
function TextField({
  className,
  label,
  placeholder,
  value,
  required,
  multiline,
  onSave,
}: {
  className: string;
  label: string;
  placeholder: string;
  value: string;
  required?: boolean;
  /** Wraps onto more lines, as a long line on what it does may. */
  multiline?: boolean;
  onSave: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const area = useRef<HTMLTextAreaElement>(null);
  // As tall as its text.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const save = () => {
    const next = text.trim();
    if (required && !next) setText(value);
    else if (next !== value) onSave(next);
  };
  const props = {
    className,
    "aria-label": label,
    placeholder,
    value: text,
    spellCheck: false,
    onBlur: save,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
      e.preventDefault();
      if (e.key === "Escape") setText(value);
      // Saves as it loses focus; after the render, so after Escape there's nothing to save.
      const field = e.currentTarget;
      setTimeout(() => field.blur());
    },
  };
  return multiline ? (
    <textarea
      ref={area}
      rows={1}
      {...props}
      onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
    />
  ) : (
    <input {...props} onChange={(e) => setText(e.target.value)} />
  );
}

/** A skill, by its label and what it does; opened, its instructions and the files beside them. */
function Skill({ skill }: { skill: SkillDetails }) {
  const [open, setOpen] = useState(false);
  const instructions = useMemo(() => (open ? answerHtml(skill.instructions) : ""), [open, skill.instructions]);
  return (
    <li>
      <button className="agent-skill-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="agent-skill-chevron" aria-hidden>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
        <span className="agent-skill-label">
          <strong>{skill.title}</strong>
          {skill.description && <span>{skill.description}</span>}
        </span>
      </button>
      {open && (
        <div className="agent-skill-body">
          {instructions ? (
            <div className="chat-answer" dangerouslySetInnerHTML={{ __html: instructions }} />
          ) : (
            <p className="agent-page-none">No instructions written.</p>
          )}
          {skill.files.length > 0 && (
            <div className="agent-skill-files">
              <span className="agent-skill-files-title">Files it uses</span>
              {skill.files.map((file) => (
                <SkillFile key={file.path} path={file.path} text={file.text} />
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** A file beside a skill's instructions: Markdown shown as it reads, other text as it is. */
function SkillFile({ path, text }: { path: string; text: string | null }) {
  const [open, setOpen] = useState(false);
  const markdown = /\.(md|markdown)$/i.test(path);
  const html = useMemo(() => (open && markdown && text ? answerHtml(text) : ""), [open, markdown, text]);
  return (
    <div className="agent-skill-file">
      <button
        className="agent-skill-file-toggle"
        aria-expanded={text === null ? undefined : open}
        disabled={text === null}
        title={text === null ? "Not text, or too long to show here" : undefined}
        onClick={() => setOpen(!open)}
      >
        <FileText size={14} aria-hidden />
        <span>{path}</span>
      </button>
      {open && text !== null &&
        (markdown ? (
          <div className="chat-answer agent-skill-file-text" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="agent-skill-file-text">{text}</pre>
        ))}
    </div>
  );
}
