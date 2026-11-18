// The lab's batch reference keys (spec 6.3, 10.2; plans P7.1, P7.2): their status, here and in
// the details readers see; an encrypted backup of each for the administrator to keep offline;
// replacing the key in use; and declaring a key lost. The secret never reaches the browser
// unencrypted: the service encrypts it under the passphrase typed here, and the browser saves the
// file it returns. A key change prepares new lab details, which the admin sets on-chain from their
// wallet in the section above; a new key starts making references only then.
import { type FormEvent, useRef, useState } from "react";
import { type Api, ApiError, CSRF_HEADER } from "../api.ts";
import { when } from "../labels.ts";
import { Cancelled, useStepUp } from "../session.tsx";
import { ErrorNote, useFocusOnMount, useLoad } from "../ui.tsx";

export interface VrfKey {
  keyId: string;
  publicKey: string;
  status: "active" | "retired" | "lost" | "pending";
  /** Its status in the details readers see now; null if they do not list it yet. */
  published: string | null;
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

type Open = { kind: "backup" | "lost"; keyId: string } | { kind: "rotate" } | undefined;

/**
 * `version` changes when the lab's published details do, which is when a waiting key becomes the
 * one in use; `onChanged` is told when a key change has prepared new details.
 */
export function VrfKeys({
  api,
  version,
  onChanged,
}: {
  api: Api;
  version: string;
  onChanged: () => void;
}) {
  const keys = useLoad(() => api.get<{ keys: VrfKey[] }>("/api/v1/settings/vrf-keys"), [version]);
  const [open, setOpen] = useState<Open>();
  // A form opens below the table with focus on its heading; closing it gives focus back to the
  // button that opened it (WCAG 2.4.3).
  const opener = useRef<Element | null>(null);
  const openForm = (o: Open) => {
    opener.current = document.activeElement;
    setOpen(o);
  };
  const close = () => {
    setOpen(undefined);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };
  const [saved, setSaved] = useState<string>();
  const list = keys.data?.keys ?? [];
  const waiting = list.find((k) => k.status === "pending");
  const changed = () => {
    setOpen(undefined);
    keys.reload();
    onChanged();
  };
  return (
    <section aria-labelledby="vrf-title">
      <div className="page-head">
        <h2 id="vrf-title">Batch reference keys</h2>
        <div className="actions">
          {!waiting && list.some((k) => k.status === "active") && open?.kind !== "rotate" && (
            <button
              type="button"
              className="secondary"
              onClick={() => openForm({ kind: "rotate" })}
            >
              Replace the key in use
            </button>
          )}
        </div>
      </div>
      <p className="hint">
        The keys that turn a batch's tracking ID into the unreadable reference on the blockchain, so
        that anyone holding one of its COAs can see the batch's history and nobody else can. The
        service holds them. Keep an encrypted backup of each offline: without the key, the history
        of batches tested later would no longer join up with what came before.
      </p>
      <ErrorNote error={keys.error} />
      {waiting && (
        <p className="panel notice" role="status">
          Key <code>{waiting.keyId}</code> replaces the one in use as soon as the blockchain has the
          lab's new details: send that change from the admin's wallet, above. Until then the current
          key keeps making references.
        </p>
      )}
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
          {list.map((k) => (
            <tr key={k.keyId}>
              <td>
                <code>{k.keyId}</code>
              </td>
              <td>
                {STATUS[k.status] ?? k.status}
                {k.lostAt && <span className="muted"> on {when(k.lostAt)}</span>}
                {k.status !== "pending" && k.published !== null && k.published !== k.status && (
                  <span className="muted"> (readers still see {k.published})</span>
                )}
              </td>
              <td>{when(k.validFrom)}</td>
              <td>
                {k.status !== "lost" && (
                  <div className="inline">
                    <button
                      type="button"
                      className="secondary small"
                      aria-label={`Download a backup of key ${k.keyId}`}
                      onClick={() => {
                        setSaved(undefined);
                        openForm({ kind: "backup", keyId: k.keyId });
                      }}
                    >
                      Download a backup
                    </button>
                    <button
                      type="button"
                      className="secondary small"
                      aria-label={`Declare lost: key ${k.keyId}`}
                      onClick={() => openForm({ kind: "lost", keyId: k.keyId })}
                    >
                      Declare lost
                    </button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {open?.kind === "backup" && (
        <BackupForm
          keyId={open.keyId}
          onSaved={(name) => {
            close();
            setSaved(name);
          }}
          onCancel={close}
        />
      )}
      {open?.kind === "rotate" && <RotateForm api={api} onDone={changed} onCancel={close} />}
      {open?.kind === "lost" && (
        <LostForm
          api={api}
          keyId={open.keyId}
          inUse={list.find((k) => k.keyId === open.keyId)?.status === "active"}
          onDone={changed}
          onCancel={close}
        />
      )}
    </section>
  );
}

/** Runs a key change with the step-up prompt, and reports what went wrong. */
function useKeyChange(action: () => Promise<unknown>, onDone: () => void) {
  const run = useStepUp();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const go = () => {
    setBusy(true);
    setFailure(undefined);
    void run(action)
      .then(onDone)
      .catch((err: unknown) => {
        if (!(err instanceof Cancelled)) setFailure(err);
      })
      .finally(() => setBusy(false));
  };
  return { busy, failure, go };
}

function RotateForm({
  api,
  onDone,
  onCancel,
}: {
  api: Api;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { busy, failure, go } = useKeyChange(
    () => api.post("/api/v1/settings/vrf-keys/rotate"),
    onDone,
  );
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <form
      className="panel"
      aria-label="Replace the key in use"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        go();
      }}
    >
      <h3 ref={heading}>Replace the key in use</h3>
      <p>
        A new key is made for batches seen from now on. Batches already seen keep their reference,
        and every COA's proof covers both keys, so no batch's history splits. The service keeps the
        old key for that.
      </p>
      <p className="hint">
        The lab's details are prepared with the new key in them; the new key starts once the admin
        has set them on the blockchain from their own wallet. Make a backup of the new key then.
      </p>
      <ErrorNote error={failure} />
      <div className="buttons">
        <button type="submit" disabled={busy}>
          {busy ? "Making the key…" : "Make the new key"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function LostForm({
  api,
  keyId,
  inUse,
  onDone,
  onCancel,
}: {
  api: Api;
  keyId: string;
  inUse: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const lostHeading = useFocusOnMount<HTMLHeadingElement>();
  const { busy, failure, go } = useKeyChange(
    () =>
      api.post(`/api/v1/settings/vrf-keys/${encodeURIComponent(keyId)}/lost`, { confirm: typed }),
    onDone,
  );
  return (
    <form
      className="panel"
      aria-label={`Declare key ${keyId} lost`}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        go();
      }}
    >
      <h3 ref={lostHeading}>
        Declare key <code>{keyId}</code> lost
      </h3>
      <p>
        Only when neither the service nor any backup has this key: if a backup exists, the operator
        restores the key from it instead. A lost key is public and permanent. Every reader of this
        lab's COAs is warned that a batch's history may be split, because a batch first seen after
        the loss could get a second reference.
      </p>
      {inUse && (
        <p>
          This is the key in use, so a new key takes over at once and recording does not stop. Until
          the lab's new details are on the blockchain, readers cannot check the history of batches
          seen in the meantime: send that change from the admin's wallet straight away.
        </p>
      )}
      <label htmlFor="lost-confirm">Type the key's id to confirm</label>
      <input
        id="lost-confirm"
        value={typed}
        autoComplete="off"
        onChange={(e) => setTyped(e.currentTarget.value)}
      />
      <ErrorNote error={failure} />
      <div className="buttons">
        <button type="submit" className="danger" disabled={busy || typed !== keyId}>
          {busy ? "Declaring…" : "Declare it lost"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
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
  const backupHeading = useFocusOnMount<HTMLHeadingElement>();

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
      <h3 ref={backupHeading}>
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
        <p id="backup-mismatch" className="problem" role="alert">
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
