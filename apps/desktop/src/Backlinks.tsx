// "Linked from …" at the bottom of a page, an agent's page or a skill: the
// pages, agents' notes and skills that link to it, each with the sentence
// around its link. Clicking one goes there.
import { Zap } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Backlink, errorText } from "./api.ts";
import { log } from "./devlog.ts";
import { AgentIcon } from "./IconPicker.tsx";
import { type Place, hrefTo } from "./links.ts";
import type { Linkable } from "./pageLinks.tsx";
import { PageSummaryIcon } from "./PageTree.tsx";
import { useSpace } from "./space.ts";

interface BacklinksProps {
  to: Place;
  /** Changes whenever files changed on disk: read them again. */
  diskVersion: number;
  /** The space's pages and agents, for the names and icons of what links here. */
  linkable: Linkable;
  onOpenLink: (href: string) => void;
}

/** What links here, shown: its kind, name, icon and, for a skill, its agent. */
interface Shown extends Backlink {
  kind: "page" | "agent" | "skill";
  title: string;
  /** Has no name of its own: `title` says "Untitled". */
  untitled: boolean;
  detail?: string;
  icon: ReactNode;
}

export function Backlinks({ to, diskVersion, linkable, onOpenLink }: BacklinksProps) {
  const api = useSpace();
  const [links, setLinks] = useState<Backlink[]>([]);
  const key = JSON.stringify(to);
  useEffect(() => {
    let cancelled = false;
    api
      .backlinks(to)
      .then((found) => !cancelled && setLinks(found))
      .catch((e) => log("warn", "ui", `Couldn't find the links to ${key}: ${errorText(e)}`));
    return () => {
      cancelled = true;
    };
  }, [api, key, diskVersion]);

  const shown = links.flatMap((link): Shown[] => {
    const { from } = link;
    if ("page" in from) {
      const page = linkable.pages.find((p) => p.id === from.page);
      return page ? [{ ...link, kind: "page", title: page.title || "Untitled", untitled: !page.title, icon: <PageSummaryIcon page={page} size={15} /> }] : [];
    }
    const agent = linkable.agents.find((a) => a.id === from.agent);
    if (!agent) return [];
    if (!from.skill) {
      const icon = <AgentIcon icon={agent.icon} agent={agent.id} workspace={api.workspace} size={15} />;
      return [{ ...link, kind: "agent", title: agent.name || "Untitled agent", untitled: !agent.name, detail: "Notes", icon }];
    }
    const skill = agent.skills.find((s) => s.id === from.skill);
    return skill ? [{ ...link, kind: "skill", title: skill.title || "Untitled", untitled: !skill.title, detail: agent.name, icon: <Zap size={14} aria-hidden /> }] : [];
  });
  if (shown.length === 0) return null;
  return (
    <section className="backlinks" aria-label="Linked from">
      <h2 className="backlinks-heading">{linkedFrom(shown.map((s) => s.kind))}</h2>
      <ul>
        {shown.map(({ from, title, untitled, detail, icon, before, linked, after }) => (
          <li key={JSON.stringify(from)}>
            <button type="button" className="backlink" onClick={() => onOpenLink(hrefTo(from, to))}>
              <span className="backlink-title">
                {icon}
                <span className={untitled ? "untitled" : ""}>{title}</span>
                {detail && <span className="backlink-detail">{detail}</span>}
              </span>
              <span className="backlink-sentence">
                {before}
                <mark>{linked}</mark>
                {after}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Linked from 2 pages and 1 skill". */
export function linkedFrom(kinds: ("page" | "agent" | "skill")[]): string {
  const parts = (["page", "agent", "skill"] as const).flatMap((kind) => {
    const n = kinds.filter((k) => k === kind).length;
    return n ? [`${n} ${kind}${n === 1 ? "" : "s"}`] : [];
  });
  const last = parts.pop();
  return `Linked from ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}
