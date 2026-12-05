import type { ReactNode } from "react";

/**
 * A setting: its name and what it does on the left, the control on the
 * right (or below, with `wide`). In Settings, and on an agent's page.
 */
export function Row({
  label,
  hint,
  wide,
  children,
}: {
  label: string;
  hint?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={"settings-row" + (wide ? " wide" : "")}>
      <div className="settings-row-text">
        <div className="settings-row-label">{label}</div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}
