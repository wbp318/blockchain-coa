# RB-09 Respond to an incident

The operator's side of an incident: anything that could make a record wrong, missing, or unverifiable, put a lab's identity or keys in doubt, or stop the service. It sets the severity, who is told and when, the first steps for each kind of incident, and how the incident is recorded and reviewed. Most incidents start from an alert ([README](README.md#alerts-and-the-runbook-that-handles-each)) or a lab's report. The lab's side, from the reporter's file to telling clients and regulators, is the lab's own procedure, [SOP-09](../validation/procedures/SOP-09-incidents.md); this runbook does not repeat it.

## When to use it

- Any critical alert, and any warning that persists or recurs.
- A lab or a reader reports a COA that does not verify, or looks forged.
- A key, a secret, or the lab's domain may be exposed.
- The service, a chain, or an RPC provider fails, or a release misbehaves.

## Who does it

| Who | Role in an incident |
|---|---|
| Operator | Leads for the service: assesses, contains, fixes, keeps the incident record |
| Owner | Is told of every critical incident; decides what costs money or touches a production chain |
| Lab QA contact | Leads for the lab under [SOP-09](../validation/procedures/SOP-09-incidents.md); decides what the lab tells its clients and regulator |
| Lab director and lab admin | Authorize and send anything that needs the admin wallet |

## Severity

| Severity | Means | Examples |
|---|---|---|
| Critical | A record may be forged, voided, or lost; a lab's identity or keys are in doubt; or nothing can be recorded, sealed, or verified | Any critical alert; a forged COA on the chain under a lab's issuer; a leaked secret; the database lost |
| Major | Recording or sealing is delayed or degraded, and nothing on the chain is wrong | `queue-stalled`, `fee-cap`, `slow-confirmation`, `low-balance` above 3 days, `rpc-lag`; Base stalled |
| Minor | No effect on records or readers | A single `rpc-unreachable` that clears; an info alert |

When unsure, use the higher one. Raise it as soon as more is known.

## Telling people

| Whom | Critical | Major | Minor |
|---|---|---|---|
| Each affected lab's QA contact | At once by phone, then in writing, within [1 hour] | In writing within [1 business day] | In the next regular report |
| Owner | At once, within [1 hour] | Within [1 business day] | Not needed |
| Readers, clients, regulators | Through the lab, as its SOP-09 decides | Through the lab | Not needed |

The times in brackets are proposals until a service agreement with each lab sets them; none exists yet. Tell the lab what is known, what is not, what is being done, and when the next update comes. Tell it again when the incident closes.

## First steps, whatever the incident

1. **Open an incident record** (see Records below) with the time, who reported it or which alert raised it, and what was seen.
2. **Set the severity** and tell people as the table says.
3. **Keep the evidence** before changing anything: the alert's row (kind, id, time, data), the worker's log lines from Log Analytics, command outputs, and transaction hashes.
4. **Follow the class below.** Each step taken goes into the record with its time and who took it.

## By class of incident

### A COA reported as forged or not verifying

1. Ask the lab for what the reporter holds: the link, or the file exactly as received ([SOP-09](../validation/procedures/SOP-09-incidents.md)).
2. Check it with `coa-verify` through two endpoints the operator chooses, not the deployment's, keeping the `--json` output (`node --conditions=source packages/cli/src/bin.ts` on a development machine):

   ```powershell
   coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2> --json
   coa-verify <file.pdf> --base-url https://verify.examplelab.com --rpc <endpoint 1> --rpc <endpoint 2> --json
   ```

   To leave the lab's domain out of it, pin the issuer: `--chain <id> --registry <address> --issuer <id>`. Exit codes: 0 VALID, 10 VALID_SUPERSEDED, 11 REVOKED, 12 PENDING, 20 INVALID, 21 NOT_FOUND, 30 ERROR.
3. **NOT_FOUND or INVALID:** the chain holds no such record under the lab's issuer, or the file differs from it. The system did its job; the lab handles it with the reporter (SOP-09).
4. **VALID, but the lab says it never made it:** the chain holds the record under the lab's issuer. Find who made it: the transaction's sender on a block explorer, any `foreign-record` alert, and `signer:void-report` from a time before it ([RB-04](RB-04-invalidate-a-signer.md), step 1). The service's own address, not sent by the worker: [RB-04](RB-04-invalidate-a-signer.md). Another address: a signer the admin authorized, so the admin wallet (below).
5. **A QR code opens a look-alike site** (threat T3): the genuine verification host and `coa-verify` show the truth. The lab tells its clients its real verifier address; taking the site down is outside the system.

### The signing key misused

[RB-04](RB-04-invalidate-a-signer.md). Alerts: `foreign-record`, `foreign-revocation`, or `foreign-reattestation` from the service's own address; `nonce-used-elsewhere`; `unusual-volume`.

### The admin wallet

Alerts: `admin-changed`; `signer-changed` as a warning (a signer that is not the service's); `metadata-changed` as critical (the hash on the chain is not the active document's, so readers' verifiers fail the lab's identity check).

1. Ask the lab director at once whether the lab made the change.
2. A handover of the admin role that started but was not accepted can be cancelled: the lab admin sends `transferIssuerAdmin` with the zero address ([SPEC.md 7.4](../../SPEC.md#74-functions)); the console's **Hand over the admin role…** prepares it with that address.
3. One key of the wallet exposed: the lab replaces it among the wallet's owners using the other two ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "An admin wallet key lost or stolen").
4. The admin role lost to someone else (threat T10): every signer they authorize is a public event, and records such a signer makes verify until the lab acts. Recovery is a new issuer, announced through the lab's domain and its regulator; the old one's history stays readable. Gap: no command points an organization at a new issuer on the same registry (`org:move-chain` refuses the same chain). Escalate to the owner.
5. `metadata-changed` that the lab did make, from a document the console did not prepare: the lab admin prepares the right one in the console and sends it.

### The sequencer refusing the service

[RB-07](RB-07-forced-inclusion.md).

### Recording stopped or slow

Alerts: `queue-stalled`, `fee-cap`, `out-of-gas`, `low-balance`, `signer-not-authorized`, `operation-failed`, `slow-confirmation`, `reorg`. Issuing never waits on the chain: COAs are issued, and readers see them as recording in progress ([SOP-09](../validation/procedures/SOP-09-incidents.md), "Recording delayed or failed", says what readers see after 24 hours).

| Alert | First steps |
|---|---|
| `signer-not-authorized` | The lab admin authorizes the signer ([RB-02](RB-02-add-an-organization.md), step 13). If the signer was invalidated, [RB-04](RB-04-invalidate-a-signer.md). |
| `out-of-gas`, `low-balance` | The owner tops up the signer's address on that chain (rule R5), to about 90 days of spend ([SPEC.md 8.6](../../SPEC.md#86-operating-details)). The alert names the address; the dashboard shows the balance and days left. |
| `fee-cap` | Fees are above `FEE_CAP_GWEI`, and operations wait so nobody pays a spike. Wait, or, if the labs cannot, raise the cap in the environment and deploy. |
| `operation-failed` | The registry refused one operation; the alert names the error (for example `AlreadyRecorded`, `FileAlreadyRecorded`, `InvalidSupersedes`, `NotRevocable`). The intake or COA is marked failed, and the lab issues it again as a new draft (SOP-09). Find out why: a fault in the service, or a forged record under the same hash ([RB-04](RB-04-invalidate-a-signer.md)). |
| `queue-stalled` | Find which of the others applies; read the worker's log for `organization failed this tick`; check the endpoints and the chain. If the chain runs but refuses the service's transactions, [RB-07](RB-07-forced-inclusion.md). |
| `slow-confirmation` | Watch it. If it persists, check the providers and the chain's status. |
| `reorg` | The worker re-queued the operations itself. Nothing to do unless it recurs. |

### The seal overdue

`seal-overdue` (critical, rule R3): a record has waited 48 hours for a recorded seal. Look at the seal chain the same way as above: `fee-cap`, `out-of-gas` or `low-balance`, or `signer-not-authorized` on the seal chain, and its endpoints. A seal waiting to be recorded holds back the next one, by design. A day's delay weakens no record already on Base ([SPEC.md 8.6](../../SPEC.md#86-operating-details)); what grows is the span of records not yet protected against the records chain being altered or lost (threat T14). A lab that moved chains has a chain of seals for each registry, the old one included ([RB-08](RB-08-move-to-another-chain.md), step 12), so both chains must be in `CHAINS`.

### RPC endpoints disagree

- `rpc-disagreement` (critical): a witness endpoint gives another hash than the primary for the primary's finalized block. One of them is wrong. Trust neither: compare with a third provider, a node of your own, or the chain's block explorer. If the primary is wrong, replace it in `CHAINS` (and in `VERIFIER_RPC` if it is there) and deploy; then check what the worker confirmed through it with `chain:reconcile --org <slug>` per organization, giving the command a good endpoint (`env CHAINS=<chain id>=<good URL> node --conditions=source apps/worker/src/cli.ts chain:reconcile --org <slug>`). A wrong endpoint in `VERIFIER_RPC` makes readers' checks stop with "could not check", since they require agreement; replace it.
- `rpc-lag`, `rpc-unreachable` (warnings): a provider is behind or down. Wait, or replace it. Keep two providers per chain from different companies (rule R2).
- The endpoints in `VERIFIER_RPC` are sent to every reader's browser in `/verifier.json`. A key in one of those URLs is public by design: use endpoints meant for browsers ([SPEC.md 8.6](../../SPEC.md#86-operating-details), "Providers").

### A chain outage

- **Base stalled** (threat T13): operations queue and go out when it returns; `queue-stalled` follows after 15 minutes. Tell the labs that records will verify late. Watch Base's status. If its operator refuses the service rather than being down, [RB-07](RB-07-forced-inclusion.md).
- **Ethereum stalled or expensive:** seals wait, and `seal-overdue` follows after 48 hours. Records on Base are unaffected.
- **Base retired, or its history altered** (threat T14): records stay provable from the seals, and `coa-verify replay` verifies a COA from them without reading Base. New records move with [RB-08](RB-08-move-to-another-chain.md).

### The database lost

[RB-06](RB-06-restore.md). While the database is down, the console, the API, and the labs' verification hosts are down with it, so labs cannot issue through the system; tell them at once.

### The verification domain hijacked

Threat T22: the lab's verification host is pointed somewhere else, or serves a document for another issuer.

1. Confirm it: `coa-verify issuer https://verify.examplelab.com --rpc <endpoint 1> --rpc <endpoint 2>` resolves another issuer, or fails. Check the host's DNS records against the two the deployment needs: a CNAME to the gateway and the TXT record `asuid.<host>`.
2. Verifiers that pin the issuer are unaffected: the regulator's, `coa-verify` given `--chain`, `--registry`, and `--issuer`, and any app that saved the issuer. The genuine history on the chain cannot be changed. Readers who follow the hijacked host's pages see whatever it shows.
3. The lab recovers the domain at its registrar, and sets a registrar lock and multi-factor access if it had not. The operator changes nothing on the chain and leaves the lab's issuer as it is.
4. The lab tells its clients and regulator how to check with a pinned verifier until the domain is back.
5. Once the records are right, run *Deploy staging* with *Bind the custom domains* again if the certificate was lost, and check with `coa-verify issuer` that the host binds the lab's issuer again.

### A leaked secret or API key

| What leaked | First steps |
|---|---|
| A lab's API key | The lab admin revokes it under **Settings > API keys**; a revoked key cannot be restored. Review the audit log for what it did, and give the lab agent a new key ([SOP-06](../validation/procedures/SOP-06-raw-data-evidence-and-lab-agent.md)). |
| A user's password or authenticator | The lab admin gives the user a new password (**Reset password** beside them in **Settings > Users**, shown once) and, for an authenticator, chooses **Reset second factor**; either ends the user's sessions. An admin's own is reset by another admin ([SOP-02](../validation/procedures/SOP-02-user-access.md)). Review the audit log for that user. |
| The database's password | Put a new one in the `staging` environment's `POSTGRES_ADMIN_PASSWORD` (made as [tools/infra/README.md](../../tools/infra/README.md) step 4 says) and run *Deploy staging*: the template sets it on the server and writes the `database-url` secret again. Then restart both apps so they read it ([RB-06](RB-06-restore.md), step 8, has the commands). |
| `SECRETS_MASTER_KEY` | With it and read access to storage, someone can decrypt the VRF keys' secrets and users' TOTP secrets. Close the access to storage, and escalate to the owner. Then replace the master key ([below](#replacing-the-secret-stores-master-key)). That protects what is sealed from then on, but storage keeps every earlier version for the retention period, still under the leaked key, so rotate the secrets themselves too: each lab's VRF key ([RB-05](RB-05-rotate-a-vrf-key.md); until then someone could count records per batch, and nothing can be forged, [SPEC.md 10.2](../../SPEC.md#102-keys)), and every user's second factor (an admin chooses **Reset second factor** beside each user in **Settings > Users**; an admin's own is reset by another admin). A TOTP secret alone signs no one in, since the password is needed too. |
| An RPC provider's key (`WORKER_CHAINS`) | Replace the key at the provider, update the secret, and deploy. |
| Any secret committed to git | Rotate it first, then remove it. `pnpm check:secrets` and CI's gitleaks scan find them ([docs/security.md](../security.md)). |
| The signing key | It never leaves the key service; misuse is [RB-04](RB-04-invalidate-a-signer.md). |
| A key of the admin wallet | The admin wallet, above. |

Deploying to Azure uses no stored password (OpenID Connect), so there is no deployment credential to rotate.

#### Replacing the secret store's master key

The new key seals; the old one, given to the gateway for the change only, still opens what it sealed until `secrets:reseal` has written each secret again under the new key, as a new version of the same object. Nothing becomes unreadable at any point ([packages/db/src/secrets.ts](../../packages/db/src/secrets.ts), [apps/api/src/secrets-reseal.ts](../../apps/api/src/secrets-reseal.ts)). These commands have not yet been run on staging.

1. **Give the gateway both keys,** in Cloud Shell. Keep the keys in variables, never on a command line that is logged:

   ```bash
   old=$(az keyvault secret show --vault-name <the vault's name> --name secrets-master-key --query value -o tsv)
   new=$(openssl rand -hex 32)
   az keyvault secret set --vault-name <the vault's name> --name secrets-master-key --value "$new" -o none
   az containerapp secret set -g vcoa-staging -n vcoa-stg-gateway --secrets "secrets-previous-master-keys=$old" -o none
   az containerapp update -g vcoa-staging -n vcoa-stg-gateway \
     --set-env-vars SECRETS_PREVIOUS_MASTER_KEYS=secretref:secrets-previous-master-keys -o none
   ```

   The update makes a new revision, which reads the new master key from Key Vault and the old one from its own secret.

2. **Reseal every secret,** in the gateway's container:

   ```bash
   node --conditions=source apps/api/src/cli.ts secrets:reseal
   node --conditions=source apps/api/src/cli.ts secrets:reseal --check
   ```

   The first prints, per organization, how many were resealed, and audits it (`secrets.reseal`). The check must end with `Every secret is under the current master key; the previous keys can be removed.` and exit 0. A line starting `FAILED` names a secret no key opens: it was already unreadable, and its owner restores it (a VRF key from its backup, [RB-05](RB-05-rotate-a-vrf-key.md) Part C; a second factor by **Reset second factor**).

3. **Make the new key the configured one.** Put `$new` in the `staging` environment's `SECRETS_MASTER_KEY` secret in GitHub (the deployment writes it to Key Vault every time, so this comes before any deployment), then run *Deploy staging*. Its revision has no previous key. Then `unset old new`.

4. **After a leak,** rotate the secrets themselves, as the table above says.

### A bad release

1. Decide quickly whether to roll back: wrong verdicts, records not sent, errors in the worker's log, or a lab's qualification failing.
2. Roll back as [RB-01](RB-01-deploy.md) says ("Back out"), minding any migration the release added.
3. **A deployed verifier whose build hash is not the release's** (a lab's qualification step Q7 fails, or a mirror reports it) is untrusted (threat T18): deploy the release again from its tag, compare the image build log's `verifier build hash` with the release notes, and find out how the difference arose.
4. Tell the labs. A release that reached a lab before it approved it, or one it must roll back from, is a deviation the lab records ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md)).

## Records

**The incident record**, one per incident, kept with the labs' records for as long as they keep theirs (7 years by default; [SPEC.md 9.8](../../SPEC.md#98-storage-and-retention)):

- Times: detected, reported, each lab told, the owner told, contained, resolved, closed.
- Who reported it, who worked on it, who decided what.
- The alerts (kind, id, time, data), the worker's log lines, command outputs, and transaction hashes.
- What was affected: organizations, record hashes, COA and intake ids.
- Every change made outside the application: database edits, configuration, Key Vault, DNS, deployments.
- The cause, the fix, and the follow-up actions with their owners.

**The audit log** keeps what the application did, with its hash chain. A lab's auditor or admin exports the incident's period from the **Audit** page (**Export with hashes**, JSON lines); the export is itself audited. Attach it to the record.

**The alerts** stay in the `alerts` table. Each lab's administrator acknowledges them on the dashboard once someone is dealing with them (`alert.acknowledge`); list them in the record.

**The worker's logs** stay in Log Analytics for 30 days in staging. Copy what the record needs before then.

## The review afterwards

For every critical or major incident, within [10 business days] of closing it:

1. Write the timeline from the record, the cause, what worked, and what did not. Blame no one; look for what let it happen.
2. Agree the actions, each with an owner and a date: a fix in the code with its tests and a release, whose change log entry gives its validation impact; a change to a runbook; a new alert or check.
3. Send the review to each affected lab, which closes its own incident record with it ([SOP-09](../validation/procedures/SOP-09-incidents.md), "Closing the incident").
4. Check later that each action was done and worked.

## References

- [SPEC.md 9.3](../../SPEC.md#93-anchor-worker) (alerts and monitoring), [SPEC.md 10.1](../../SPEC.md#101-threat-model) (the threats named here), [SPEC.md 10.2](../../SPEC.md#102-keys), [SPEC.md 11](../../SPEC.md#11-non-functional-requirements).
- [SOP-09](../validation/procedures/SOP-09-incidents.md) and [SOP-08](../validation/procedures/SOP-08-issuer-keys.md), the lab's side; [docs/security.md](../security.md).
- Tests: [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) (the alerts reach the operator, the queue, the seal, the endpoints, the surge); [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts), "failure injection" (the chain unreachable then restored, a duplicate, one bad operation in a batch, the worker killed mid-batch); [scripts/check-threats.ts](../../scripts/check-threats.ts), which keeps a test for every threat with a defence.
