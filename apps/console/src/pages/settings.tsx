// Settings (spec 9.1), for administrators: users and their roles, and API keys. Every change asks
// for a fresh code; an administrator cannot remove their own administrator role or disable
// themselves.
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { when } from "../labels.ts";
import { can, ROLE_NAMES, ROLES, type Role } from "../roles.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Link, Page, useLoad } from "../ui.tsx";
import { LabSettings } from "./lab-settings.tsx";

interface User {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  secondFactor: boolean;
  disabledAt: string | null;
  createdAt: string;
}

interface Key {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const TABS = [
  ["lab", "Lab and blockchain"],
  ["users", "Users"],
  ["api-keys", "API keys"],
  ["organization", "Organization"],
] as const;

export const SCOPES = [
  ["intake:write", "Record intakes"],
  ["coa:write", "Create and edit COA drafts"],
  ["coa:publish", "Approve COAs, only with automatic publishing on"],
  ["evidence:write", "Add evidence"],
  ["read", "Read everything"],
] as const;

/** A password to hand to a new user: 16 characters from an alphabet that reads unambiguously. */
export function newPassword(random: (n: number) => Uint8Array = randomBytes): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  // Rejection sampling, so every character is equally likely.
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < 16) {
    for (const b of random(32)) {
      if (b < limit && out.length < 16) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}
const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** Runs an administrative change with the step-up dialog; a cancelled one reports nothing. */
function useAction() {
  const run = useStepUp();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await run(fn);
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { act, error, busy };
}

export function SettingsPage({
  api,
  me,
  tab,
  onChanged = () => {},
}: {
  api: Api;
  me: Me;
  tab: string;
  onChanged?: () => void;
}) {
  if (!can(me.roles, "admin")) {
    return (
      <Page title="Settings">
        <p>Settings need the administrator role.</p>
      </Page>
    );
  }
  const current = TABS.some(([t]) => t === tab) ? tab : "lab";
  return (
    <Page title="Settings">
      <nav className="tabs" aria-label="Settings">
        {TABS.map(([t, label]) => (
          <Link key={t} href={`/settings/${t}`} aria-current={current === t ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {current === "lab" && <LabSettings api={api} />}
      {current === "users" && <Users api={api} me={me} />}
      {current === "api-keys" && <Keys api={api} />}
      {current === "organization" && <Organization api={api} onChanged={onChanged} />}
    </Page>
  );
}

// ---------------------------------------------------------------- users

function Users({ api, me }: { api: Api; me: Me }) {
  const list = useLoad(() => api.get<{ items: User[] }>("/api/v1/users"), []);
  const { act, error, busy } = useAction();
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ email: string; password: string }>();
  const [reset, setReset] = useState<string>();
  const [passwordReset, setPasswordReset] = useState<{ email: string; password: string }>();

  const update = (id: string, change: { roles?: Role[]; disabled?: boolean }) =>
    act(async () => {
      await api.send("PATCH", `/api/v1/users/${id}`, change);
      setEditing(undefined);
      list.reload();
    });

  const resetSecondFactor = (u: User) =>
    act(async () => {
      await api.post(`/api/v1/users/${u.id}/reset-second-factor`);
      setReset(u.email);
      list.reload();
    });

  const resetPassword = (u: User) =>
    act(async () => {
      const password = newPassword();
      await api.post(`/api/v1/users/${u.id}/reset-password`, { password });
      setPasswordReset({ email: u.email, password });
      list.reload();
    });

  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email") ?? "").trim();
    const password = String(f.get("password") ?? "");
    const roles = ROLES.filter((r) => f.get(`role-${r}`) === "on");
    void act(async () => {
      await api.post("/api/v1/users", {
        name: String(f.get("name") ?? "").trim(),
        email,
        password,
        roles,
      });
      setAdding(false);
      setCreated({ email, password });
      list.reload();
    });
  };

  return (
    <section aria-labelledby="users-title">
      <div className="page-head">
        <h2 id="users-title">Users</h2>
        <div className="actions">
          {!adding && (
            <button type="button" onClick={() => setAdding(true)}>
              Add a user
            </button>
          )}
        </div>
      </div>
      <ErrorNote error={list.error ?? error} />
      {created && (
        <div className="panel notice" role="status">
          <p>
            <strong>{created.email}</strong> can now sign in with the organization ID{" "}
            <code>{me.org.slug}</code> and this password:
          </p>
          <p>
            <code className="secret">{created.password}</code>
          </p>
          <p className="hint">
            Give it to them yourself; it is not shown again. The first time they sign in they set up
            an authenticator app.
          </p>
          <button type="button" className="secondary small" onClick={() => setCreated(undefined)}>
            Done
          </button>
        </div>
      )}
      <div role="status">
        {passwordReset && (
          <div className="panel notice">
            <p>
              <strong>{passwordReset.email}</strong>'s sessions have ended. Their new password is:
            </p>
            <p>
              <code className="secret">{passwordReset.password}</code>
            </p>
            <p className="hint">
              Give it to them yourself; it is not shown again. They can change it under{" "}
              <strong>Your account</strong>.
            </p>
            <button
              type="button"
              className="secondary small"
              onClick={() => setPasswordReset(undefined)}
            >
              Done
            </button>
          </div>
        )}
        {reset && (
          <p className="panel notice">
            <strong>{reset}</strong>'s second factor is cleared and their sessions have ended. The
            next time they sign in, they set up an authenticator app again.
          </p>
        )}
      </div>
      {adding && <AddUser busy={busy} onSubmit={add} onCancel={() => setAdding(false)} />}
      <table className="list">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Roles</th>
            <th scope="col">Second factor</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(list.data?.items ?? []).map((u) => {
            const self = u.id === me.userId;
            return (
              <tr key={u.id}>
                <td>
                  {u.name}
                  {self && <span className="muted"> (you)</span>}
                </td>
                <td>{u.email}</td>
                <td>
                  {editing === u.id ? (
                    <RolesEditor
                      user={u}
                      self={self}
                      busy={busy}
                      onSave={(roles) => update(u.id, { roles })}
                      onCancel={() => setEditing(undefined)}
                    />
                  ) : (
                    u.roles.map((r) => ROLE_NAMES[r] ?? r).join(", ")
                  )}
                </td>
                <td>{u.secondFactor ? "Set up" : "Not yet"}</td>
                <td>{u.disabledAt ? `Disabled ${when(u.disabledAt)}` : "Active"}</td>
                <td className="row-actions">
                  {editing !== u.id && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => setEditing(u.id)}
                      aria-label={`Change the roles of ${u.email}`}
                    >
                      Roles
                    </button>
                  )}
                  {!self && (
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => void resetPassword(u)}
                      aria-label={`Reset password of ${u.email}`}
                    >
                      Reset password
                    </button>
                  )}
                  {!self && u.secondFactor && (
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => void resetSecondFactor(u)}
                      aria-label={`Reset second factor of ${u.email}`}
                    >
                      Reset second factor
                    </button>
                  )}
                  {!self && (
                    <button
                      type="button"
                      className={`secondary small${u.disabledAt ? "" : " danger"}`}
                      disabled={busy}
                      onClick={() => update(u.id, { disabled: !u.disabledAt })}
                      aria-label={`${u.disabledAt ? "Enable" : "Disable"} ${u.email}`}
                    >
                      {u.disabledAt ? "Enable" : "Disable"}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function RoleChecks({
  prefix,
  checked,
  locked,
}: {
  prefix: string;
  checked: (r: Role) => boolean;
  locked?: Role;
}) {
  return (
    <>
      {ROLES.map((r) => (
        <label key={r} className="check">
          <input
            type="checkbox"
            name={`role-${r}`}
            id={`${prefix}-${r}`}
            defaultChecked={checked(r)}
            disabled={r === locked}
          />{" "}
          {ROLE_NAMES[r]}
        </label>
      ))}
    </>
  );
}

function RolesEditor({
  user,
  self,
  busy,
  onSave,
  onCancel,
}: {
  user: User;
  self: boolean;
  busy: boolean;
  onSave: (roles: Role[]) => void;
  onCancel: () => void;
}) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const roles = ROLES.filter((r) => f.get(`role-${r}`) === "on" || (self && r === "admin"));
    if (roles.length > 0) onSave(roles);
  };
  return (
    <form className="roles-editor" onSubmit={submit} aria-label={`Roles of ${user.email}`}>
      <RoleChecks
        prefix={`roles-${user.id}`}
        checked={(r) => user.roles.includes(r)}
        {...(self ? { locked: "admin" as const } : {})}
      />
      <div className="buttons">
        <button type="submit" className="small" disabled={busy}>
          Save roles
        </button>
        <button type="button" className="secondary small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddUser({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState(() => newPassword());
  return (
    <form className="panel" onSubmit={onSubmit}>
      <h3>Add a user</h3>
      <div className="grid">
        <div className="field">
          <label htmlFor="new-name">Name</label>
          <input id="new-name" name="name" required />
        </div>
        <div className="field">
          <label htmlFor="new-email">Email</label>
          <input id="new-email" name="email" type="email" required />
        </div>
      </div>
      <fieldset className="checks">
        <legend>Roles</legend>
        <RoleChecks prefix="new-role" checked={() => false} />
      </fieldset>
      <label htmlFor="new-password">First password</label>
      <p className="hint">
        Generated for you; at least 12 characters. You hand it to the person yourself.
      </p>
      <div className="inline">
        <input
          id="new-password"
          name="password"
          minLength={12}
          required
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <button
          type="button"
          className="secondary small"
          onClick={() => setPassword(newPassword())}
        >
          New one
        </button>
      </div>
      <div className="buttons">
        <button type="submit" disabled={busy}>
          {busy ? "Adding…" : "Add the user"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- API keys

function Keys({ api }: { api: Api }) {
  const list = useLoad(() => api.get<{ items: Key[] }>("/api/v1/api-keys"), []);
  const { act, error, busy } = useAction();
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<{ name: string; key: string }>();

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    const scopes = SCOPES.map(([s]) => s).filter((s) => f.get(`scope-${s}`) === "on");
    void act(async () => {
      const r = await api.post<{ id: string; key: string }>("/api/v1/api-keys", { name, scopes });
      setAdding(false);
      setShown({ name, key: r.key });
      list.reload();
    });
  };
  const [confirming, setConfirming] = useState<string>();
  const revoke = (k: Key) =>
    act(async () => {
      await api.send("DELETE", `/api/v1/api-keys/${k.id}`);
      list.reload();
    });

  return (
    <section aria-labelledby="keys-title">
      <div className="page-head">
        <h2 id="keys-title">API keys</h2>
        <div className="actions">
          {!adding && (
            <button type="button" onClick={() => setAdding(true)}>
              Create an API key
            </button>
          )}
        </div>
      </div>
      <p className="lead">
        For a LIMS or a script that records intakes and COAs. Each key has only the scopes it needs,
        and none can change settings.
      </p>
      <ErrorNote error={list.error ?? error} />
      {shown && (
        <div className="panel notice" role="status">
          <p>
            The key for <strong>{shown.name}</strong>. Copy it now: it is shown only once.
          </p>
          <p>
            <code className="secret">{shown.key}</code>
          </p>
          <div className="buttons">
            <button
              type="button"
              className="secondary small"
              onClick={() => navigator.clipboard?.writeText(shown.key)}
            >
              Copy
            </button>
            <button type="button" className="secondary small" onClick={() => setShown(undefined)}>
              Done
            </button>
          </div>
        </div>
      )}
      {adding && (
        <form className="panel" onSubmit={create}>
          <h3>Create an API key</h3>
          <label htmlFor="key-name">What it is for</label>
          <input id="key-name" name="name" required placeholder="For example: LIMS export" />
          <fieldset className="checks">
            <legend>Scopes</legend>
            {SCOPES.map(([s, label]) => (
              <label key={s} className="check">
                <input type="checkbox" name={`scope-${s}`} /> {label}
              </label>
            ))}
          </fieldset>
          <div className="buttons">
            <button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create the key"}
            </button>
            <button type="button" className="secondary" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {list.data && list.data.items.length === 0 ? (
        <p className="empty">No API keys.</p>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">For</th>
              <th scope="col">Scopes</th>
              <th scope="col">Created</th>
              <th scope="col">Last used</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(list.data?.items ?? []).map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>{k.scopes.join(", ")}</td>
                <td>{when(k.createdAt)}</td>
                <td>{k.lastUsedAt ? when(k.lastUsedAt) : "Never"}</td>
                <td>{k.revokedAt ? `Revoked ${when(k.revokedAt)}` : "Active"}</td>
                <td>
                  {/* Asked twice: a revoked key cannot be restored (WCAG 3.3.4). */}
                  {!k.revokedAt && confirming !== k.id && (
                    <button
                      type="button"
                      className="danger secondary small"
                      disabled={busy}
                      onClick={() => setConfirming(k.id)}
                      aria-label={`Revoke the key for ${k.name}`}
                    >
                      Revoke
                    </button>
                  )}
                  {!k.revokedAt && confirming === k.id && (
                    <div className="confirm">
                      <p>
                        Revoke it? Anything using this key stops working, and it cannot be undone.
                      </p>
                      <div className="buttons">
                        <button
                          type="button"
                          className="danger small"
                          disabled={busy}
                          onClick={() => {
                            setConfirming(undefined);
                            revoke(k);
                          }}
                        >
                          Revoke the key for {k.name}
                        </button>
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => setConfirming(undefined)}
                        >
                          Keep it
                        </button>
                      </div>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- organization

interface OrgSettings {
  name: string;
  slug: string;
  profile: string;
  profiles: { id: string; name: string }[];
  retentionYears: number;
  minimumRetentionYears: number;
  autoPublish: boolean;
  branding: { accentColor?: string };
}

function Organization({ api, onChanged }: { api: Api; onChanged: () => void }) {
  const org = useLoad(() => api.get<OrgSettings>("/api/v1/settings/organization"), []);
  const { act, error, busy } = useAction();
  // What the last save did, in an always-present status region so each one is said (WCAG 4.1.3).
  const [saved, setSaved] = useState<"" | "Saved." | "Nothing to save: no setting changed.">("");
  const [accent, setAccent] = useState<string>();
  const o = org.data;
  if (!o) return <ErrorNote error={org.error} />;
  const colour = accent ?? o.branding.accentColor ?? "";

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const change: Record<string, unknown> = {};
    const profile = String(f.get("profile"));
    if (profile !== o.profile) change["profile"] = profile;
    const years = Number(f.get("retentionYears"));
    if (years !== o.retentionYears) change["retentionYears"] = years;
    const auto = f.get("autoPublish") === "on";
    if (auto !== o.autoPublish) change["autoPublish"] = auto;
    if (colour !== (o.branding.accentColor ?? "")) {
      change["branding"] = colour ? { accentColor: colour } : {};
    }
    setSaved("");
    if (Object.keys(change).length === 0) {
      setSaved("Nothing to save: no setting changed.");
      return;
    }
    void act(async () => {
      await api.send("PUT", "/api/v1/settings/organization", change);
      setSaved("Saved.");
      setAccent(undefined);
      org.reload();
      onChanged();
    });
  };

  return (
    <section aria-labelledby="org-title">
      <h2 id="org-title">{o.name}</h2>
      <p className="lead">
        Organization ID <code>{o.slug}</code>, which staff enter to sign in.
      </p>
      <form className="record-form" onSubmit={save}>
        <fieldset>
          <legend>Rules</legend>
          <label htmlFor="org-profile">Jurisdiction profile</label>
          <p className="hint">
            What the console asks for on intakes and COAs, and the rules it cites. Issued COAs are
            not changed.
          </p>
          <select id="org-profile" name="profile" defaultValue={o.profile}>
            {o.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <label htmlFor="org-retention">Keep records for (years)</label>
          <p className="hint">
            At least {o.minimumRetentionYears} years. It can be lengthened, never shortened.
          </p>
          <input
            id="org-retention"
            name="retentionYears"
            type="number"
            min={Math.max(o.retentionYears, o.minimumRetentionYears)}
            max={100}
            step={1}
            defaultValue={o.retentionYears}
            required
          />
        </fieldset>
        <fieldset>
          <legend>Automatic publishing</legend>
          <label className="check">
            <input type="checkbox" name="autoPublish" defaultChecked={o.autoPublish} /> Let an API
            key with the "Approve COAs" scope approve COAs without a person
          </label>
          <p className="hint">
            For a lab whose LIMS already enforces approval. The audit log records the key as the
            approver.
          </p>
        </fieldset>
        <fieldset>
          <legend>Verification page</legend>
          <label htmlFor="org-accent">Accent colour</label>
          <p className="hint">
            A stripe across the top of the page readers see. The colours of a verdict never change.
          </p>
          <div className="inline">
            <input
              id="org-accent"
              type="color"
              className="colour"
              value={colour || "#0b3a75"}
              onChange={(e) => setAccent(e.currentTarget.value)}
            />
            <code>{colour || "none"}</code>
            {colour && (
              <button type="button" className="secondary small" onClick={() => setAccent("")}>
                No accent colour
              </button>
            )}
          </div>
        </fieldset>
        <ErrorNote error={error} />
        <p className="ok-note" role="status">
          {saved}
        </p>
        <div className="buttons">
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </section>
  );
}
