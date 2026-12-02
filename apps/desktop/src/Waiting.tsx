// Waiting without flashing: most things the app waits for (a page read, a
// space made) take a moment, and a spinner or "Working…" that shows for that
// moment only flickers. They show once the wait has lasted a while.
import { useEffect, useState } from "react";
import { SawSpinner } from "./Graphics.tsx";

/** How long a wait lasts before it's shown. */
const SHOW_AFTER = 300;

/** True once `waiting` has lasted a while; false again as soon as it ends. */
export function useLongWait(waiting: boolean): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    if (!waiting) return;
    const timer = setTimeout(() => setLong(true), SHOW_AFTER);
    return () => clearTimeout(timer);
  }, [waiting]);
  return waiting && long;
}

/** The spinning saw where something is still being read, once that takes a while. */
export function Waiting() {
  const long = useLongWait(true);
  return long ? (
    <div className="waiting" role="status" aria-label="Loading">
      <SawSpinner size={20} />
    </div>
  ) : null;
}
