// Settings › AI: the AI the app can work with, and connecting it on this
// device. The list comes from the Rust side (src-tauri/src/ai.rs), so a new
// provider shows up here without changes; what each state offers is in ai.ts.
// Below them, what Sawyer may use on this device besides the pages
// (DeviceSettings.tsx), as an agent's page has it for that agent.
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Sparkles } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type AiAction, aiCard, TRY_PROMPT } from "./ai.ts";
import { type AiProvider, aiApi, errorText } from "./api.ts";
import { useSpace } from "./space.ts";
import { DeviceSettings } from "./DeviceSettings.tsx";
import { SawSpinner } from "./Graphics.tsx";

export function AiSettings() {
  // null while the device is being looked at.
  const [providers, setProviders] = useState<AiProvider[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = () =>
    aiApi.providers().then(
      (found) => {
        setProviders(found);
        setProblem(null);
      },
      (e) => setProblem(errorText(e)),
    );
  useEffect(() => {
    void load();
    // Back from installing it or signing in somewhere else.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  const update = (next: AiProvider) =>
    setProviders((all) => all?.map((p) => (p.id === next.id ? next : p)) ?? null);

  return (
    <>
      <h2>AI</h2>
      <p className="settings-intro">
        Sawmill works with the AI you already have. It runs from this device with your own account, and only reads or
        changes your pages when you ask it to.
      </p>
      {providers?.map((p) => (
        <Provider key={p.id} provider={p} onChange={update} onCheck={load} />
      ))}
      {!providers && !problem && <p className="muted">Looking for AI on this device…</p>}
      {problem && (
        <p className="error small" role="alert">
          {problem}
        </p>
      )}
      <h3 className="settings-subtitle">Sawyer on this device</h3>
      <p className="settings-row-hint">
        What Sawyer, the built-in assistant, may use here besides your pages. Each agent has its own, on its page.
      </p>
      <DeviceSettings name="Sawyer" load={aiApi.sawyerDevice} save={aiApi.setSawyerDevice} onError={setProblem} />
    </>
  );
}

/** "Try it": a question whose answer shows the AI can read this workspace. */
interface Trial {
  state: "asking" | "done" | "failed";
  /** The answer so far, or why there is none. */
  text: string;
  /** It's looking at the workspace. */
  reading?: boolean;
}

function Provider({
  provider,
  onChange,
  onCheck,
}: {
  provider: AiProvider;
  onChange: (next: AiProvider) => void;
  onCheck: () => Promise<void>;
}) {
  const { id, name } = provider;
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [trial, setTrial] = useState<Trial | null>(null);
  const card = aiCard(provider);
  const space = useSpace();

  // Closing Settings ends a sign-in or an answer it was still waiting for.
  const waiting = useRef({ signingIn: false, asking: false });
  waiting.current = { signingIn, asking: trial?.state === "asking" };
  useEffect(
    () => () => {
      if (waiting.current.signingIn) void aiApi.signInCancel();
      if (waiting.current.asking) void aiApi.stop();
    },
    [],
  );

  const run = async (work: () => Promise<AiProvider>) => {
    setProblem(null);
    try {
      onChange(await work());
    } catch (e) {
      setProblem(errorText(e));
    }
  };

  const signIn = async () => {
    setSigningIn(true);
    await run(async () => {
      const after = await aiApi.signIn(id);
      // They signed in from here to use it here.
      return after.status.state === "ready" ? aiApi.connect(id) : after;
    });
    setSigningIn(false);
  };

  const tryIt = async () => {
    setTrial({ state: "asking", text: "" });
    try {
      const answer = await space.ai.ask(TRY_PROMPT, (event) =>
        setTrial((now) =>
          now?.state !== "asking"
            ? now
            : event.type === "text"
              ? { ...now, text: now.text + event.text }
              : { ...now, reading: true },
        ),
      );
      setTrial({ state: "done", text: answer });
    } catch (e) {
      setTrial({ state: "failed", text: errorText(e) });
      // It may have been signed out or removed since Settings opened.
      void onCheck();
    }
  };

  const actions: Record<AiAction, { label: string; primary?: boolean; act: () => void }> = {
    get: { label: `Get ${name}`, primary: true, act: () => void openUrl(provider.getUrl) },
    check: { label: "Check again", act: () => void onCheck() },
    signIn: { label: "Sign in", primary: true, act: () => void signIn() },
    connect: { label: "Connect", primary: true, act: () => void run(() => aiApi.connect(id)) },
    try: { label: "Try it", act: () => void tryIt() },
    disconnect: {
      label: "Disconnect",
      act: () => {
        setTrial(null);
        void run(() => aiApi.disconnect(id));
      },
    },
  };

  return (
    <div className="ai-provider">
      <div className="account-card">
        <span className={"choice-icon" + (provider.connected ? " tint-accent" : "")} aria-hidden>
          <Sparkles size={20} />
        </span>
        <div className="account-text">
          <div className="account-name">{name}</div>
          <div
            className={`ai-status ${card.tone}`}
            title={"version" in provider.status ? `Version ${provider.status.version}` : undefined}
          >
            {signingIn ? "Waiting for you to sign in, in your browser…" : card.line}
          </div>
          <div className="muted small">{provider.description}</div>
        </div>
        <div className="ai-actions">
          {signingIn ? (
            <button className="button" onClick={() => void aiApi.signInCancel()}>
              Cancel
            </button>
          ) : (
            card.actions.map((action, i) => {
              const { label, primary, act } = actions[action];
              return (
                <button
                  key={action}
                  className={"button" + (primary && i === 0 ? " primary" : "")}
                  disabled={action === "try" && trial?.state === "asking"}
                  onClick={act}
                >
                  {label}
                  {action === "get" && <ExternalLink size={13} aria-hidden />}
                </button>
              );
            })
          )}
        </div>
      </div>
      {problem && (
        <p className="error small" role="alert">
          {problem}
        </p>
      )}
      {trial && (
        <div className={"ai-trial" + (trial.state === "failed" ? " error" : "")} aria-live="polite">
          {trial.text ||
            (trial.reading ? (
              <span className="muted">
                <SawSpinner size={14} /> {name} is looking at your workspace…
              </span>
            ) : (
              <span className="muted">
                <SawSpinner size={14} /> Asking {name}…
              </span>
            ))}
        </div>
      )}
    </div>
  );
}
