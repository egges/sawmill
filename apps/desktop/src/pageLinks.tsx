// "[[" in the editor: what to link to in the space (its pages, and its
// agents' notes and skills), and a new page with the typed title. Pages,
// an agent's notes and its skills all link this way.
import type { PageChoice, PageLinks } from "@sawmill/editor/react";
import { Zap } from "lucide-react";
import { useMemo } from "react";
import { type AgentSummary, type PageSummary, failed } from "./api.ts";
import { AgentIcon } from "./IconPicker.tsx";
import { PageSummaryIcon } from "./PageTree.tsx";
import { type Place, hrefTo } from "./links.ts";
import { search as searchTitles, titleRank } from "./pageTree.ts";
import { useSpace } from "./space.ts";

/** What "[[" can link to in a space. */
export interface Linkable {
  pages: PageSummary[];
  agents: AgentSummary[];
  /** A page was made from "[[": reread the page list. */
  onPageCreated: () => void;
}

/** How many choices "[[" offers at most. */
const MAX_CHOICES = 20;

/**
 * "[[" in the text of `from`: the space's other pages, its agents and
 * their skills, best match first; and a new page with the typed title (in
 * a page: a subpage of it; elsewhere, at the top).
 */
export function usePageLinks(from: Place, linkable: Linkable, onError: (message: string) => void): PageLinks {
  const api = useSpace();
  const key = JSON.stringify(from);
  return useMemo(() => {
    const self = (place: Place) => JSON.stringify(place) === key;
    const page = (p: PageSummary): PageChoice => ({
      title: p.title,
      href: hrefTo({ page: p.id }, from),
      icon: <PageSummaryIcon page={p} size={15} />,
    });
    const agentChoices = (query: string) =>
      linkable.agents.flatMap((agent) => [
        {
          title: agent.name,
          place: { agent: agent.id },
          detail: "Agent",
          icon: <AgentIcon icon={agent.icon} agent={agent.id} workspace={api.workspace} size={14} />,
        },
        ...agent.skills.map((skill) => ({
          title: skill.title,
          place: { agent: agent.id, skill: skill.id },
          detail: agent.name,
          icon: <Zap size={14} aria-hidden />,
        })),
      ])
        .filter((c) => !self(c.place) && (!query || titleRank(c.title, query) >= 0))
        .map(({ place, ...c }): PageChoice => ({ ...c, href: hrefTo(place, from) }));
    return {
      find: (typed) => {
        const query = typed.trim();
        const choices = [...searchTitles(linkable.pages, query).filter((p) => !self({ page: p.id })).map(page), ...agentChoices(query)];
        // Best match first; on a tie, pages before agents.
        if (query) choices.sort((a, b) => titleRank(a.title, query) - titleRank(b.title, query));
        return choices.slice(0, MAX_CHOICES);
      },
      create: async (title) => {
        try {
          const made = await api.createPage(title, "page" in from ? from.page : null);
          linkable.onPageCreated();
          return hrefTo({ page: made }, from);
        } catch (e) {
          onError(failed("make the page", e));
          return null;
        }
      },
    };
  }, [api, key, linkable, onError]);
}
