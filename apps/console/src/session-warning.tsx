// A warning before the session ends, and one action to keep going (WCAG 2.2.1; spec 9.1). Five
// minutes before the end a dialog says how long is left; "Stay signed in" asks the API to extend
// the session (which needs a fresh second factor, so the step-up prompt may follow) and the page
// underneath is untouched. A session that has reached its longest life says so, so the person can
// save their work before signing in again.
import { useCallback, useEffect, useRef, useState } from "react";
import { type Api, ApiError } from "./api.ts";
import { Cancelled, useStepUp } from "./session.tsx";
import { ErrorNote } from "./ui.tsx";

/** How long before the end the warning appears. */
export const WARN_BEFORE_MS = 5 * 60_000;

/** "4 minutes", "1 minute", "less than a minute": no ticking seconds for a screen reader. */
export function timeLeft(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (ms <= 60_000) return "less than a minute";
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export function SessionWarning({
  api,
  expiresAt,
  onExtended,
  onSignOut,
  now = Date.now,
}: {
  api: Api;
  /** When the session ends, ISO 8601, from /auth/me. */
  expiresAt: string | null | undefined;
  /** The session was extended: read /auth/me again. */
  onExtended: () => void;
  onSignOut: () => void;
  now?: () => number;
}) {
  const run = useStepUp();
  const end = expiresAt == null ? undefined : Date.parse(expiresAt);
  const [left, setLeft] = useState<number | undefined>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [atLimit, setAtLimit] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  // The control that had focus when the warning opened gets it back when it closes (2.4.3).
  const opener = useRef<Element | null>(null);
  const open = left !== undefined && left <= WARN_BEFORE_MS && left > 0;

  // Check once a second, but only re-render when the warning's words or visibility change.
  useEffect(() => {
    setAtLimit(false);
    if (end === undefined || Number.isNaN(end)) {
      setLeft(undefined);
      return;
    }
    const tick = () => setLeft(Math.max(0, end - now()));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [end, now]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
    }
    if (!open && d.open) {
      d.close();
      const el = opener.current;
      opener.current = null;
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    }
  }, [open]);

  const extend = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      await run(() => api.post("/api/v1/auth/session/extend"));
      onExtended();
    } catch (e) {
      if (e instanceof Cancelled) return;
      if (e instanceof ApiError && e.status === 409) setAtLimit(true);
      else setError(e);
    } finally {
      setBusy(false);
    }
  }, [api, onExtended, run]);

  const minutes = left === undefined ? "" : timeLeft(left);
  return (
    <dialog
      ref={dialog}
      className="step-up"
      aria-labelledby="session-warning-title"
      aria-describedby="session-warning-text"
      onCancel={(e) => e.preventDefault()}
    >
      {open && (
        <div
          role="alertdialog"
          aria-labelledby="session-warning-title"
          aria-describedby="session-warning-text"
        >
          <h2 id="session-warning-title">Your session is ending</h2>
          <p id="session-warning-text">
            {atLimit
              ? `This session has reached its longest life and ends in ${minutes}. Save your work; you can sign in again over this page and keep what you have typed.`
              : `You will be signed out in ${minutes}. Stay signed in to keep working; you may be asked for your second factor.`}
          </p>
          <ErrorNote error={error} />
          <div className="buttons">
            {!atLimit && (
              <button type="button" disabled={busy} onClick={() => void extend()}>
                {busy ? "Extending…" : "Stay signed in"}
              </button>
            )}
            <button type="button" className="secondary" onClick={onSignOut}>
              Sign out now
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
