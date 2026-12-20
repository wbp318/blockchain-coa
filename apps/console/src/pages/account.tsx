// The signed-in user's own account (spec 9.1): changing their password, with the current one and
// a fresh code. Their other sessions end; this one goes on. And their passkeys: list, add, remove.
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { passkeyMessage, passkeysSupported, registerPasskey } from "../passkey.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Page, useLoad } from "../ui.tsx";

interface PasskeyRow {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const day = (iso: string) => iso.slice(0, 10);

/** The person's passkeys: the list, adding one, removing one. Both changes need a fresh check. */
function Passkeys({ api }: { api: Api }) {
  const run = useStepUp();
  const list = useLoad(() => api.get<{ items: PasskeyRow[] }>("/api/v1/auth/passkeys"), [api]);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const items = list.data?.items ?? [];

  const change = (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(undefined);
    setNotice("");
    run(action)
      .then(() => {
        setNotice(done);
        list.reload();
      })
      .catch((err: unknown) => {
        if (err instanceof Cancelled) return;
        const m = passkeyMessage(err);
        setError(m === undefined ? err : new Error(m));
      })
      .finally(() => setBusy(false));
  };

  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    change(async () => {
      await registerPasskey(api, name);
      form.reset();
    }, `Added the passkey "${name}".`);
  };

  return (
    <section className="panel" aria-labelledby="passkeys-title">
      <h2 id="passkeys-title">Your passkeys</h2>
      <p className="hint">
        A passkey on this device or a security key can confirm your second factor in place of a
        code. Adding or removing one asks you to confirm again. You cannot remove your only second
        factor.
      </p>
      {items.length === 0 && !list.loading ? (
        <p>You have no passkeys.</p>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Added</th>
              <th scope="col">Last used</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>{day(k.createdAt)}</td>
                <td>{k.lastUsedAt === null ? "Never" : day(k.lastUsedAt)}</td>
                <td>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      change(
                        () => api.send("DELETE", `/api/v1/auth/passkeys/${k.id}`),
                        `Removed the passkey "${k.name}".`,
                      )
                    }
                  >
                    Remove<span className="visually-hidden"> {k.name}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form onSubmit={add} aria-label="Add a passkey">
        <label htmlFor="passkey-name">Name for the new passkey</label>
        <input
          id="passkey-name"
          name="name"
          maxLength={80}
          placeholder="This laptop"
          autoComplete="off"
          required
        />
        <div className="buttons">
          <button type="submit" disabled={busy}>
            Add a passkey
          </button>
        </div>
      </form>
      <ErrorNote error={error} />
      <div role="status">{notice !== "" && <p className="notice">{notice}</p>}</div>
    </section>
  );
}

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
      {me.passkeysOffered === true && passkeysSupported() && <Passkeys api={api} />}
    </Page>
  );
}
