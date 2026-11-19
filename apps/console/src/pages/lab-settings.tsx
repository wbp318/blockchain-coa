// The lab on the blockchain (spec 6.5, 9.1; plans P6.6, P6.7): the issuer document readers see
// (its details, edited here, then set on-chain by the issuer admin's wallet), the service's
// signer (authorized by that wallet), and the VRF keys. What the chain holds comes from the anchor
// worker, the only part of the service that reads it.
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { when } from "../labels.ts";
import { Cancelled, useStepUp } from "../session.tsx";
import { ErrorNote, Hash, useLoad } from "../ui.tsx";
import { AdminCalls } from "./admin-calls.tsx";
import { AdminTransaction, type PreparedCall } from "./admin-tx.tsx";
import { VrfKeys } from "./vrf-keys.tsx";

interface Licence {
  jurisdiction: string;
  authority: string;
  number: string;
}
interface Accreditation {
  standard: string;
  body: string;
  certificate: string;
}
interface IssuerDoc {
  name: string;
  displayName?: string;
  domain: string;
  verifyBaseUrl: string;
  licenses: Licence[];
  accreditations: Accreditation[];
  contact: { email: string };
  updatedAt: string;
}
interface Metadata {
  active: { metadataHash: string; document: IssuerDoc } | null;
  prepared: {
    metadataHash: string;
    document: IssuerDoc;
    metadataURI: string;
    transaction: PreparedCall;
    /** The same call to each registry the lab used before it moved to another chain. */
    alsoOn?: PreparedCall[];
  } | null;
  onChain: { metadataHash: string; metadataURI: string; blockNumber: number } | null;
}
interface SignerState {
  address: string | null;
  onChain: {
    address: string;
    validFrom: number;
    validUntil: number;
    invalidFrom?: number;
    blockNumber: number;
  } | null;
  transaction: PreparedCall | null;
}

const fromUnix = (s: number) => when(new Date(s * 1000).toISOString());

export function LabSettings({ api }: { api: Api }) {
  const meta = useLoad(() => api.get<Metadata>("/api/v1/settings/issuer-metadata"), []);
  const signer = useLoad(() => api.get<SignerState>("/api/v1/settings/signer"), []);
  const authorized =
    signer.data?.onChain != null &&
    signer.data.onChain.address === signer.data.address?.toLowerCase() &&
    signer.data.onChain.invalidFrom === undefined;
  const waiting = meta.data?.prepared != null || (signer.data?.address != null && !authorized);

  // While a change waits for the chain, look again every few seconds.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      meta.reload();
      signer.reload();
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, meta.reload, signer.reload]);

  // The prepared transaction's section goes once the chain has it: say so (WCAG 4.1.3).
  const wasWaiting = useRef(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(wasWaiting.current && !waiting);
    wasWaiting.current = waiting;
  }, [waiting]);

  return (
    <>
      <p role="status" className="ok-note">
        {done ? "Done: the blockchain has it, and this page shows the change." : ""}
      </p>
      <IssuerDocument api={api} data={meta.data} error={meta.error} onPrepared={meta.reload} />
      <section aria-labelledby="signer-title">
        <h2 id="signer-title">The service's signer</h2>
        <ErrorNote error={signer.error} />
        {signer.data && <Signer s={signer.data} authorized={authorized} />}
      </section>
      <AdminCalls api={api} current={signer.data?.address ?? null} />
      <VrfKeys api={api} version={meta.data?.active?.metadataHash ?? ""} onChanged={meta.reload} />
    </>
  );
}

function IssuerDocument({
  api,
  data,
  error,
  onPrepared,
}: {
  api: Api;
  data: Metadata | undefined;
  error: unknown;
  onPrepared: () => void;
}) {
  const run = useStepUp();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const active = data?.active;
  // A new lab has no document yet: the form starts empty.
  const doc: Pick<IssuerDoc, "name" | "displayName" | "licenses" | "accreditations" | "contact"> =
    data?.prepared?.document ??
      active?.document ?? { name: "", licenses: [], accreditations: [], contact: { email: "" } };
  const first = !active && !data?.prepared;
  const matches = active != null && data?.onChain?.metadataHash === active.metadataHash;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rows = <T,>(prefix: string, keys: (keyof T & string)[]) => {
      const out: T[] = [];
      for (let i = 0; f.has(`${prefix}-${i}-${keys[0]}`); i++) {
        const row = Object.fromEntries(
          keys.map((k) => [k, String(f.get(`${prefix}-${i}-${k}`) ?? "").trim()]),
        ) as T;
        if (keys.some((k) => (row as Record<string, string>)[k] !== "")) out.push(row);
      }
      return out;
    };
    const displayName = String(f.get("displayName") ?? "").trim();
    const body = {
      name: String(f.get("name") ?? "").trim(),
      ...(displayName ? { displayName } : {}),
      licenses: rows<Licence>("lic", ["jurisdiction", "authority", "number"]),
      accreditations: rows<Accreditation>("acc", ["standard", "body", "certificate"]),
      contact: { email: String(f.get("email") ?? "").trim() },
    };
    setBusy(true);
    setFailure(undefined);
    void run(() => api.send("PUT", "/api/v1/settings/issuer-metadata", body))
      .then(() => {
        setEditing(false);
        onPrepared();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Cancelled)) setFailure(err);
      })
      .finally(() => setBusy(false));
  };

  return (
    <section aria-labelledby="doc-title">
      <div className="page-head">
        <h2 id="doc-title">The lab's public details</h2>
        <div className="actions">
          {!editing && (
            <button
              type="button"
              className={first ? "" : "secondary"}
              onClick={() => setEditing(true)}
            >
              {first ? "Set up the lab's details" : "Change the details"}
            </button>
          )}
        </div>
      </div>
      <p className="hint">
        The issuer document: what the verifier shows readers about the lab, bound to the blockchain
        by its fingerprint.
      </p>
      <ErrorNote error={error} />
      {active && (
        <dl className="facts">
          <dt>Name</dt>
          <dd>
            {active.document.displayName ?? active.document.name}
            {active.document.displayName && (
              <span className="muted"> (legal name {active.document.name})</span>
            )}
          </dd>
          <dt>Licences</dt>
          <dd>
            {active.document.licenses
              .map((l) => `${l.authority} ${l.number} (${l.jurisdiction})`)
              .join("; ") || "None"}
          </dd>
          <dt>Accreditations</dt>
          <dd>
            {active.document.accreditations
              .map((a) => `${a.standard}, ${a.body} ${a.certificate}`)
              .join("; ") || "None"}
          </dd>
          <dt>Contact</dt>
          <dd>{active.document.contact.email}</dd>
          <dt>Fingerprint</dt>
          <dd>
            <Hash value={active.metadataHash} />{" "}
            {matches ? (
              <span className="badge tone-ok">On the blockchain</span>
            ) : data?.onChain ? (
              <span className="badge tone-bad">The blockchain has a different one</span>
            ) : (
              <span className="badge tone-plain">Not yet seen on the blockchain</span>
            )}
          </dd>
        </dl>
      )}
      {first && (
        <p className="muted">
          No issuer document yet. Readers' verifiers need it to show who issued a COA, so set it up
          before publishing.
        </p>
      )}
      {data?.prepared && (
        <AdminTransaction
          title="Set the new details on the blockchain"
          what={
            <p>
              <strong>What it does:</strong> records the fingerprint{" "}
              <Hash value={data.prepared.metadataHash} /> of the lab's new details, served at{" "}
              <code>{data.prepared.metadataURI}</code>. When the blockchain has it, the new details
              become the ones readers see.
            </p>
          }
          call={data.prepared.transaction}
          waiting
        />
      )}
      {data?.prepared?.alsoOn?.map((call) => (
        <AdminTransaction
          key={`${call.chainId}:${call.to}`}
          title={`The same on chain ${call.chainId}, where the lab recorded before it moved`}
          what={
            <p>
              <strong>What it does:</strong> records the same fingerprint on the registry the lab
              used before it moved to another chain, so a verifier set up for that registry also
              accepts the records made since. Send it while that chain still runs.
            </p>
          }
          call={call}
          waiting={false}
          status="This page does not follow that chain: once the wallet shows the transaction confirmed, it is done."
        />
      ))}
      {editing && (
        <form className="record-form panel" onSubmit={submit}>
          <h3>The lab's details</h3>
          <label htmlFor="doc-name">Legal name</label>
          <input id="doc-name" name="name" required defaultValue={doc.name} />
          <label htmlFor="doc-display">
            Name readers see <span className="optional">(optional)</span>
          </label>
          <input id="doc-display" name="displayName" defaultValue={doc.displayName ?? ""} />
          <Rows
            legend="Licences"
            prefix="lic"
            columns={[
              ["jurisdiction", "Jurisdiction"],
              ["authority", "Issued by"],
              ["number", "Number"],
            ]}
            initial={doc.licenses as unknown as Record<string, string>[]}
          />
          <Rows
            legend="Accreditations"
            prefix="acc"
            columns={[
              ["standard", "Standard"],
              ["body", "Accreditation body"],
              ["certificate", "Certificate"],
            ]}
            initial={doc.accreditations as unknown as Record<string, string>[]}
          />
          <label htmlFor="doc-email">Contact email</label>
          <input
            id="doc-email"
            name="email"
            type="email"
            required
            defaultValue={doc.contact.email}
          />
          <ErrorNote error={failure} />
          <div className="buttons">
            <button type="submit" disabled={busy}>
              {busy ? "Preparing…" : "Prepare the change"}
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Rows of text fields, with one empty row to add another. */
function Rows({
  legend,
  prefix,
  columns,
  initial,
}: {
  legend: string;
  prefix: string;
  columns: [string, string][];
  initial: Record<string, string>[];
}) {
  const [count, setCount] = useState(initial.length + 1);
  return (
    <fieldset className="checks">
      <legend>{legend}</legend>
      <table className="rows">
        <thead>
          <tr>
            {columns.map(([k, l]) => (
              <th key={k} scope="col">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: count }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
            <tr key={i}>
              {columns.map(([k, l]) => (
                <td key={k}>
                  <input
                    name={`${prefix}-${i}-${k}`}
                    aria-label={`${l}, row ${i + 1} of ${legend.toLowerCase()}`}
                    defaultValue={initial[i]?.[k] ?? ""}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="secondary small" onClick={() => setCount((c) => c + 1)}>
        Add a row
      </button>
    </fieldset>
  );
}

function Signer({ s, authorized }: { s: SignerState; authorized: boolean }) {
  if (s.address === null) {
    return <p className="muted">The anchor worker has not reported a signer yet.</p>;
  }
  return (
    <>
      <dl className="facts">
        <dt>Address</dt>
        <dd>
          <code>{s.address}</code>
        </dd>
        <dt>On the blockchain</dt>
        <dd>
          {s.onChain?.invalidFrom !== undefined ? (
            <span className="badge tone-bad">
              Invalidated from {fromUnix(s.onChain.invalidFrom)}
            </span>
          ) : authorized && s.onChain ? (
            <span className="badge tone-ok">
              Authorized from {fromUnix(s.onChain.validFrom)}
              {s.onChain.validUntil ? ` until ${fromUnix(s.onChain.validUntil)}` : ", no end date"}
            </span>
          ) : (
            <span className="badge tone-warn">Not authorized: records cannot be sent</span>
          )}
        </dd>
      </dl>
      {!authorized && s.transaction && (
        <AdminTransaction
          title="Authorize the service's signer"
          what={
            <p>
              <strong>What it does:</strong> lets the service's signer <code>{s.address}</code>{" "}
              record intakes and COAs for this lab, from now on, with no end date. The issuer admin
              can invalidate it at any time.
            </p>
          }
          call={s.transaction}
          waiting
        />
      )}
    </>
  );
}
