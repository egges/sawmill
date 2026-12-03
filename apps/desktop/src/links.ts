// Links between the texts of a space (pages, an agent's notes and its
// skills), and what clicking a link in one does: open a page or an agent
// here, or the address in the browser (or mail app).
import type { AgentSummary, PageSummary } from "./api.ts";

/** A text of the space that links and is linked to: a page, an agent's notes, or one of its skills. */
export type Place = { page: string } | { agent: string; skill?: string };

/** The folders of its file, from the space's top. */
const folderOf = (place: Place) =>
  "page" in place ? ["pages", place.page] : place.skill ? ["agents", place.agent, "skills", place.skill] : ["agents", place.agent];
const fileOf = (place: Place) => [...folderOf(place), "page" in place ? "page.md" : place.skill ? "SKILL.md" : "notes.md"];

/**
 * The address that the text of `from` links to `to` by: the way from its
 * file to the other's, so the link also works on GitHub, in other editors
 * and for agents. From a page to a page, `../<id>/page.md`; otherwise up to
 * the space's top and down, so the address always names the agent.
 */
export function hrefTo(to: Place, from: Place): string {
  if ("page" in to && "page" in from) return `../${to.page}/page.md`;
  return "../".repeat(folderOf(from).length) + fileOf(to).join("/");
}

type LinkTarget =
  | { kind: "page"; id: string }
  | { kind: "agent"; agent: string; skill?: string }
  | { kind: "external"; url: string }
  | { kind: "none" };

/**
 * Where a link goes. A link to another page is a relative path containing
 * its id (as `../<id>/page.md` from page.md, which is what other Markdown
 * tools and AI agents write); one to an agent goes through `agents/<id>`,
 * and on to `skills/<id>` for one of its skills. An address without a
 * scheme, such as "example.com", gets https://.
 */
export function linkTarget(href: string, pages: PageSummary[], agents: AgentSummary[] = []): LinkTarget {
  const link = href.trim();
  if (!link || link.startsWith("#")) return { kind: "none" };
  if (/^(https?|mailto):/i.test(link)) return { kind: "external", url: link };
  if (/^[a-z][a-z\d+.-]*:/i.test(link)) return { kind: "none" }; // file:, javascript:, …: not ours to open
  if (!link.startsWith("/") && !link.startsWith(".")) {
    if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(link) && !/\.md([?#]|$)/i.test(link)) {
      return { kind: "external", url: `https://${link}` };
    }
  }
  const segments = link.split(/[?#]/)[0].split("/");
  const at = segments.indexOf("agents");
  const agent = at >= 0 ? agents.find((a) => a.id === segments[at + 1]) : undefined;
  if (agent) {
    const skill = segments[at + 2] === "skills" ? agent.skills.find((s) => s.id === segments[at + 3]) : undefined;
    return skill ? { kind: "agent", agent: agent.id, skill: skill.id } : { kind: "agent", agent: agent.id };
  }
  const ids = new Set(pages.map((p) => p.id));
  const id = segments.find((s) => ids.has(s));
  return id ? { kind: "page", id } : { kind: "none" };
}
