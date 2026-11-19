// A transaction for the issuer admin's own wallet (spec 9.1; plan P6.7). The console never holds
// the admin key: it says in plain words what the call does, gives the exact fields to paste into
// the wallet (a Safe, a hardware wallet), and then shows what the blockchain says, as the anchor
// worker sees it.
import { type ReactNode, useState } from "react";
import { CHAINS } from "./dashboard.tsx";

export interface PreparedCall {
  chainId: number;
  to: string;
  data: string;
}

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copyable">
      <dt>{label}</dt>
      <dd>
        <code data-testid={`tx-${label.toLowerCase()}`}>{value}</code>
        {/* The name starts with the words shown, whichever they are (WCAG 2.5.3). */}
        <button
          type="button"
          className="secondary small"
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
          <span className="visually-hidden"> the {label} field</span>
        </button>
        <span aria-live="polite" className="visually-hidden">
          {copied ? `${label} copied.` : ""}
        </span>
      </dd>
    </div>
  );
}

export function AdminTransaction({
  title,
  what,
  call,
  waiting,
  status,
}: {
  title: string;
  /** What the call does, in plain words. */
  what: ReactNode;
  call: PreparedCall;
  /** Still waiting for the chain to show it. */
  waiting: boolean;
  /** For a call the page does not follow on the chain: what to do once it is sent. */
  status?: string;
}) {
  return (
    <section className="panel admin-tx" aria-label={title}>
      <h3>{title}</h3>
      <div className="what">{what}</div>
      <p>
        The issuer admin sends this from the lab's own admin wallet; the service never holds that
        key. In the wallet, make a transaction with these fields, a value of 0, and nothing else.
      </p>
      <dl className="tx-fields">
        <div className="copyable">
          <dt>Network</dt>
          <dd>
            {CHAINS[call.chainId] ?? "Chain"} (chain ID {call.chainId})
          </dd>
        </div>
        <Copyable label="To" value={call.to} />
        <Copyable label="Data" value={call.data} />
      </dl>
      <p className={status || waiting ? "muted" : "ok-note"} role="status">
        {status ??
          (waiting
            ? "Waiting for the blockchain. This page updates when the anchor worker sees the transaction, usually within a minute of it being sent."
            : "Done: the blockchain has it.")}
      </p>
    </section>
  );
}
