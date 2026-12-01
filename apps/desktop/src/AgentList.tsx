// "Agents" in the sidebar: every open space's agents in one list, by name;
// where each lives shows when it's pointed at. It folds away as a space does,
// and "+" makes a new agent, in the space chosen.
import type { ReactNode } from "react";
import { Bot, ChevronDown, ChevronRight, Plus } from "lucide-react";
import type { AgentSummary, WorkspaceInfo } from "./api.ts";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { AgentIcon } from "./IconPicker.tsx";
import { Popover } from "./Popover.tsx";
import { agentsOpen } from "./preferences.ts";

interface AgentListProps {
  /** The open spaces, in the sidebar's order. */
  spaces: WorkspaceInfo[];
  /** Each open space's agents, by its folder. */
  agents: Record<string, AgentSummary[]>;
  /** The agent whose page is open. */
  open: { space: string; agent: string } | null;
  onSelect: (space: string, id: string) => void;
  /** Make a new agent that lives in `space`. */
  onNew: (space: string) => void;
}

export function AgentList({ spaces, agents, open, onSelect, onNew }: AgentListProps) {
  const expanded = agentsOpen.use() === "on";
  const several = spaces.length > 1;
  const all = spaces
    .flatMap((space) => (agents[space.path] ?? []).map((agent) => ({ agent, space })))
    .sort((a, b) => a.agent.name.localeCompare(b.agent.name, undefined, { sensitivity: "base" }));
  // With one space there's nothing to choose.
  const newAgent = (className: string, content: ReactNode) =>
    several ? (
      <Popover
        label="New agent in"
        trigger={(toggle, expanded) => (
          <button
            className={className}
            title="New agent"
            aria-label="New agent"
            aria-haspopup="menu"
            aria-expanded={expanded}
            onClick={toggle}
          >
            {content}
          </button>
        )}
      >
        {(close) => (
          <>
            <div className="db-menu-title">Lives in</div>
            {spaces.map((space) => (
              <button
                key={space.path}
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  close();
                  onNew(space.path);
                }}
              >
                <span className="menu-check" aria-hidden>
                  <WorkspaceAvatar name={space.name} icon={space.icon} workspace={space.path} size={16} />
                </span>
                <span className="menu-label">{space.name}</span>
              </button>
            ))}
          </>
        )}
      </Popover>
    ) : (
      <button className={className} title="New agent" aria-label="New agent" onClick={() => onNew(spaces[0].path)}>
        {content}
      </button>
    );

  return (
    <section className="agents" aria-label="Agents">
      <div className="space-header">
        <button
          className="space-toggle"
          aria-expanded={expanded}
          onClick={() => agentsOpen.set(expanded ? "off" : "on")}
        >
          <span className="space-chevron" aria-hidden>
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
          <Bot className="agents-icon" size={18} aria-hidden />
          <span className="space-name">Agents</span>
        </button>
        {newAgent("icon-button space-action", <Plus size={15} />)}
      </div>
      {expanded && (
        <ul className="tree-level">
          {all.map(({ agent, space }) => {
            const selected = open?.space === space.path && open.agent === agent.id;
            return (
              <li key={`${space.path}\n${agent.id}`}>
                <button
                  className={"tree-row agent-row" + (selected ? " selected" : "")}
                  title={[`Lives in “${space.name}”`, agent.description].filter(Boolean).join("\n")}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => onSelect(space.path, agent.id)}
                >
                  <span className="tree-icon" aria-hidden>
                    <AgentIcon icon={agent.icon} agent={agent.id} workspace={space.path} size={16} />
                  </span>
                  <span className="tree-title">{agent.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {expanded &&
        all.length === 0 &&
        newAgent(
          "tree-new",
          <>
            <Plus size={14} aria-hidden />
            <span>New agent</span>
          </>,
        )}
    </section>
  );
}
