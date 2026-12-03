// One of an agent's skills open in the page editor, from the sidebar: saved
// as it's typed, and merged with a change made meanwhile (the agent's own, or
// a sync), as a page is (pageSaver.ts). Its notes are edited the same way, on
// its page (AgentPage.tsx). A skill's title is changed here too; its line, and
// the agent's, are the AI's: they're written again when the skill is left
// changed (src-tauri/src/agents/summary.rs). The files beside a skill's
// SKILL.md are listed under it, to read. A new skill ("+" beside its agent
// in the sidebar) is given its title first, as its id comes from that.
import { useEffect, useMemo, useRef, useState } from "react";
import type { PageEditor, Writer } from "@sawmill/editor";
import { PageEditorView } from "@sawmill/editor/react";
import { ChevronLeft, FileText } from "lucide-react";
import { type AgentDetails, aiApi, errorText, failed } from "./api.ts";
import { Backlinks } from "./Backlinks.tsx";
import { TextField } from "./AgentPage.tsx";
import { answerHtml } from "./chat.ts";
import { log } from "./devlog.ts";
import { type Linkable, usePageLinks } from "./pageLinks.tsx";
import { useLinkPreview } from "./LinkPreview.tsx";
import { PageSaver } from "./pageSaver.ts";
import { renderCalloutIconPicker } from "./IconPicker.tsx";
import { iconPicture, useFindEmoji } from "./icons.ts";
import { useSpace } from "./space.ts";
import { Waiting } from "./Waiting.tsx";

/** Which skill of an agent is open in the editor; "new" is one still to be titled. */
export type AgentDoc = SkillDoc | { kind: "new" };

type SkillDoc = { kind: "skill"; id: string };

/** What the editor holds: a skill's instructions, or the notes (on the agent's page). */
type TextDoc = SkillDoc | { kind: "notes" };

interface AgentDocViewProps {
  agent: string;
  doc: AgentDoc;
  /** Goes up when files change on disk: the agent may have changed it. */
  diskVersion: number;
  /** Back to the agent's page. */
  onBack: () => void;
  /** Saved, retitled or summarized: the agent's page and the sidebar show it too. */
  onChanged: () => void;
  /** Open another of its skills: the one just made. */
  onOpen: (doc: AgentDoc) => void;
  onOpenLink: (href: string) => void;
  onError: (message: string) => void;
  /** What "[[" links to. */
  linkable: Linkable;
}

/** The text the editor holds: a skill's instructions or the notes. */
function textOf(agent: AgentDetails, doc: TextDoc): string | null {
  if (doc.kind === "notes") return agent.notes;
  return agent.skills.find((s) => s.id === doc.id)?.instructions ?? null;
}

export function AgentDocView(props: AgentDocViewProps) {
  const agents = useSpace().agents;
  const [agent, setAgent] = useState<AgentDetails | null>(null);
  useEffect(() => {
    agents.read(props.agent).then(setAgent, (e) => props.onError(failed("read the agent", e)));
  }, [agents, props.agent, props.diskVersion]);
  // The text as first read: the editor loads it once, and the saver takes later versions.
  const [initial, setInitial] = useState<string | null>(null);
  useEffect(() => {
    if (agent && initial === null && props.doc.kind === "skill") setInitial(textOf(agent, props.doc));
  }, [agent]);

  if (agent && props.doc.kind === "new") return <NewSkill {...props} name={agent.name} />;
  if (!agent || initial === null || props.doc.kind === "new")
    return (
      <div className="page">
        <Waiting />
      </div>
    );
  return <LoadedDoc {...props} doc={props.doc} details={agent} initial={initial} />;
}

function LoadedDoc({
  agent,
  doc,
  details,
  initial,
  diskVersion,
  onBack,
  onChanged,
  onOpenLink,
  onError,
  linkable,
}: AgentDocViewProps & { doc: SkillDoc; details: AgentDetails; initial: string }) {
  const agents = useSpace().agents;
  const skill = details.skills.find((s) => s.id === doc.id);
  const [gone, setGone] = useState(false);

  const retitle = async (title: string) => {
    try {
      await agents.setSkillTitle(agent, doc.id, title);
      onChanged();
    } catch (e) {
      onError(failed("rename the skill", e));
    }
  };

  return (
    <article className="page agent-doc">
      <button className="link agent-doc-back" onClick={onBack}>
        <ChevronLeft size={14} aria-hidden /> {details.name}
      </button>
      {gone && <div className="banner banner-warn">This skill was removed meanwhile. Your latest edits weren't saved.</div>}
      <header className="page-header">
        <TextField className="page-title" label="Title" value={skill?.title ?? ""} onSave={(t) => void retitle(t)} />
      </header>
      <p className="agent-page-about" title="Written by the AI from the instructions">
        {skill?.description || "What it does is written by the AI once you leave it."}
      </p>
      <AgentTextEditor
        agent={agent}
        doc={doc}
        initial={initial}
        latest={textOf(details, doc)}
        onChanged={onChanged}
        onGone={() => setGone(true)}
        onOpenLink={onOpenLink}
        onError={onError}
        linkable={linkable}
      />
      {skill && skill.files.length > 0 && (
        <section className="agent-skill-files">
          <h2>Files it uses</h2>
          {skill.files.map((file) => (
            <SkillFile key={file.path} path={file.path} text={file.text} />
          ))}
        </section>
      )}
      <Backlinks to={{ agent, skill: doc.id }} diskVersion={diskVersion} linkable={linkable} onOpenLink={onOpenLink} />
    </article>
  );
}

/**
 * A skill's instructions or the agent's notes in the page editor: saved as
 * it's typed, and merged with a newer version on disk (`latest`).
 */
export function AgentTextEditor({
  agent,
  doc,
  initial,
  latest,
  onChanged,
  onGone,
  onOpenLink,
  onError,
  linkable,
}: {
  agent: string;
  doc: TextDoc;
  /** The text as first read: the editor loads it once. */
  initial: string;
  /** The text on disk now. */
  latest: string | null;
  /** Saved (or summarized), once it's left. */
  onChanged: () => void;
  /** The skill or agent was removed meanwhile: the latest edits weren't saved. */
  onGone: () => void;
  onOpenLink: (href: string) => void;
} & Pick<AgentDocViewProps, "onError" | "linkable">) {
  const api = useSpace();
  const agents = api.agents;
  // Whether anything was written: a skill left changed gets its lines written again.
  const changed = useRef(false);
  const writer = useMemo<Writer>(() => ({ rewrite: api.ai.write, stop: () => void aiApi.stop() }), [api]);
  const findEmoji = useFindEmoji();
  const pageLinks = usePageLinks(doc.kind === "skill" ? { agent, skill: doc.id } : { agent }, linkable, onError);
  const linkPreview = useLinkPreview(linkable);

  const [saver] = useState(
    () =>
      new PageSaver({
        base: initial,
        write: async (base, body) => {
          const result =
            doc.kind === "skill"
              ? await agents.writeSkill(agent, doc.id, base, body)
              : await agents.writeNotes(agent, base, body);
          if (result.status !== "gone") changed.current = true;
          return result;
        },
        log: (message) => log("debug", "save", `Agent ${agent}, ${doc.kind}: ${message}`),
        onEvent: (event) => {
          if (event.kind === "gone") onGone();
        },
      }),
  );

  // A newer version on disk: shown, or merged with what's being typed.
  useEffect(() => {
    if (latest !== null) void saver.refresh({ body: latest, conflicts: [] });
  }, [latest, saver]);

  // Leaving: save, then have the AI write the skill's line and the agent's again.
  useEffect(
    () => () => {
      void saver.flush().then(() => {
        if (!changed.current) return;
        onChanged();
        if (doc.kind === "skill") {
          agents.summarize(agent, doc.id).then(onChanged, (e) => log("warn", "ai", `No new lines for skill ${doc.id}: ${errorText(e)}`));
        }
      });
    },
    [saver],
  );

  return (
    <PageEditorView
      markdown={initial}
      onReady={(editor: PageEditor) => saver.attach(editor)}
      onChange={() => saver.changed()}
      onOpenLink={onOpenLink}
      writer={writer}
      findEmoji={findEmoji}
      pageLinks={pageLinks}
      renderLinkPreview={linkPreview}
      renderIconPicker={renderCalloutIconPicker}
      iconPicture={iconPicture}
    />
  );
}

/** A skill still to be made: its title first, then it opens to be written. */
function NewSkill({ agent, name, onBack, onChanged, onOpen, onError }: AgentDocViewProps & { name: string }) {
  const agents = useSpace().agents;
  const make = async (title: string) => {
    try {
      const id = await agents.newSkill(agent, title);
      onChanged();
      onOpen({ kind: "skill", id });
    } catch (e) {
      onError(failed("make the skill", e));
    }
  };
  return (
    <article className="page agent-doc">
      <button className="link agent-doc-back" onClick={onBack}>
        <ChevronLeft size={14} aria-hidden /> {name}
      </button>
      <header className="page-header">
        <TextField className="page-title" label="Title" value="" autoFocus onSave={(t) => void make(t)} />
      </header>
      <p className="agent-page-about">
        A job {name} does, such as “Check the hook”. Give it a title, then write the steps it follows.
      </p>
    </article>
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
      {open &&
        text !== null &&
        (markdown ? (
          <div className="chat-answer agent-skill-file-text" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="agent-skill-file-text">{text}</pre>
        ))}
    </div>
  );
}
