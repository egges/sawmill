// What resting the pointer on a link to a page, an agent or a skill shows in
// the editor, in place of its address: what it goes to, as a card that opens
// it (the editor's `renderLinkPreview`).
import type { RenderLinkPreview } from "@sawmill/editor/react";
import { Zap } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { AgentSummary, PageSummary } from "./api.ts";
import { answerHtml } from "./chat.ts";
import { AgentIcon } from "./IconPicker.tsx";
import { linkTarget } from "./links.ts";
import type { Linkable } from "./pageLinks.tsx";
import { ancestry } from "./pageTree.ts";
import { PageSummaryIcon } from "./PageTree.tsx";
import { useSpace } from "./space.ts";

/** How much of a page's text the card shows, at most. */
const EXCERPT = 200;

/** Previews of the links to what `linkable` has; other links show their address. */
export function useLinkPreview(linkable: Linkable): RenderLinkPreview {
  const { pages, agents } = linkable;
  return useCallback(
    (href) => {
      const target = linkTarget(href, pages, agents);
      if (target.kind === "page") return <PagePreview page={pages.find((p) => p.id === target.id)!} pages={pages} />;
      if (target.kind !== "agent") return null;
      const agent = agents.find((a) => a.id === target.agent)!;
      const skill = target.skill ? agent.skills.find((s) => s.id === target.skill) : undefined;
      return skill ? (
        <Card icon={<Zap size={17} aria-hidden />} title={skill.title} where={`Skill of ${agent.name}`} />
      ) : (
        <AgentCard agent={agent} />
      );
    },
    [pages, agents],
  );
}

function PagePreview({ page, pages }: { page: PageSummary; pages: PageSummary[] }) {
  const api = useSpace();
  const [excerpt, setExcerpt] = useState<string | null>(null);
  const database = page.kind === "database";
  useEffect(() => {
    if (database) return;
    let cancelled = false;
    api.readPage(page.id).then(
      (read) => !cancelled && setExcerpt(plainText(read.body)),
      () => !cancelled && setExcerpt(""),
    );
    return () => {
      cancelled = true;
    };
  }, [api, page.id, database]);
  const where = ancestry(pages, page.id).join(" / ");
  return (
    <Card icon={<PageSummaryIcon page={page} size={18} />} title={page.title || "Untitled"} where={where || undefined}>
      {database ? (
        <span className="link-preview-text">A database</span>
      ) : (
        excerpt !== "" && <span className="link-preview-text">{excerpt ?? " "}</span>
      )}
    </Card>
  );
}

function AgentCard({ agent }: { agent: AgentSummary }) {
  const api = useSpace();
  return (
    <Card icon={<AgentIcon icon={agent.icon} agent={agent.id} workspace={api.workspace} size={18} />} title={agent.name} where="Agent">
      {agent.description && <span className="link-preview-text">{agent.description}</span>}
    </Card>
  );
}

function Card({ icon, title, where, children }: { icon: ReactNode; title: string; where?: string; children?: ReactNode }) {
  return (
    <span className="link-preview">
      <span className="link-preview-head">
        <span className="link-preview-icon">{icon}</span>
        <span className="link-preview-title">{title}</span>
      </span>
      {where && <span className="link-preview-where">{where}</span>}
      {children}
    </span>
  );
}

/** Where one block's text ends, in `plainText`. */
const BLOCK_END = "\u2029";

/**
 * The start of a page's Markdown as plain text, for the card: its blocks
 * as sentences ("Goals. Ship the beta…"). Parsed without loading its images.
 */
export function plainText(markdown: string): string {
  const html = answerHtml(markdown.slice(0, EXCERPT * 8));
  const body = new DOMParser().parseFromString(html, "text/html").body;
  for (const block of body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, td, th, pre")) block.append(BLOCK_END);
  const plain = (body.textContent ?? "")
    .replace(/\[![^\]\s]*\]/g, "") // a callout's marker
    .split(BLOCK_END)
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((text) => (/[.!?:…]$/.test(text) ? text : `${text}.`))
    .join(" ");
  return plain.length > EXCERPT ? `${plain.slice(0, EXCERPT).trimEnd()}…` : plain;
}
