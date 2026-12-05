// What Sawyer or an agent may use on this device besides the pages: commands
// and the web, each blocked, asking first or allowed, and folders outside
// the spaces to work in, each asking before it changes a file or not. The
// words are the chat's own: "Allow" here is the yes given beforehand. Files
// in a folder of its own it always has. On an agent's page (AgentPage.tsx)
// and, for Sawyer, in Settings › AI. Kept on this device only
// (src-tauri/src/ai/device.rs): another device has its own folders, and its
// own trust. What asks first is asked in the chat (ChatPanel.tsx).
import { useEffect, useState } from "react";
import { FolderOpen, X } from "lucide-react";
import { type Allow, type DeviceAccess, failed } from "./api.ts";
import { pickFolder } from "./menu.ts";
import { Row } from "./SettingsRow.tsx";

const ALLOW: { value: Allow; label: string }[] = [
  { value: "off", label: "Block" },
  { value: "ask", label: "Ask first" },
  { value: "always", label: "Allow" },
];

const KINDS: { kind: "commands" | "web"; label: string; hint: string }[] = [
  {
    kind: "commands",
    label: "Commands",
    hint: "Run programs on this device, such as ffmpeg. With Ask first, you're asked in the chat before a command that changes something.",
  },
  {
    kind: "web",
    label: "Web",
    hint: "Search the web and read pages on it. With Ask first, you're asked in the chat each time.",
  },
];

export function DeviceSettings({
  name,
  load,
  save,
  onError,
}: {
  /** Who it's for: an agent's name, or Sawyer. */
  name: string;
  load: () => Promise<DeviceAccess>;
  /** Returns it as kept. */
  save: (access: DeviceAccess) => Promise<DeviceAccess>;
  onError: (message: string) => void;
}) {
  const [access, setAccess] = useState<DeviceAccess | null>(null);
  useEffect(() => {
    load().then(setAccess, (e) =>
      onError(failed(`read what ${name} may use`, e)),
    );
  }, [load, name, onError]);
  if (!access) return null;

  const change = async (next: DeviceAccess) => {
    const before = access;
    setAccess(next);
    try {
      setAccess(await save(next));
    } catch (e) {
      setAccess(before);
      onError(failed(`change what ${name} may use`, e));
    }
  };
  const addFolder = async () => {
    const path = await pickFolder(`A folder ${name} may use`);
    if (path && !access.folders.some((f) => f.path === path))
      void change({
        ...access,
        folders: [...access.folders, { path, always: false }],
      });
  };
  const setFolder = (path: string, always: boolean | null) =>
    void change({
      ...access,
      folders:
        always === null
          ? access.folders.filter((f) => f.path !== path)
          : access.folders.map((f) => (f.path === path ? { ...f, always } : f)),
    });

  return (
    <div className="device-settings">
      {KINDS.map(({ kind, label, hint }) => (
        <Row key={kind} label={label} hint={hint}>
          <Choice
            label={label}
            options={ALLOW}
            value={access[kind]}
            onChange={(value) => void change({ ...access, [kind]: value })}
          />
        </Row>
      ))}
      <Row
        label="Folders"
        hint="Where it may work besides a folder of its own. It reads there without asking; with Ask first, you're asked in the chat before it changes a file."
        wide
      >
        <div className="device-folders">
          {access.folders.map((folder) => (
            <div key={folder.path} className="device-folder">
              <FolderOpen size={14} aria-hidden />
              <span className="device-folder-path" title={folder.path}>
                {folder.path}
              </span>
              <span className="device-folder-label">Changing files</span>
              <Choice
                label={`Changing files in ${folder.path}`}
                options={ALLOW.slice(1)}
                value={folder.always ? "always" : "ask"}
                onChange={(value) => setFolder(folder.path, value === "always")}
              />
              <button
                className="icon-button"
                title="Take this folder away"
                aria-label={`Take away ${folder.path}`}
                onClick={() => setFolder(folder.path, null)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <button className="button small" onClick={() => void addFolder()}>
            Add a folder…
          </button>
        </div>
      </Row>
    </div>
  );
}

/** One of a few words, as segmented buttons. */
function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: Allow; label: string }[];
  value: Allow;
  onChange: (value: Allow) => void;
}) {
  return (
    <div className="segmented words" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={"segment" + (option.value === value ? " selected" : "")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
