// The issuer admin's calls for when the service's signer must stop, and for handing over the
// admin role (spec 9.1, 10.2; runbooks RB-03 and RB-04). The console never holds the admin key:
// it prepares each call, on every registry it applies to (the records chain, the seal chain, and
// any chain the lab recorded on before it moved), and the admin sends them from the lab's wallet.
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { Cancelled, useStepUp } from "../session.tsx";
import { ErrorNote, useFocusOnMount } from "../ui.tsx";
import { AdminTransaction, type PreparedCall } from "./admin-tx.tsx";

type Action = "end-signer" | "invalidate-signer" | "transfer-admin";
interface Prepared {
  action: Action;
  signer?: string;
  calls: (PreparedCall & { role: "records" | "seal" | "records-before-move" })[];
}

/** A `datetime-local` value, in the reader's time zone, as a protocol Timestamp in UTC. */
const timestamp = (local: string) => `${new Date(local).toISOString().slice(0, 19)}Z`;
/** Now, as a `datetime-local` value in the reader's time zone, to the minute. */
const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const ROLE = {
  records: "the records chain",
  seal: "the seal chain",
  "records-before-move": "a chain the lab recorded on before it moved",
} as const;

const TITLES: Record<Action, string> = {
  "end-signer": "End the service's signer",
  "invalidate-signer": "Invalidate the service's signer",
  "transfer-admin": "Hand over the issuer admin role",
};

const WHAT: Record<Action, (p: Prepared) => string> = {
  "end-signer": (p) =>
    `ends the signer ${p.signer} at the time given. What it recorded before then stays valid; it cannot record after. Authorize the new signer first, so recording does not stop.`,
  "invalidate-signer": (p) =>
    `declares that the signer ${p.signer} was not the lab's from the time given. Everything it recorded or changed from then on stops verifying and is shown as void, until the operator re-attests the genuine records with a new signer. This cannot be undone.`,
  "transfer-admin": () =>
    "starts handing the issuer admin role to the new address. Nothing changes until the new admin accepts, from their own wallet, with acceptIssuerAdmin; sending the same call with the zero address cancels it.",
};

export function AdminCalls({ api, current }: { api: Api; current: string | null }) {
  const [open, setOpen] = useState<Action | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  return (
    <section aria-labelledby="admin-calls-title">
      <h2 id="admin-calls-title">When the signer must stop, or the admin changes</h2>
      <p className="hint">
        For a planned change of signer, end the old one once the new one is authorized. If the
        signing key may have been misused, invalidate it from the time it was last known to be safe,
        and call the operator: the genuine records it made since are re-attested with a new key.
        Each call is prepared for every registry it applies to; send all of them.
      </p>
      {open === null && (
        <div className="buttons">
          <button type="button" className="secondary" onClick={() => setOpen("end-signer")}>
            End the signer…
          </button>
          <button type="button" className="secondary" onClick={() => setOpen("invalidate-signer")}>
            Invalidate the signer…
          </button>
          <button type="button" className="secondary" onClick={() => setOpen("transfer-admin")}>
            Hand over the admin role…
          </button>
        </div>
      )}
      {open !== null && (
        <CallForm
          api={api}
          current={current}
          action={open}
          onDone={(p) => {
            setPrepared(p);
            setOpen(null);
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {prepared?.calls.map((call) => (
        <AdminTransaction
          key={`${prepared.action}:${call.chainId}:${call.to}`}
          title={`${TITLES[prepared.action]}, on ${ROLE[call.role]}`}
          what={
            <p>
              <strong>What it does:</strong> {WHAT[prepared.action](prepared)}
            </p>
          }
          call={call}
          waiting={false}
          status="Send it from the admin wallet. The anchor worker raises an alert on the dashboard when it sees the change."
        />
      ))}
    </section>
  );
}

function CallForm({
  api,
  current,
  action,
  onDone,
  onCancel,
}: {
  api: Api;
  /** The signer the worker last reported, offered as the one to end or invalidate. */
  current: string | null;
  action: Action;
  onDone: (p: Prepared) => void;
  onCancel: () => void;
}) {
  const run = useStepUp();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const signer = String(f.get("signer") ?? "")
      .trim()
      .toLowerCase();
    const body =
      action === "end-signer"
        ? { action, at: timestamp(String(f.get("at"))), signer }
        : action === "invalidate-signer"
          ? { action, from: timestamp(String(f.get("from"))), signer }
          : { action, to: String(f.get("to")).trim().toLowerCase() };
    setBusy(true);
    setFailure(undefined);
    void run(() => api.post<Prepared>("/api/v1/settings/admin-calls", body))
      .then(onDone)
      .catch((err: unknown) => {
        if (!(err instanceof Cancelled)) setFailure(err);
      })
      .finally(() => setBusy(false));
  };
  return (
    <form className="panel" aria-label={TITLES[action]} onSubmit={submit}>
      <h3 ref={heading}>{TITLES[action]}</h3>
      {action !== "transfer-admin" && (
        <>
          <label htmlFor="call-signer">Signer address</label>
          <input
            id="call-signer"
            name="signer"
            required
            pattern="0x[0-9a-fA-F]{40}"
            autoComplete="off"
            spellCheck={false}
            defaultValue={current ?? ""}
            aria-describedby="call-signer-hint"
          />
          <p className="hint" id="call-signer-hint">
            The service's signer as the anchor worker last reported it. After a key has been
            replaced, put the old key's address here.
          </p>
        </>
      )}
      {action === "end-signer" && (
        <>
          <label htmlFor="call-at">Ends at (your local time)</label>
          <input id="call-at" name="at" type="datetime-local" required defaultValue={localNow()} />
        </>
      )}
      {action === "invalidate-signer" && (
        <>
          <p id="invalidate-warning">
            Everything the signer recorded or changed from this time on stops verifying, and readers
            see it as void, until the genuine records are re-attested with a new signer. Choose the
            last time the key is known to have been safe. This cannot be undone.
          </p>
          <label htmlFor="call-from">Not the lab's from (your local time)</label>
          <input
            id="call-from"
            name="from"
            type="datetime-local"
            required
            max={localNow()}
            aria-describedby="invalidate-warning"
          />
          <label className="check">
            <input name="understood" type="checkbox" required />I understand the records from then
            on stop verifying until they are re-attested
          </label>
        </>
      )}
      {action === "transfer-admin" && (
        <>
          <label htmlFor="call-to">New admin address</label>
          <input
            id="call-to"
            name="to"
            required
            pattern="0x[0-9a-fA-F]{40}"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="call-to-hint"
          />
          <p className="hint" id="call-to-hint">
            The lab's new admin wallet, such as a new multi-signature wallet: 0x and 40 hexadecimal
            characters. Check it character by character.
          </p>
        </>
      )}
      <ErrorNote error={failure} />
      <div className="buttons">
        <button type="submit" disabled={busy}>
          {busy ? "Preparing…" : "Prepare the calls"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
