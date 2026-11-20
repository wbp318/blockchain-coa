// Replacing the secret store's master key (spec 10.2; runbook RB-09). The operator sets the new
// key as SECRETS_MASTER_KEY and the old one in SECRETS_PREVIOUS_MASTER_KEYS, then runs
// `secrets:reseal`: every sealed secret the database refers to (the VRF keys, users' TOTP secrets,
// development signing keys) is written again under the new key, as a new version of the same
// object, so no reference changes. `--check` only counts. Once nothing is left under a previous
// key, the old key is removed from the configuration. Earlier versions stay in storage for the
// retention period, still sealed under the old key: after a leak, rotate the secrets themselves.
import {
  appendAudit,
  type Database,
  type SealedSecretStore,
  signers,
  users,
  vrfKeys,
} from "@vcoa/db";
import { isSecretRef } from "./auth/totp-secret.ts";

export interface ResealReport {
  /** Secrets now under the current key, by organization: written again, and already there. */
  orgs: Map<string, { resealed: number; current: number; previous: number }>;
  /** Secrets that could not be opened or written, with why. */
  failed: { orgId: string; ref: string; error: string }[];
}

/** Every sealed secret the database refers to, with its organization. */
async function sealedRefs(db: Database): Promise<{ orgId: string; ref: string }[]> {
  return db.asSystem(async (tx) => {
    const out: { orgId: string; ref: string }[] = [];
    for (const k of await tx.select({ orgId: vrfKeys.orgId, ref: vrfKeys.secretRef }).from(vrfKeys))
      out.push(k);
    for (const u of await tx.select({ orgId: users.orgId, ref: users.totpSecret }).from(users))
      if (u.ref !== null && isSecretRef(u.ref)) out.push({ orgId: u.orgId, ref: u.ref });
    // A development signing key is `secret:<reference>`; production keys are in the key service.
    for (const s of await tx.select({ orgId: signers.orgId, ref: signers.keyRef }).from(signers))
      if (s.ref.startsWith("secret:")) out.push({ orgId: s.orgId, ref: s.ref.slice(7) });
    // One secret may be referred to twice: a signing key on two chains.
    const seen = new Set<string>();
    return out.filter((r) => r.ref.startsWith("sealed:") && !seen.has(r.ref) && seen.add(r.ref));
  });
}

/**
 * Reseal every secret under the current master key, or with `check` only count which key each is
 * under. Each organization whose secrets were resealed gets an audit entry, `secrets.reseal`.
 */
export async function resealSecrets(
  db: Database,
  store: SealedSecretStore,
  opts: { check: boolean; now: Date },
): Promise<ResealReport> {
  const report: ResealReport = { orgs: new Map(), failed: [] };
  for (const { orgId, ref } of await sealedRefs(db)) {
    const counts = report.orgs.get(orgId) ?? { resealed: 0, current: 0, previous: 0 };
    report.orgs.set(orgId, counts);
    try {
      if (opts.check) counts[await store.sealedUnder(ref)]++;
      else counts[await store.reseal(ref)]++;
    } catch (e) {
      report.failed.push({ orgId, ref, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!opts.check) {
    for (const [orgId, c] of report.orgs) {
      if (c.resealed === 0) continue;
      await db.withOrg(orgId, (tx) =>
        appendAudit(
          tx,
          orgId,
          {
            actor: "operator",
            action: "secrets.reseal",
            subject: `org:${orgId}`,
            data: { resealed: c.resealed, current: c.current },
          },
          opts.now,
        ),
      );
    }
  }
  return report;
}
