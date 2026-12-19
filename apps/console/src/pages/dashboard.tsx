// The dashboard (spec 9.1): what is waiting on the user's roles, records on their way to the
// blockchain, the signer's gas, open alerts, and recent activity.
import { useState } from "react";
import type { Api } from "../api.ts";
import { when } from "../labels.ts";
import { can } from "../roles.ts";
import type { Me } from "../session.tsx";
import { ErrorNote, Hash, Link, Page, useLoad } from "../ui.tsx";

interface Dashboard {
  chainOps: Record<string, number>;
  intakes: Record<string, number>;
  coas: Record<string, number>;
  signers: {
    chainId: number;
    address: string;
    balanceWei: string;
    weekSpendWei: string;
    daysLeft: number | null;
    checkedAt: string;
  }[];
  alerts: { open: number; critical: number };
  recent: {
    seq: number;
    at: string;
    actor: string;
    actorName: string | null;
    action: string;
    subject: string | null;
  }[];
}

interface Alert {
  id: number;
  kind: string;
  severity: "info" | "warning" | "critical";
  message: string;
  createdAt: string;
  acknowledgedAt: string | null;
}

export const CHAINS: Record<number, string> = {
  1: "Ethereum",
  11155111: "Ethereum Sepolia (test)",
  8453: "Base",
  84532: "Base Sepolia (test)",
  31337: "Local test chain",
};

/** An amount of wei in ether, to four decimals. */
export function ether(wei: string): string {
  const w = BigInt(wei.split(".")[0] as string);
  const tenThousandths = (w + 50_000_000_000_000n) / 100_000_000_000_000n;
  const whole = tenThousandths / 10_000n;
  const frac = (tenThousandths % 10_000n).toString().padStart(4, "0");
  return `${whole}.${frac} ETH`;
}

/** What happened, in words; an action without words shows as its code. */
export const ACTIONS: Record<string, string> = {
  "auth.login": "signed in",
  "auth.login.failed": "failed to sign in",
  "auth.logout": "signed out",
  "auth.second-factor": "confirmed a code",
  "auth.second-factor.failed": "entered a wrong code",
  "auth.totp.enrol": "set up an authenticator app",
  "auth.session.extend": "stayed signed in past the first warning",
  "auth.passkey.challenge": "asked to use a passkey",
  "auth.passkey.register": "added a passkey",
  "auth.passkey.register.failed": "could not add a passkey",
  "auth.passkey.remove": "removed a passkey",
  "auth.password.change": "changed their password",
  "auth.password.change.failed": "gave a wrong current password",
  "user.create": "added a user",
  "user.update": "changed a user's roles or access",
  "user.second-factor.reset": "reset a user's second factor",
  "user.password.reset": "gave a user a new password",
  "api-key.create": "created an API key",
  "api-key.revoke": "revoked an API key",
  "intake.create": "recorded an intake",
  "intake.revoke": "withdrew an intake",
  "lot-parties.set": "set the list of a lot's parties",
  "licensed-labs.set": "set the list of licensed labs",
  "transparency.make": "made a transparency report",
  "brand-ack.set": "acknowledged a COA as its own",
  "brand-ack.withdraw": "withdrew an acknowledgment of a COA",
  "coa.reserve": "reserved a COA link",
  "coa.create": "started a COA",
  "coa.edit": "edited a COA",
  "coa.submit": "submitted a COA for approval",
  "coa.approve": "approved a COA",
  "coa.supersede": "started a correction",
  "coa.revoke": "withdrew a COA",
  "coa.unpublish": "unpublished a COA",
  "evidence.submit": "submitted raw-data evidence",
  "evidence.batch": "batched evidence for the blockchain",
  "chain.send": "sent records to the blockchain",
  "chain.op.fail": "had a record refused by the blockchain",
  "chain.op.requeue": "queued a dropped transaction again",
  "chain.reattest.queue": "queued records to re-attest",
  "chain.force": "forced records in through Ethereum",
  "chain.reconcile.check": "checked the database against the chain",
  "chain.reconcile.fix": "repaired the database from the chain",
  "seal.create": "sealed the records into Ethereum",
  "audit.checkpoint": "made an audit-log checkpoint",
  "audit.export": "exported the audit log",
  "audit.package": "built an audit package",
  "alert.acknowledge": "acknowledged an alert",
  "org.create": "created the organization",
  "org.sealer.set": "set where the organization seals",
  "org.records.move": "moved the records to another chain",
  "org.records.unlink": "ended the link to a past records registry",
  "signer.create": "registered a signing key",
  "signer.retire": "recorded a signing key's end",
  "signer.reactivate": "made a signing key active again",
  "vrf-key.create": "made a batch reference key",
  "vrf-key.rotate": "replaced the batch reference key",
  "vrf-key.backup": "backed up a batch reference key",
  "vrf-key.restore": "restored a batch reference key",
  "vrf-key.lost": "declared a batch reference key lost",
  "settings.organization.update": "changed the organization's settings",
  "settings.issuer-metadata.prepare": "prepared the issuer document",
  "settings.issuer-metadata.activate": "activated the issuer document",
  "settings.admin-call.prepare": "prepared a call for the admin's wallet",
  "secrets.reseal": "re-encrypted the stored secrets under a new master key",
};

export function who(e: { actor: string; actorName: string | null }, me: Me): string {
  if (e.actor === `user:${me.userId}`) return "You";
  if (e.actorName) return e.actorName;
  if (e.actor === "worker") return "The anchor worker";
  if (e.actor === "operator") return "The service operator";
  if (e.actor.startsWith("apikey:")) return "An API key";
  if (e.actor === "anonymous") return "Someone";
  return e.actor;
}

function Subject({ subject }: { subject: string | null }) {
  const m = /^(coa|intake):([0-9A-Z]{26})$/.exec(subject ?? "");
  if (!m) return null;
  return (
    <>
      {" "}
      <Link href={`/${m[1]}s/${m[2]}`}>{m[1] === "coa" ? "the COA" : "the intake"}</Link>
    </>
  );
}

function Tile({
  label,
  value,
  tone = "plain",
  href,
}: {
  label: string;
  value: number;
  tone?: "plain" | "ok" | "warn" | "bad" | "progress";
  href?: string;
}) {
  const body = (
    <>
      <span className="tile-value">{value}</span>
      <span className="tile-label">{label}</span>
    </>
  );
  return (
    <li className={`tile tone-${value > 0 ? tone : "plain"}`}>
      {href ? <Link href={href}>{body}</Link> : body}
    </li>
  );
}

export function DashboardPage({ api, me }: { api: Api; me: Me }) {
  const dash = useLoad(() => api.get<Dashboard>("/api/v1/dashboard"), []);
  const alerts = useLoad(() => api.get<{ items: Alert[] }>("/api/v1/alerts"), []);
  const [error, setError] = useState<unknown>();
  const d = dash.data;
  const n = (o: Record<string, number> | undefined, ...keys: string[]) =>
    keys.reduce((s, k) => s + (o?.[k] ?? 0), 0);

  const acknowledge = async (id: number) => {
    setError(undefined);
    try {
      await api.post(`/api/v1/alerts/${id}/acknowledge`);
      alerts.reload();
      dash.reload();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <Page
      title="Dashboard"
      actions={
        <>
          {can(me.roles, "intake:write") && (
            <Link className="button" href="/intakes/new">
              Record an intake
            </Link>
          )}
          {can(me.roles, "coa:write") && (
            <Link className="button" href="/coas/new">
              New COA
            </Link>
          )}
        </>
      }
    >
      <p className="lead">{me.org.name}</p>
      <ErrorNote error={dash.error ?? error} />
      {d && (
        <>
          {(can(me.roles, "coa:publish") || can(me.roles, "coa:write")) && (
            <section aria-labelledby="work">
              <h2 id="work">Waiting on the lab</h2>
              <ul className="tiles">
                {can(me.roles, "coa:publish") && (
                  <Tile
                    label="COAs waiting for approval"
                    value={n(d.coas, "submitted")}
                    tone="warn"
                    href="/coas?state=submitted"
                  />
                )}
                {can(me.roles, "coa:write") && (
                  <Tile label="COA drafts" value={n(d.coas, "draft")} href="/coas?state=draft" />
                )}
              </ul>
            </section>
          )}
          <section aria-labelledby="chain">
            <h2 id="chain">On the blockchain</h2>
            <ul className="tiles">
              <Tile
                label="Being recorded"
                value={n(d.chainOps, "queued", "submitted")}
                tone="progress"
              />
              <Tile label="Recorded, not yet final" value={n(d.chainOps, "confirmed")} tone="ok" />
              <Tile label="Final" value={n(d.chainOps, "finalized")} tone="ok" />
              <Tile label="Failed to record" value={n(d.chainOps, "failed")} tone="bad" />
            </ul>
          </section>

          <section aria-labelledby="gas">
            <h2 id="gas">Gas for recording</h2>
            {d.signers.length === 0 ? (
              <p className="muted">The anchor worker has not checked the signer's balance yet.</p>
            ) : (
              <table className="list compact">
                <thead>
                  <tr>
                    <th scope="col">Chain</th>
                    <th scope="col">Signer</th>
                    <th scope="col">Balance</th>
                    <th scope="col">Lasts</th>
                    <th scope="col">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {d.signers.map((s) => (
                    <tr key={s.chainId}>
                      <td>{CHAINS[s.chainId] ?? `Chain ${s.chainId}`}</td>
                      <td>
                        <Hash value={s.address} />
                      </td>
                      <td>{ether(s.balanceWei)}</td>
                      <td>
                        {s.daysLeft === null ? (
                          <span className="muted">no spend in the last week to go by</span>
                        ) : (
                          // Said in words, not only by colour (WCAG 1.4.1).
                          <span
                            className={`badge tone-${s.daysLeft < 3 ? "bad" : s.daysLeft < 14 ? "warn" : "ok"}`}
                          >
                            {s.daysLeft < 3
                              ? "Top up now: "
                              : s.daysLeft < 14
                                ? "Top up soon: "
                                : ""}
                            about {s.daysLeft} days
                          </span>
                        )}
                      </td>
                      <td>{when(s.checkedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      <section aria-labelledby="alerts">
        <h2 id="alerts">Alerts</h2>
        <ErrorNote error={alerts.error} />
        {alerts.data && alerts.data.items.length === 0 ? (
          <p className="muted">No open alerts.</p>
        ) : (
          <ul className="alerts">
            {(alerts.data?.items ?? []).map((a) => (
              <li key={a.id} className={`alert sev-${a.severity}`}>
                <span
                  className={`badge tone-${a.severity === "critical" ? "bad" : a.severity === "warning" ? "warn" : "plain"}`}
                >
                  {a.severity === "critical"
                    ? "Critical"
                    : a.severity === "warning"
                      ? "Warning"
                      : "Note"}
                </span>{" "}
                {a.message} <span className="muted">· {when(a.createdAt)}</span>
                {can(me.roles, "admin") && (
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => acknowledge(a.id)}
                    aria-label={`Acknowledge: ${a.message}`}
                  >
                    Acknowledge
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {d && (
        <section aria-labelledby="recent">
          <h2 id="recent">Recent activity</h2>
          <ul className="activity">
            {d.recent.map((e) => (
              <li key={e.seq} className="event">
                <span className="muted">{when(e.at)}</span> {who(e, me)}{" "}
                {ACTIONS[e.action] ?? e.action}
                <Subject subject={e.subject} />
              </li>
            ))}
          </ul>
          {can(me.roles, "audit") && (
            <p>
              <Link href="/audit">The whole audit log</Link>
            </p>
          )}
        </section>
      )}
    </Page>
  );
}
