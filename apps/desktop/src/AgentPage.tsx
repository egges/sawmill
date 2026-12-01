// An agent's page, opened from the sidebar: who it is, the jobs it does (its
// skills) and what people told it about its work (its notes), with a button
// to talk to it. Read only for now: an agent changes itself when asked in a
// chat (agents-design.md).
import { useEffect, useMemo, useState } from "react";
import { Bot, MessageSquare } from "lucide-react";
import { type AgentDetails, type WorkspaceInfo, errorText } from "./api.ts";
import { answerHtml } from "./chat.ts";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { useSpace } from "./space.ts";

interface AgentPageProps {
  id: string;
  /** The space it lives in. */
  space: WorkspaceInfo;
  /** Goes up when files change on disk: the agent may have changed itself. */
  diskVersion: number;
  /** Start a new chat with it. */
  onChat: () => void;
  onError: (message: string) => void;
}

export function AgentPage({ id, space, diskVersion, onChat, onError }: AgentPageProps) {
  const agents = useSpace().agents;
  const [agent, setAgent] = useState<AgentDetails | null>(null);
  useEffect(() => {
    agents.read(id).then(setAgent, (e) => onError(errorText(e)));
  }, [agents, id, diskVersion, onError]);
  const notes = useMemo(() => (agent?.notes ? answerHtml(agent.notes) : ""), [agent?.notes]);

  if (!agent || agent.id !== id) return <div className="page" />;
  return (
    <article className="page agent-page">
      <Bot className="agent-page-icon" size={40} aria-hidden />
      <h1 className="page-title">{agent.name}</h1>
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
            <li key={skill.id}>
              <strong>{skill.title}</strong>
              {skill.description && <span>{skill.description}</span>}
            </li>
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
    </article>
  );
}
