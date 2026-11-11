// The lab's batch reference keys (spec 6.3, 10.2; plan P7.1): their status, and an encrypted
// backup of each for the administrator to keep offline. The secret never reaches the browser
// unencrypted: the service encrypts it under the passphrase typed here, and the browser saves the
// file it returns.
import { type FormEvent, useState } from "react";
import { type Api, ApiError, CSRF_HEADER } from "../api.ts";
import { when } from "../labels.ts";
import { Cancelled, useStepUp } from "../session.tsx";
import { ErrorNote, useLoad } from "../ui.tsx";

export interface VrfKey {
  keyId: string;
  publicKey: string;
  status: "active" | "retired" | "lost" | "pending";
  validFrom: string;
  lostAt: string | null;
}

const STATUS: Record<VrfKey["status"], string> = {
  active: "In use",
  retired: "Retired",
  pending: "New, waiting for the blockchain",
  lost: "Lost",
};

/** POST for a file: the browser saves what comes back under the name the API gives. */
async function saveBackup(keyId: string, passphrase: string): Promise<string> {
  const res = await fetch(`/api/v1/settings/vrf-keys/${encodeURIComponent(keyId)}/backup`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
    body: JSON.stringify({ passphrase }),
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
  const name =
    /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ??
    `vrf-key-${keyId}.json`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export function VrfKeys({ api }: { api: Api }) {
  const keys = useLoad(() => api.get<{ keys: VrfKey[] }>("/api/v1/settings/vrf-keys"), []);
  const [backingUp, setBackingUp] = useState<string>();
  const [saved, setSaved] = useState<string>();
  return (
    <section aria-labelledby="vrf-title">
      <h2 id="vrf-title">Batch reference keys</h2>
      <p className="hint">
        The keys that turn a batch's tracking ID into the unreadable reference on the blockchain, so
        that anyone holding one of its COAs can see the batch's history and nobody else can. The
        service holds them. Keep an encrypted backup of each offline: without the key, the history
        of batches tested later would no longer join up with what came before.
      </p>
      <ErrorNote error={keys.error} />
      {saved && (
        <p className="panel notice" role="status">
          Saved <code>{saved}</code>. Keep it offline, and keep the passphrase somewhere else: one
          without the other is useless.
        </p>
      )}
      <table className="list">
        <thead>
          <tr>
            <th scope="col">Key</th>
            <th scope="col">Status</th>
            <th scope="col">Since</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(keys.data?.keys ?? []).map((k) => (
            <tr key={k.keyId}>
              <td>
                <code>{k.keyId}</code>
              </td>
              <td>
                {STATUS[k.status] ?? k.status}
                {k.lostAt && <span className="muted"> on {when(k.lostAt)}</span>}
              </td>
              <td>{when(k.validFrom)}</td>
              <td>
                {k.status !== "lost" && (
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`Download a backup of key ${k.keyId}`}
                    onClick={() => {
                      setSaved(undefined);
                      setBackingUp(k.keyId);
                    }}
                  >
                    Download a backup
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {backingUp && (
        <BackupForm
          keyId={backingUp}
          onSaved={(name) => {
            setBackingUp(undefined);
            setSaved(name);
          }}
          onCancel={() => setBackingUp(undefined)}
        />
      )}
    </section>
  );
}

function BackupForm({
  keyId,
  onSaved,
  onCancel,
}: {
  keyId: string;
  onSaved: (name: string) => void;
  onCancel: () => void;
}) {
  const run = useStepUp();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [mismatch, setMismatch] = useState(false);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const passphrase = String(f.get("passphrase") ?? "");
    if (passphrase !== String(f.get("again") ?? "")) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setBusy(true);
    setFailure(undefined);
    void run(() => saveBackup(keyId, passphrase))
      .then(onSaved)
      .catch((err: unknown) => {
        if (!(err instanceof Cancelled)) setFailure(err);
      })
      .finally(() => setBusy(false));
  };

  return (
    <form className="panel" onSubmit={submit} aria-label={`Backup of key ${keyId}`}>
      <h3>
        A backup of key <code>{keyId}</code>
      </h3>
      <p className="hint">
        The file is encrypted under a passphrase you choose now, of at least 12 characters. Nobody,
        including this service, can open it without the passphrase, and it cannot be reset: write it
        down and keep it apart from the file.
      </p>
      <label htmlFor="backup-passphrase">Passphrase</label>
      <input
        id="backup-passphrase"
        name="passphrase"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
      />
      <label htmlFor="backup-again">The passphrase again</label>
      <input
        id="backup-again"
        name="again"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
        aria-invalid={mismatch || undefined}
        aria-describedby={mismatch ? "backup-mismatch" : undefined}
      />
      {mismatch && (
        <p id="backup-mismatch" className="problem">
          The two passphrases differ.
        </p>
      )}
      <ErrorNote error={failure} />
      <div className="buttons">
        <button type="submit" disabled={busy}>
          {busy ? "Encrypting…" : "Download the backup"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
