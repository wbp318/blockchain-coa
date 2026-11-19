// The signed-in user's own account (spec 9.1): changing their password, with the current one and
// a fresh code. Their other sessions end; this one goes on.
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Page } from "../ui.tsx";

export function AccountPage({ api, me }: { api: Api; me: Me }) {
  const run = useStepUp();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const current = String(f.get("current") ?? "");
    const password = String(f.get("password") ?? "");
    setDone(false);
    if (password !== String(f.get("again") ?? "")) {
      setError(new Error("The two new passwords are not the same"));
      return;
    }
    setBusy(true);
    setError(undefined);
    run(() => api.post("/api/v1/auth/password", { current, password }))
      .then(() => {
        setDone(true);
        form.reset();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Cancelled)) setError(err);
      })
      .finally(() => setBusy(false));
  };

  return (
    <Page title="Your account">
      <p>
        Signed in as <strong>{me.email}</strong>.
      </p>
      <form className="panel" onSubmit={submit} aria-labelledby="password-title">
        <h2 id="password-title">Change your password</h2>
        <p className="hint" id="password-hint">
          At least 12 characters. Your sessions on other computers end; this one goes on.
        </p>
        <label htmlFor="password-current">Current password</label>
        <input
          id="password-current"
          name="current"
          type="password"
          autoComplete="current-password"
          required
        />
        <label htmlFor="password-new">New password</label>
        <input
          id="password-new"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          aria-describedby="password-hint"
          required
        />
        <label htmlFor="password-again">New password again</label>
        <input
          id="password-again"
          name="again"
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
        />
        <ErrorNote error={error} />
        <div className="buttons">
          <button type="submit" disabled={busy}>
            {busy ? "Changing…" : "Change the password"}
          </button>
        </div>
      </form>
      <div role="status">{done && <p className="panel notice">Your password is changed.</p>}</div>
    </Page>
  );
}
