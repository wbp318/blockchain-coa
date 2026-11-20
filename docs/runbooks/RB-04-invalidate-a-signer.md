# RB-04 Invalidate a signer and re-attest the genuine records

Respond to a signing key that was used by someone other than the service (scenario S8; threats T9 and T21). The lab's admin invalidates the key from the last time it is known to have been safe, on every registry it is authorized on. From that moment everything the key did is void for every reader, forged and genuine alike. A new key is authorized, and the operator re-attests the genuine records and status changes from the void window, in their original order, so they verify again with their original times. Which actions are genuine is decided from the service's own records, never from the chain ([SPEC.md 10.2](../../SPEC.md#102-keys)). What is not genuine stays on the chain, void and visible: nothing is overwritten ([SPEC.md 7.3](../../SPEC.md#73-signers-void-actions-and-re-attestation)).

Invalidation cannot be undone, and an invalidated key can never be authorized again. For a planned change of key with no misuse, use [RB-03](RB-03-rotate-a-signer.md).

## When to use it

- `foreign-record`, `foreign-revocation`, or `foreign-reattestation` names the service's own signer address: a transaction signed with the service's key that the worker did not send.
- `nonce-used-elsewhere`: something else used the signer's nonce. After a forced deposit that is expected ([RB-07](RB-07-forced-inclusion.md)); otherwise it is the key in use elsewhere.
- `unusual-volume`: an hour of records far above the lab's usual rate. Check first (step 1); it may be the lab's own busy day.
- A lab or a reader reports a COA on the chain that the lab never made ([RB-09](RB-09-incident-response.md)).
- `signer-invalidated` when the lab's admin has already invalidated the key on every registry: check the time they chose against step 1, then start at step 5.

## Who does it

| Who | Does | Needs |
|---|---|---|
| Operator | Finds when the misuse began; retires the key in the service; lists the key's actions; re-attests the genuine ones | The deployment ([README](README.md#where-the-operators-commands-run)) |
| Lab director | Decides the time and authorizes the invalidation ([SOP-09](../validation/procedures/SOP-09-incidents.md)) | The operator's report |
| Lab admin | Prepares the invalidation in the console and sends it from the wallet on every chain; authorizes the new key | The console's `admin` role and a fresh code; two key holders, on both chains |
| Lab QA | Reviews the list of actions against the lab's records; checks affected COAs; tells clients ([SOP-09](../validation/procedures/SOP-09-incidents.md)) | The console's **Audit** page (`auditor` role) |
| Owner | Is told at once; funds the new key (rule R5) | |

## Preconditions

- The lab's QA contact and the owner have been told ([RB-09](RB-09-incident-response.md): critical).
- `CHAINS` gives every chain the key is on: the records chain, the seal chain, and any chain the lab moved from.

## Steps

1. **Find when the misuse began.** The report in step 7 also works before any invalidation: it lists every action the address took since a time, each marked `genuine` when the transaction is one the worker signed and the operation is confirmed in its outbox, and `NOT OURS` otherwise ([apps/worker/src/operator.ts](../../apps/worker/src/operator.ts)). Run it from a time well before the first alert, on the records chain and on the seal chain, in the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:void-report --org example-lab --chain 84532 \
     --signer <signer address> --from 2027-01-04T00:00:00Z --from-block <a block at or before that time>
   ```

   - `--from` is ISO 8601. `--from-block` is accepted though the usage line does not show it: the report reads the registry's events from that block to the newest in one request, and from block 0 by default, which a provider may refuse on a long chain. Find the block for a time on a block explorer.
   - The earliest `NOT OURS` line bounds the start. Compare with the alerts' times, the lab's audit log (step 8 says how), and the cloud's sign-in and Key Vault logs.
   - A genuine transaction still in flight reads `NOT OURS` until the worker confirms it. Run the report again a few minutes later before deciding.

2. **Choose the time.** The last time the key is known to have been safe: at or before the earliest action that is not the service's. If unsure, choose earlier. The time can later be moved earlier but never later, and an earlier time costs only more re-attestation.

3. **Stop the source.** The key never leaves Key Vault, so misuse means something could sign with it: the worker's managed identity, or an account with rights on the vault. Find and close that access as a security incident on the cloud side ([RB-09](RB-09-incident-response.md)). Nothing in the repository scripts this. Invalidation is what makes the misuse count for nothing to readers; this step is what stops more of it.

4. **The lab admin invalidates the key.** The lab director authorizes it. Then, in **Settings > Lab and blockchain**, under **When the signer must stop, or the admin changes**, choose **Invalidate the signer…**. The **Signer address** field holds the signer the worker last reported; check that it is the misused address, or type it. Give the time from step 2 (in the admin's local time; it cannot be in the future), tick the confirmation, and choose **Prepare the calls**. The console asks for a fresh code and prepares one `invalidateSigner` call per registry: the records chain, the seal chain, and any chain the lab moved from. It never sends them. Check that the address in "What it does" is the misused one, then send every call from the wallet ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "The service's signer", step 4).

   From then on the worker raises `signer-invalidated` once per registry, and `signer-not-authorized` while operations wait: the registry refuses the key, and nothing fails.

5. **The operator records the invalidation in the service,** once per chain, after that chain shows the admin's call (its `signer-invalidated` alert). Take the time from that alert, which gives it in Unix seconds (`[DateTimeOffset]::FromUnixTimeSeconds(<seconds>).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ")` in PowerShell turns it into ISO 8601), or from the admin's `settings.admin-call.prepare` audit entry, which has it in UTC. In the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:retire --org example-lab --chain 84532 \
     --signer <misused address> --from <invalidation time> --invalidated
   node --conditions=source apps/worker/src/cli.ts signer:retire --org example-lab --chain 11155111 \
     --signer <misused address> --from <invalidation time> --invalidated
   ```

   Each prints `<address> recorded as invalidated on chain <id> from <time>; a new key can be registered there.` ([apps/worker/src/signers.ts](../../apps/worker/src/signers.ts), `retireSigner`). The worker stops using the key on that chain, and a new key can be registered there. Do the same for any chain the lab moved from. A key already recorded as invalidated is refused (`signer <address> is already invalidated`), so if the time later moves earlier (see Check), the service keeps the first time: note the earlier one in the incident record.

6. **A new key, authorized on every registry:** [RB-03](RB-03-rotate-a-signer.md) steps 1, 5, 6, and 7 (make it, register it on both chains, fund it, and have the admin authorize it). Once it is authorized, the worker sends everything that waited, with the new key. For a lab that moved, the new key goes onto each chain it moved from too (RB-03 step 5, `signer:add-chain --chain <old chain id>`), and the admin authorizes it there.

7. **List the key's actions since the invalidation time** (step 5) on the records chain:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:void-report --org example-lab --chain 84532 \
     --signer <misused address> --from <invalidation time> --from-block <a block at or before it>
   ```

   One line per action, oldest first, then a total:

   ```
   genuine   <time>  block <n>  Recorded    <record hash>  tx <transaction hash>
   genuine   <time>  block <n>  Revoked     <record hash>  tx <transaction hash>
   NOT OURS  <time>  block <n>  Recorded    <record hash>  tx <transaction hash>
   3 actions by <address> on chain 84532 since <time>: 2 genuine, 1 not the service's
   ```

   `Recorded` is a record made, `Reattested` a record re-attested, `Revoked` a status change.

8. **Review the list with the lab's QA,** against the audit log, before anything is redone. For each `genuine` line, the **Audit** page filtered by Subject `tx:<transaction hash>` shows the worker's `chain.send` of that transaction, and the record is one the lab made (an intake, a COA, a withdrawal, an evidence root, an audit checkpoint, a seal). Each `NOT OURS` line is not the lab's: record its record hash in the incident record for the lab to act on ([SOP-09](../validation/procedures/SOP-09-incidents.md)).

9. **Queue the genuine actions again,** once per chain:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:reattest --org example-lab --chain 84532 \
     --signer <misused address> --from <invalidation time> --from-block <a block at or before it> --yes
   ```

   It prints the same list, then `<n> queued for the current signer, in their original order.` Without `--yes` it prints the list and `Nothing queued: run again with --yes to queue the genuine ones.` Each genuine record is queued with its identical input, so the registry re-attests it and keeps its original `recordedAt`; each genuine status change is queued as it was first made ([apps/worker/src/operator.ts](../../apps/worker/src/operator.ts)). Nothing marked `NOT OURS` is ever queued. Run `--yes` once per chain: it does not check for an earlier run.

10. **Do the same on the seal chain** (steps 7 to 9 with `--chain` the seal chain's id). The seals the key recorded in the window are re-attested in their original order ([SPEC.md 10.2](../../SPEC.md#102-keys)). Then the same on each chain the lab moved from, with the new key put there in step 6.

## Check that it worked

- The dashboard's queue drains. The audit log has `chain.reattest.queue` for each chain, then `chain.send` entries from the new address.
- Genuine COAs from the window verify again with their true status (VALID, VALID_SUPERSEDED, or REVOKED) and their original time: check a sample with `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>`, starting with any the lab's QA names.
- Each record in the `NOT OURS` lines stays void on the chain, and stays in its batch's history marked void (threat T23).
- `coa-verify seal <verification host> --rpc <records endpoint> --seal-rpc <seal endpoint> --seal-chain <seal chain id>` finds the seals honest, the re-attested ones included.
- A new `foreign-record` or `nonce-used-elsewhere` from the old address after the invalidation is void already, but means the source is still open (step 3). One from the new address means the new key is exposed too. A `NOT OURS` action found before the invalidation time means the time must move earlier: the admin invalidates again with the earlier time, and steps 7 to 10 run again from it. By then the console's **Signer address** field holds the new key, so the admin types the misused address there.

One case the tools do not recover: a forged record made under the hash of a genuine one still waiting to be recorded, with other fields. The genuine one then fails (`operation-failed`, `AlreadyRecorded`). Spec 7.4's recovery, a new nonce and so a new hash, has no tool; the lab issues that COA again as a new draft ([SOP-09](../validation/procedures/SOP-09-incidents.md), "Recording delayed or failed").

## Back out

The invalidation cannot be undone, and the key can never be authorized again. Until step 9 is run with `--yes`, nothing has been queued and the list can be reviewed again. A record queued by mistake is the lab's record anyway, since only `genuine` actions are queued; there is nothing to back out.

## What is recorded

- Audit log: the admin's `settings.admin-call.prepare` (`invalidate-signer`, the signer, the time); `signer.retire` per chain by `operator`, with the chain, `invalidated`, and the time; `signer.create` for the new key; `chain.reattest.queue` per chain, with each action's operation, record hash, and original transaction; the worker's `chain.send` for each re-attestation.
- Alerts: whatever started it; `signer-invalidated` per registry; `signer-not-authorized` until the new key is authorized; `signer-changed` (info) for the new key.
- On the chain: a public `SignerInvalidated` event on each registry, the void actions, and the re-attestations.
- Outside the application: the cloud-side investigation, and the lists from steps 1 and 7, in the incident record.

## Rehearsals

- **Locally:** the scenario test [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts), "a compromised key, with the operator's tools (spec 7.3, S8; runbook RB-04)", test "T9: the void report tells the genuine actions from a forgery; only the genuine are redone, in order". A stolen key forges a record beside genuine work and a withdrawal; the admin invalidates the key; the report marks the three genuine actions and the forgery; a new key redoes the genuine ones; the withdrawn COA verifies as REVOKED again and the forgery stays void. Also "S8 key compromise: records after the invalidation are void until a new key re-attests them" in the same file.
- **On the test networks:** spec 10.2 asks for invalidation and re-attestation to be rehearsed there before any production key exists. It waits for the contract and a test issuer on them (plan P8.4, P8.5). Rehearse this runbook end to end on staging with the test lab: forge one record with the test key from outside the worker, then steps 1 to 10, and keep the outputs.

## References

- [SPEC.md 4](../../SPEC.md#4-users-and-core-scenarios) (S8), [SPEC.md 7.3](../../SPEC.md#73-signers-void-actions-and-re-attestation), [SPEC.md 7.4](../../SPEC.md#74-functions), [SPEC.md 9.3](../../SPEC.md#93-anchor-worker) (watching for changes it did not make), [SPEC.md 10.1](../../SPEC.md#101-threat-model) (T9, T21, T23), [SPEC.md 10.2](../../SPEC.md#102-keys).
- [SOP-09](../validation/procedures/SOP-09-incidents.md), "Suspected misuse of the signing key", the lab's side.
- Tests, besides the rehearsal: [apps/api/test/admin-calls.test.ts](../../apps/api/test/admin-calls.test.ts), "invalidating the signer from a time: one call on the records chain and one on the seal chain" and "after a rotation, the old key named: the call is for it, not the one the worker reports"; [apps/worker/test/signers.test.ts](../../apps/worker/test/signers.test.ts), "invalidated: recorded with its time, and never again"; [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts), "the admin's calls for when the signer must stop are prepared for the admin's wallet, never sent"; [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts), "T9: an unusual surge of records, as a misused key would make".
